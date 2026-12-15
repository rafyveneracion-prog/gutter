"""Speech-bubble detection (YOLOv8) and reading-order sorting."""
from __future__ import annotations

import io
import logging
import threading
from typing import Iterable, TypedDict

from PIL import Image

from . import config

log = logging.getLogger("comics.bubbles")


class Box(TypedDict):
    x: float
    y: float
    w: float
    h: float


def sort_reading_order(boxes: Iterable[Box], direction: str) -> list[Box]:
    """Order bubbles the way a reader would.

    Bubbles are grouped into rows (they overlap vertically by a good margin),
    rows are read top to bottom, and inside a row bubbles are read left to
    right (Western, "ltr") or right to left (manga, "rtl").
    Must stay in sync with sortReadingOrder() in frontend/src/reader/geometry.ts.
    """
    rows: list[dict] = []
    for b in sorted(boxes, key=lambda b: b["y"]):
        if rows:
            row = rows[-1]
            overlap = min(row["bottom"], b["y"] + b["h"]) - max(row["top"], b["y"])
            if overlap > 0.5 * min(b["h"], row["min_h"]):
                row["items"].append(b)
                row["bottom"] = max(row["bottom"], b["y"] + b["h"])
                row["min_h"] = min(row["min_h"], b["h"])
                continue
        rows.append({"top": b["y"], "bottom": b["y"] + b["h"], "min_h": b["h"], "items": [b]})

    rtl = direction == "rtl"
    ordered: list[Box] = []
    for row in rows:
        ordered.extend(sorted(row["items"], key=lambda b: b["x"] + b["w"] / 2, reverse=rtl))
    return ordered


class Detector:
    """Lazily loads the YOLO model the first time it is needed."""

    def __init__(self) -> None:
        self._model = None
        self._lock = threading.Lock()
        self.error: str = ""
        self.class_names: dict[int, str] = {}

    @staticmethod
    def installed() -> bool:
        if config.DISABLE_AI:
            return False
        try:
            import ultralytics  # noqa: F401
            import huggingface_hub  # noqa: F401
        except Exception:
            return False
        return True

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def load(self) -> bool:
        with self._lock:
            if self._model is not None:
                return True
            if not self.installed():
                self.error = "AI packages not installed (pip install -r requirements-ai.txt)."
                return False
            try:
                from huggingface_hub import hf_hub_download
                from ultralytics import YOLO

                local = config.MODELS_DIR / config.BUBBLE_MODEL_FILE
                if not local.exists():
                    log.info("Downloading bubble model %s ...", config.BUBBLE_MODEL_REPO)
                    hf_hub_download(
                        repo_id=config.BUBBLE_MODEL_REPO,
                        filename=config.BUBBLE_MODEL_FILE,
                        local_dir=config.MODELS_DIR,
                    )
                self._model = YOLO(str(local))
                self.class_names = dict(getattr(self._model, "names", {}) or {})
                self.error = ""
                log.info("Bubble model loaded (classes: %s)", self.class_names)
                return True
            except Exception as e:  # network, corrupt file, torch problems...
                self.error = f"Could not load bubble model: {e}"
                log.exception("Bubble model load failed")
                return False

    def detect(self, image_bytes: bytes) -> list[tuple[Box, float]]:
        if not self.load():
            raise RuntimeError(self.error)
        with Image.open(io.BytesIO(image_bytes)) as img:
            img = img.convert("RGB")
            with self._lock:
                result = self._model.predict(img, conf=config.BUBBLE_CONFIDENCE, verbose=False)[0]
        out: list[tuple[Box, float]] = []
        if result.boxes is None:
            return out
        for (x1, y1, x2, y2), score in zip(result.boxes.xyxyn.tolist(), result.boxes.conf.tolist()):
            x1, y1 = max(0.0, x1), max(0.0, y1)
            x2, y2 = min(1.0, x2), min(1.0, y2)
            if x2 - x1 < 0.005 or y2 - y1 < 0.005:
                continue
            out.append(({"x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1}, float(score)))
        return out


detector = Detector()
