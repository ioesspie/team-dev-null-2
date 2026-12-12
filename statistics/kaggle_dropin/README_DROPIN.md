# Kaggle Drop-In Guide (Teammate B)

This directory is the zero-friction handoff zone for Teammate B's trained models.
The middleware (`bridge_stats`) runs out-of-the-box in `synthetic` / `mock_deterministic` mode and automatically upgrades when you drop in weights, predictions, or an LLM endpoint.

## 1. Vision Model Drop-In (`kaggle_dropin/weights/` & `sample_predictions/`)
- **ONNX:** Place your exported DroneCrowd / VisDrone2020-CC / DLR-ACD density model at `kaggle_dropin/weights/crowd_density.onnx`.
  - Expected input: `[1, 3, H, W]` float32 RGB image normalized `[0, 1]`.
  - Expected output: `[1, 1, grid_h, grid_w]` density map in people/m^2 (automatically resized to the venue's `grid_height x grid_width` if needed).
- **PyTorch:** Place `crowd_density.pth` (TorchScript or state dict) in `kaggle_dropin/weights/`.
- **Precomputed JSON Snapshots (Fastest for Hackathon Demo):** Drop JSON matrices matching `DensityFrame` in `kaggle_dropin/sample_predictions/tick_000.json` .. `tick_009.json`.

## 2. LLM Reasoning Drop-In (`kaggle_dropin/llm_config.json` or `.env`)
- **Ngrok / Kaggle Notebook API:** Set `LLM_ENDPOINT_URL` in `.env` (or edit `kaggle_dropin/llm_config.json`) and set `LLM_MODE=http_endpoint` (or `openai_compat` if using vLLM / Ollama / OpenAI-style `/v1/chat/completions`).
- **Model-Agnostic Guarantee:** Regardless of whether you fine-tuned Qwen, Llama, Mistral, or Gemma, `bridge_stats/llm_serializer.py` converts raw grids into compact spatial summaries, and `bridge_stats/llm_adapter.py` parses structured JSON CAD actions with automatic fallback.
