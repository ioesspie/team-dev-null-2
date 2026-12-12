"""Model-Agnostic LLM Adapter for Kaggle Ngrok / OpenAI-Compat / Ollama / Deterministic Fallback."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

import httpx

from bridge_stats.llm_serializer import serialize_for_operator_copilot
from bridge_stats.routing_and_safety import compute_evacuation_route
from contracts.schemas import (
    CADActionSuggestion,
    CopilotCADRequest,
    CopilotCADResponse,
    EvacuationRoute,
    GuestGuideRequest,
    GuestGuideResponse,
    SpatialMetricsSummary,
    VenueLayout,
)


class ModelAgnosticLLMAdapter:
    """Connects to any Kaggle/local/cloud LLM endpoint with deterministic fallback."""

    def __init__(self, config_path: Optional[str] = None) -> None:
        self.config_path = Path(
            config_path or os.getenv("LLM_CONFIG_PATH", "kaggle_dropin/llm_config.json")
        )
        self.config = self._load_config()
        self.mode = os.getenv("LLM_MODE", self.config.get("active_profile", "auto")).lower()
        self.endpoint_url = os.getenv("LLM_ENDPOINT_URL", "").strip()
        self.api_key = os.getenv("LLM_API_KEY", "").strip()
        self.model_name = os.getenv("LLM_MODEL_NAME", "hackstage-copilot-7b").strip()
        self.timeout_seconds = float(os.getenv("LLM_TIMEOUT_SECONDS", "12.0"))

    def _load_config(self) -> dict[str, Any]:
        if self.config_path.exists():
            try:
                return json.loads(self.config_path.read_text(encoding="utf-8"))
            except Exception:
                return {}
        return {}

    def resolve_active_mode(self) -> str:
        if self.mode == "mock_deterministic":
            return "mock_deterministic"
        if self.mode in {"http_endpoint", "openai_compat", "ollama"} and self.endpoint_url:
            return self.mode
        if self.mode == "auto" and self.endpoint_url:
            return "openai_compat" if "/v1/" in self.endpoint_url else "http_endpoint"
        return "mock_deterministic"

    async def run_operator_copilot(self, req: CopilotCADRequest) -> CopilotCADResponse:
        """Analyze CAD layout + spatial metrics and return structured CAD suggestions."""
        active_mode = self.resolve_active_mode()
        briefing = serialize_for_operator_copilot(
            req.venue_layout, req.metrics, req.prompt, req.year_comparison_target
        )
        system_prompt = self.config.get("system_prompts", {}).get(
            "operator_copilot",
            "You are Hackstage Operator CAD Copilot for Beach, Please! / Nibiru Costinesti.",
        )

        if active_mode != "mock_deterministic":
            raw_text = await self._call_remote_llm(active_mode, system_prompt, briefing)
            if raw_text:
                parsed = self._try_parse_copilot_json(raw_text, active_mode)
                if parsed is not None:
                    return parsed

        return self._deterministic_copilot(req)

    async def run_guest_guide(
        self,
        req: GuestGuideRequest,
        layout: VenueLayout,
        density_grid: list[list[float]],
        metrics: Optional[SpatialMetricsSummary] = None,
    ) -> GuestGuideResponse:
        """Provide crowd-aware, performative festival guidance using CV heat-map + A* routing."""
        target_id = self._infer_guest_target_asset_id(req.query, layout)
        route: EvacuationRoute = compute_evacuation_route(
            layout=layout,
            density_grid=density_grid,
            origin_x=req.current_grid_x,
            origin_y=req.current_grid_y,
            target_asset_id=target_id,
        )
        return self._deterministic_guest_guide(req, layout, route, metrics)

    async def _call_remote_llm(
        self, mode: str, system_prompt: str, user_prompt: str
    ) -> Optional[str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                if mode == "openai_compat":
                    payload = {
                        "model": self.model_name,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "temperature": 0.2,
                    }
                    resp = await client.post(self.endpoint_url, json=payload, headers=headers)
                    resp.raise_for_status()
                    data = resp.json()
                    return data["choices"][0]["message"]["content"]

                if mode == "ollama":
                    payload = {
                        "model": self.model_name,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "stream": False,
                    }
                    resp = await client.post(self.endpoint_url, json=payload, headers=headers)
                    resp.raise_for_status()
                    return resp.json().get("message", {}).get("content")

                # Generic Kaggle Ngrok / Gradio HTTP POST
                payload = {
                    "system_prompt": system_prompt,
                    "prompt": user_prompt,
                    "model": self.model_name,
                }
                resp = await client.post(self.endpoint_url, json=payload, headers=headers)
                resp.raise_for_status()
                data = resp.json()
                return data.get("reply") or data.get("text") or data.get("output")
        except Exception:
            return None

    def _try_parse_copilot_json(self, raw_text: str, mode: str) -> Optional[CopilotCADResponse]:
        try:
            start = raw_text.find("{")
            end = raw_text.rfind("}")
            if start == -1 or end == -1:
                return None
            obj = json.loads(raw_text[start : end + 1])
            actions = [CADActionSuggestion.model_validate(a) for a in obj.get("actions", [])]
            return CopilotCADResponse(
                reply=str(obj.get("reply", raw_text)),
                model_used=self.model_name,
                mode=mode,
                actions=actions,
                safety_impact_summary=str(
                    obj.get("safety_impact_summary", "Remote LLM recommendation parsed.")
                ),
            )
        except Exception:
            return None

    def _deterministic_copilot(self, req: CopilotCADRequest) -> CopilotCADResponse:
        layout = req.venue_layout
        metrics = req.metrics
        actions: list[CADActionSuggestion] = []

        exits = [a for a in layout.assets if a.asset_type == "exit_gate"]
        stages = [a for a in layout.assets if a.asset_type == "stage"]
        sound_towers = [a for a in layout.assets if a.asset_type == "sound_tower"]

        if metrics and metrics.hotspots:
            top = metrics.hotspots[0]
            if sound_towers:
                st = sound_towers[0]
                actions.append(
                    CADActionSuggestion(
                        action_type="move_asset",
                        target_asset_id=st.id,
                        params={"grid_x": st.grid_x, "grid_y": min(layout.grid_height - 5, st.grid_y + 3)},
                        rationale=(
                            f"Relieve {top.safety_level} hotspot ({top.density_p_m2:.2f} p/m2) "
                            f"near {top.nearest_asset_id} by shifting FOH tower 6m south."
                        ),
                        expected_density_delta_pct=-14.5,
                    )
                )
            if exits:
                ex = exits[0]
                actions.append(
                    CADActionSuggestion(
                        action_type="resize_asset",
                        target_asset_id=ex.id,
                        params={"width_cells": ex.width_cells + 3, "height_cells": ex.height_cells},
                        rationale=(
                            f"Widen '{ex.name}' by +6.0m (3 cells) to cut clearance time from "
                            f"{metrics.evacuation_clearance_min:.1f} min."
                        ),
                        expected_density_delta_pct=-18.0,
                    )
                )
        elif stages:
            actions.append(
                CADActionSuggestion(
                    action_type="widen_corridor",
                    target_asset_id=stages[0].id,
                    params={"corridor_width_m": 8.0},
                    rationale="Maintain an 8.0m lateral emergency lane flanking the main stage bowl.",
                    expected_density_delta_pct=-9.0,
                )
            )

        peak_str = f"{metrics.peak_density_p_m2:.2f} p/m2 ({metrics.overall_safety_level})" if metrics else "nominal"
        reply = (
            f"Analyzed {layout.venue_name} ({layout.year}) on {layout.grid_width}x{layout.grid_height} "
            f"2.0m grid. Current peak density is {peak_str}. "
            f"Proposed {len(actions)} CAD optimization(s) addressing: '{req.prompt}'."
        )
        return CopilotCADResponse(
            reply=reply,
            model_used="hackstage-deterministic-fallback-v1",
            mode="mock_deterministic",
            actions=actions,
            safety_impact_summary=f"Projected peak density reduction of ~15-18% across primary bottlenecks.",
        )

    def _infer_guest_target_asset_id(self, query: str, layout: VenueLayout) -> Optional[str]:
        q = query.lower()
        for asset in layout.assets:
            if asset.asset_type == "medical_tent" and any(w in q for w in ("med", "hurt", "doctor", "aid", "water")):
                return asset.id
            if asset.asset_type == "bar_food" and any(w in q for w in ("bar", "drink", "food", "hungry", "beer")):
                return asset.id
            if asset.asset_type == "stage" and any(w in q for w in ("stage", "main", "music", "concert", "nibiru", "dune")):
                if "dune" in q and "dune" in asset.name.lower():
                    return asset.id
                if "main" in asset.id or "nibiru" in asset.name.lower():
                    return asset.id
            if asset.asset_type == "sanitation" and any(w in q for w in ("toilet", "restroom", "wc", "bath")):
                return asset.id
        return None  # Defaults to safest exit_gate in compute_evacuation_route

    def _deterministic_guest_guide(
        self,
        req: GuestGuideRequest,
        layout: VenueLayout,
        route: EvacuationRoute,
        metrics: Optional[SpatialMetricsSummary],
    ) -> GuestGuideResponse:
        advisory = metrics.overall_safety_level if metrics else "GREEN"
        safety_note = (
            "Smooth sailing right now!"
            if route.is_safe
            else "Heads up: heavy crowd ahead, follow the green-lit bypass!"
        )
        reply = (
            f"Yo from Nibiru Pulse! From your spot at ({req.current_grid_x * 2}m, {req.current_grid_y * 2}m), "
            f"head toward {route.target_exit_name} — it's {route.distance_m:.0f}m away (~{route.estimated_time_sec:.0f}s walk). "
            f"{safety_note}"
        )
        return GuestGuideResponse(
            reply=reply,
            persona="Nibiru Pulse",
            model_used="astar-heatmap-router-v1",
            recommended_destination=route.target_exit_name,
            suggested_route=route,
            crowd_advisory=advisory,
        )
