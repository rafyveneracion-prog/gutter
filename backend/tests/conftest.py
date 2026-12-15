import io
import os
import sys
import tempfile
import zipfile
from pathlib import Path

import pytest

# Isolated data folder and no AI model for tests - must be set before importing the app.
_TMP = tempfile.mkdtemp(prefix="comic-test-")
os.environ["COMIC_DATA_DIR"] = _TMP
os.environ["COMIC_DISABLE_AI"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from PIL import Image  # noqa: E402


def make_png(color=(200, 50, 50), size=(60, 90)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "PNG")
    return buf.getvalue()


def make_cbz(names: list[str], extra: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for i, n in enumerate(names):
            zf.writestr(n, make_png((i * 20 % 255, 80, 120)))
        for n, data in (extra or {}).items():
            zf.writestr(n, data)
    return buf.getvalue()


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        yield c
