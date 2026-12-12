"""Model-agnostic Vision Adapter for DroneCrowd / VisDrone2020-CC / DLR-ACD.

Supports:
- ONNXRuntime (.onnx)
- PyTorch (.pth)
- Precomputed JSON snapshots (kaggle_dropin/sample_predictions/)
- Layout-aware synthetic Gaussian crowd generator (out-of-the-box fallback)
"""

from __future__ import annotations

import io
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

from contracts.schemas import DensityFrame, VenueLayout


def build_walkable_mask(layout: VenueLayout) -> np.ndarray:
    """Return boolean mask [grid_height, grid_width] where True = crowd can occupy."""
    mask = np.ones((layout.grid_height, layout.grid_width), dtype=bool)
    for asset in layout.assets:
        if not asset.is_walkable:
            x0 = max(0, asset.grid_x)
            y0 = max(0, asset.grid_y)
            x1 = min(layout.grid_width, asset.grid_x + asset.width_cells)
            y1 = min(layout.grid_height, asset.grid_y + asset.height_cells)
            mask[y0:y1, x0:x1] = False
    return mask


class VisionAdapter:
    """Fault-tolerant crowd density estimator with Kaggle weight drop-in."""

    def __init__(
        self,
        mode: Optional[str] = None,
        weights_path: Optional[str] = None,
        predictions_dir: Optional[str] = None,
    ) -> None:
        self.mode = (mode or os.getenv("VISION_MODE", "auto")).lower()
        self.weights_path = Path(
            weights_path or os.getenv("VISION_WEIGHTS_PATH", "kaggle_dropin/weights/crowd_density.onnx")
        )
        self.predictions_dir = Path(
            predictions_dir
            or os.getenv("VISION_SAMPLE_PREDICTIONS_DIR", "kaggle_dropin/sample_predictions")
        )
        self._ort_session = None
        self._torch_model = None

    def resolve_active_mode(self, tick: int = 0) -> str:
        """Determine which backend will actually execute for a given tick."""
        if self.mode in {"onnx", "torch", "json_snapshot", "synthetic"}:
            if self.mode == "onnx" and not self.weights_path.exists():
                return "synthetic"
            if self.mode == "torch" and not self.weights_path.with_suffix(".pth").exists():
                return "synthetic"
            return self.mode

        # Auto resolution order: ONNX -> Torch -> JSON snapshot -> Synthetic
        if not self.weights_path.exists() and self.weights_path.parent.exists():
            onnx_candidates = sorted(self.weights_path.parent.glob("*.onnx"))
            if onnx_candidates:
                self.weights_path = onnx_candidates[0]
        if self.weights_path.suffix == ".onnx" and self.weights_path.exists():
            if self._try_load_onnx():
                return "onnx"
        pth_path = (
            self.weights_path
            if self.weights_path.suffix == ".pth"
            else self.weights_path.with_suffix(".pth")
        )
        if pth_path.exists() and self._try_load_torch(pth_path):
            return "torch"

        snapshot_file = self.predictions_dir / f"tick_{tick:03d}.json"
        if snapshot_file.exists():
            return "json_snapshot"

        return "synthetic"

    def _try_load_onnx(self) -> bool:
        if self._ort_session is not None:
            return True
        try:
            import onnxruntime as ort  # type: ignore

            self._ort_session = ort.InferenceSession(str(self.weights_path))
            return True
        except Exception:
            return False

    def _try_load_torch(self, pth_path: Path) -> bool:
        if self._torch_model is not None:
            return True
        try:
            import torch  # type: ignore

            self._torch_model = torch.jit.load(str(pth_path), map_location="cpu")
            self._torch_model.eval()
            return True
        except Exception:
            return False

    def infer_density(
        self,
        layout: VenueLayout,
        tick: int = 0,
        image_bytes: Optional[bytes] = None,
    ) -> DensityFrame:
        """Produce a DensityFrame aligned to the layout's 2.0m x 2.0m grid."""
        active_mode = self.resolve_active_mode(tick=tick)
        timestamp = datetime.now(timezone.utc).isoformat()

        if active_mode == "json_snapshot":
            snapshot_file = self.predictions_dir / f"tick_{tick:03d}.json"
            if snapshot_file.exists():
                raw = json.loads(snapshot_file.read_text(encoding="utf-8"))
                frame = DensityFrame.model_validate(raw)
                return self._align_frame_to_layout(frame, layout)

        if active_mode == "onnx" and image_bytes is not None and self._try_load_onnx():
            grid = self._run_onnx_inference(image_bytes, layout.grid_width, layout.grid_height)
            mask = build_walkable_mask(layout)
            grid = np.where(mask, np.clip(grid, 0.0, 12.0), 0.0)
            return DensityFrame(
                tick=tick,
                timestamp=timestamp,
                source_mode="onnx",
                model_name=self.weights_path.name,
                grid_width=layout.grid_width,
                grid_height=layout.grid_height,
                cell_size_m=layout.cell_size_m,
                density_grid=np.round(grid, 3).tolist(),
            )

        if active_mode == "torch" and image_bytes is not None:
            pth_path = self.weights_path.with_suffix(".pth")
            if self._try_load_torch(pth_path):
                grid = self._run_torch_inference(image_bytes, layout.grid_width, layout.grid_height)
                mask = build_walkable_mask(layout)
                grid = np.where(mask, np.clip(grid, 0.0, 12.0), 0.0)
                return DensityFrame(
                    tick=tick,
                    timestamp=timestamp,
                    source_mode="torch",
                    model_name=pth_path.name,
                    grid_width=layout.grid_width,
                    grid_height=layout.grid_height,
                    cell_size_m=layout.cell_size_m,
                    density_grid=np.round(grid, 3).tolist(),
                )

        if image_bytes is not None:
            grid = self._image_heuristic_density(image_bytes, layout, tick)
            model_name = "image-luminance-fallback-v1"
        else:
            grid = self._generate_synthetic_density(layout, tick)
            model_name = "synthetic-gaussian-festival-v1"

        return DensityFrame(
            tick=tick,
            timestamp=timestamp,
            source_mode="synthetic",
            model_name=model_name,
            grid_width=layout.grid_width,
            grid_height=layout.grid_height,
            cell_size_m=layout.cell_size_m,
            density_grid=np.round(grid, 3).tolist(),
        )

    def _align_frame_to_layout(self, frame: DensityFrame, layout: VenueLayout) -> DensityFrame:
        arr = np.array(frame.density_grid, dtype=np.float32)
        if arr.shape != (layout.grid_height, layout.grid_width):
            pil_img = Image.fromarray(arr, mode="F").resize(
                (layout.grid_width, layout.grid_height), Image.Resampling.BILINEAR
            )
            arr = np.array(pil_img, dtype=np.float32)
        mask = build_walkable_mask(layout)
        arr = np.where(mask, np.clip(arr, 0.0, 12.0), 0.0)
        return frame.model_copy(
            update={
                "grid_width": layout.grid_width,
                "grid_height": layout.grid_height,
                "cell_size_m": layout.cell_size_m,
                "density_grid": np.round(arr, 3).tolist(),
            }
        )

    def _run_onnx_inference(self, image_bytes: bytes, target_w: int, target_h: int) -> np.ndarray:
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB").resize((512, 512))
        arr = (np.asarray(img, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None, ...]
        input_name = self._ort_session.get_inputs()[0].name
        out = self._ort_session.run(None, {input_name: arr})[0]
        density = np.squeeze(out).astype(np.float32)
        if density.shape != (target_h, target_w):
            density = np.array(
                Image.fromarray(density, mode="F").resize(
                    (target_w, target_h), Image.Resampling.BILINEAR
                ),
                dtype=np.float32,
            )
        return density

    def _run_torch_inference(self, image_bytes: bytes, target_w: int, target_h: int) -> np.ndarray:
        import torch  # type: ignore

        img = Image.open(io.BytesIO(image_bytes)).convert("RGB").resize((512, 512))
        arr = (np.asarray(img, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None, ...]
        with torch.no_grad():
            tensor = torch.from_numpy(arr)
            out = self._torch_model(tensor).cpu().numpy()
        density = np.squeeze(out).astype(np.float32)
        if density.shape != (target_h, target_w):
            density = np.array(
                Image.fromarray(density, mode="F").resize(
                    (target_w, target_h), Image.Resampling.BILINEAR
                ),
                dtype=np.float32,
            )
        return density

    def _image_heuristic_density(
        self, image_bytes: bytes, layout: VenueLayout, tick: int
    ) -> np.ndarray:
        img = Image.open(io.BytesIO(image_bytes)).convert("L").resize(
            (layout.grid_width, layout.grid_height), Image.Resampling.BILINEAR
        )
        norm = np.asarray(img, dtype=np.float32) / 255.0
        # Blend image intensity with layout priors for realistic fallback
        prior = self._generate_synthetic_density(layout, tick)
        blended = 0.55 * (norm * 5.2) + 0.45 * prior
        mask = build_walkable_mask(layout)
        return np.where(mask, np.clip(blended, 0.0, 10.0), 0.0)

    def _generate_synthetic_density(self, layout: VenueLayout, tick: int) -> np.ndarray:
        """Generate realistic multi-tick Beach, Please! / Nibiru crowd wave."""
        h, w = layout.grid_height, layout.grid_width
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        grid = np.full((h, w), 0.18, dtype=np.float32)

        # Headliner surge peaks around tick 6-7, then shifts toward exits at tick 8-9
        surge_factor = float(np.sin(min(tick, 9) / 9.0 * np.pi))  # 0 -> 1 -> 0
        egress_factor = max(0.0, (tick - 6) / 3.0)

        rng = np.random.default_rng(seed=2026 + tick)

        for asset in layout.assets:
            cx = asset.grid_x + asset.width_cells / 2.0
            cy = asset.grid_y + asset.height_cells / 2.0

            if asset.asset_type == "stage":
                # Crowd gathers directly in front of stage (+Y for horizontal stages)
                front_x = cx
                front_y = min(h - 3.0, asset.grid_y + asset.height_cells + 5.5)
                amp = (2.2 + 3.6 * surge_factor) * (1.0 - 0.35 * egress_factor)
                if "main" in asset.id.lower():
                    amp *= 1.2
                sx, sy = max(4.5, asset.width_cells * 0.65), 6.0
                blob = amp * np.exp(
                    -(((xx - front_x) ** 2) / (2 * sx**2) + ((yy - front_y) ** 2) / (2 * sy**2))
                )
                grid += blob

            elif asset.asset_type == "bar_food":
                amp = 1.6 + 1.4 * (1.0 - surge_factor * 0.4)
                blob = amp * np.exp(
                    -(((xx - cx) ** 2) / (2 * 4.5**2) + ((yy - cy) ** 2) / (2 * 3.5**2))
                )
                grid += blob

            elif asset.asset_type == "exit_gate":
                # Bottleneck surge during late ticks (egress) or early ingress
                ingress = max(0.0, 1.0 - tick / 3.0)
                amp = 1.1 + 3.2 * egress_factor + 1.6 * ingress
                blob = amp * np.exp(
                    -(((xx - cx) ** 2) / (2 * 4.2**2) + ((yy - cy) ** 2) / (2 * 3.8**2))
                )
                grid += blob

            elif asset.asset_type == "security_checkpoint":
                amp = 1.4 + 2.4 * egress_factor + 1.5 * max(0.0, 1.0 - tick / 4.0)
                blob = amp * np.exp(
                    -(((xx - cx) ** 2) / (2 * 5.0**2) + ((yy - cy) ** 2) / (2 * 2.5**2))
                )
                grid += blob

            elif asset.asset_type == "vip_deck":
                amp = 1.5 + 1.2 * surge_factor
                blob = amp * np.exp(
                    -(((xx - cx) ** 2) / (2 * 3.8**2) + ((yy - cy) ** 2) / (2 * 4.0**2))
                )
                grid += blob

        # Subtle spatial noise for realism
        noise = rng.normal(0.0, 0.08, size=(h, w)).astype(np.float32)
        grid = np.clip(grid + noise, 0.05, 8.5)

        mask = build_walkable_mask(layout)
        return np.where(mask, grid, 0.0)
