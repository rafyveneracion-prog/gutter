"""Make the bubble AI for the phone-only version: frontend/models/bubbles-640-int8-v1.onnx.

The PC's speech-bubble detector (YOLOv8, ogkalu/comic-speech-bubble-detector-yolov8m,
AGPL-3.0) converted to ONNX at 640 px with 8-bit weights: about 26 MB instead of
100 MB, and it finds 95% of the bubbles the full model finds (PC: 97%) on the
test pages, about 2.5x faster.

Needs the backend's AI packages plus ONNX tools:
    backend\\.venv\\Scripts\\python.exe -m pip install onnx onnxslim onnxruntime
Run from the frontend folder:
    ..\\backend\\.venv\\Scripts\\python.exe scripts\\export_model.py
"""
from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "models" / "bubbles-640-int8-v1.onnx"
REPO = "ogkalu/comic-speech-bubble-detector-yolov8m"
FILE = "comic-speech-bubble-detector.pt"


def main() -> None:
    from huggingface_hub import hf_hub_download
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from ultralytics import YOLO

    with tempfile.TemporaryDirectory() as tmp:
        pt = Path(hf_hub_download(repo_id=REPO, filename=FILE, local_dir=tmp))
        onnx = Path(YOLO(str(pt)).export(format="onnx", imgsz=640, opset=17, simplify=True, dynamic=False))
        q = Path(tmp) / "int8.onnx"
        quantize_dynamic(str(onnx), str(q), weight_type=QuantType.QUInt8)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(q, OUT)
    print(f"Saved {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
