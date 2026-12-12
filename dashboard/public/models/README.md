# Crowd density model

`model.onnx` here is the model the website runs in the browser (Model Proof section).
Current file: run 2 (DroneCrowd + ShanghaiTech A + JHU-Crowd++), trained on Kaggle 2026-12-12.

To use a newer model: replace `model.onnx` with the new export (same name), then reload the page.
It must be exported by `ml/tidewatch_ml/export.py` (input `image` [1,3,H,W], output `density`, scale 100).
