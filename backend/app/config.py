"""Paths and environment configuration."""
from __future__ import annotations

import os
import shutil
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent  # backend/
DATA_DIR = Path(os.environ.get("COMIC_DATA_DIR", BASE_DIR / "data"))
LIBRARY_DIR = DATA_DIR / "library"
CACHE_DIR = DATA_DIR / "cache"
THUMBS_DIR = CACHE_DIR / "thumbs"
TMP_DIR = DATA_DIR / "tmp"
MODELS_DIR = DATA_DIR / "models"
DB_PATH = DATA_DIR / "app.db"
FRONTEND_DIST = Path(os.environ.get("COMIC_FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist"))

PORT = int(os.environ.get("COMIC_PORT", "8000"))
# Secure address for phones (needed to save the app and comics for offline reading).
HTTPS_PORT = int(os.environ.get("COMIC_HTTPS_PORT", "8443"))
TLS_DIR = DATA_DIR / "tls"

# Speech-bubble detection model (YOLOv8, Hugging Face Hub).
BUBBLE_MODEL_REPO = os.environ.get("BUBBLE_MODEL_REPO", "ogkalu/comic-speech-bubble-detector-yolov8m")
BUBBLE_MODEL_FILE = os.environ.get("BUBBLE_MODEL_FILE", "comic-speech-bubble-detector.pt")
BUBBLE_CONFIDENCE = float(os.environ.get("BUBBLE_CONFIDENCE", "0.35"))
# Set COMIC_DISABLE_AI=1 to skip loading the detector entirely (used by tests).
DISABLE_AI = os.environ.get("COMIC_DISABLE_AI", "") == "1"


def ensure_dirs() -> None:
    for d in (DATA_DIR, LIBRARY_DIR, CACHE_DIR, THUMBS_DIR, TMP_DIR, MODELS_DIR):
        d.mkdir(parents=True, exist_ok=True)


def find_7zip() -> str | None:
    """Locate 7-Zip, used to open CBR (RAR) archives."""
    candidates = [
        os.environ.get("SEVENZIP_PATH"),
        shutil.which("7z"),
        shutil.which("7za"),
        r"C:\Program Files\7-Zip\7z.exe",
        r"C:\Program Files (x86)\7-Zip\7z.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return c
    return None
