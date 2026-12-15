"""Reading CBZ archives and converting CBR (RAR) archives to CBZ.

Every comic is stored as a .cbz (zip) inside the library. CBR uploads are
converted once at import with 7-Zip, so pages can then be streamed straight
from the zip without extracting anything to disk.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from . import config

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
}


class ArchiveError(Exception):
    pass


def natural_key(name: str) -> list:
    """Sort 'page2' before 'page10'."""
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", name.lower())]


def _is_page(name: str) -> bool:
    if name.endswith("/"):
        return False
    parts = name.replace("\\", "/").split("/")
    if any(p.startswith(".") or p == "__MACOSX" for p in parts):
        return False
    return Path(name).suffix.lower() in IMAGE_EXTS


def page_names(names: list[str]) -> list[str]:
    return sorted((n for n in names if _is_page(n)), key=natural_key)


def media_type(name: str) -> str:
    return MEDIA_TYPES.get(Path(name).suffix.lower(), "application/octet-stream")


@lru_cache(maxsize=64)
def _cached_pages(path: str, mtime: float) -> tuple[str, ...]:
    with zipfile.ZipFile(path) as zf:
        return tuple(page_names(zf.namelist()))


def list_pages(path: Path) -> list[str]:
    return list(_cached_pages(str(path), path.stat().st_mtime))


def read_page(path: Path, index: int) -> tuple[bytes, str]:
    pages = list_pages(path)
    if index < 0 or index >= len(pages):
        raise IndexError(index)
    name = pages[index]
    with zipfile.ZipFile(path) as zf:
        return zf.read(name), media_type(name)


@dataclass
class ComicInfo:
    title: str = ""
    series: str = ""
    number: str = ""
    tags: str = ""
    manga_rtl: bool = False


def read_comic_info(path: Path) -> ComicInfo:
    """Parse ComicInfo.xml (ComicRack metadata) if present."""
    info = ComicInfo()
    with zipfile.ZipFile(path) as zf:
        name = next((n for n in zf.namelist() if n.lower().endswith("comicinfo.xml")), None)
        if not name or zf.getinfo(name).file_size > 1_000_000:
            return info
        try:
            root = ET.fromstring(zf.read(name))
        except ET.ParseError:
            return info

    def text(tag: str) -> str:
        el = root.find(tag)
        return (el.text or "").strip() if el is not None and el.text else ""

    info.title = text("Title")
    info.series = text("Series")
    info.number = text("Number")
    tags = [t for t in (text("Genre"), text("Tags")) if t]
    info.tags = ", ".join(tags)
    info.manga_rtl = text("Manga").lower() == "yesandrighttoleft"
    return info


def _is_rar(path: Path) -> bool:
    with open(path, "rb") as f:
        return f.read(7).startswith(b"Rar!\x1a\x07")


def _rar_to_zip(src: Path, dst: Path) -> None:
    seven = config.find_7zip()
    if not seven:
        raise ArchiveError("CBR files need 7-Zip installed (https://www.7-zip.org).")
    with tempfile.TemporaryDirectory(dir=config.TMP_DIR) as tmp:
        result = subprocess.run(
            [seven, "x", "-y", f"-o{tmp}", str(src)],
            capture_output=True,
            text=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if result.returncode != 0:
            raise ArchiveError(f"Could not open CBR: {result.stderr.strip() or result.stdout.strip()}")
        root = Path(tmp)
        with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_STORED) as zf:
            for file in root.rglob("*"):
                if file.is_file():
                    zf.write(file, file.relative_to(root).as_posix())


def store_as_cbz(src: Path, dst: Path) -> None:
    """Move/convert an uploaded file into the library as a .cbz."""
    if zipfile.is_zipfile(src):  # .cbz, or a .cbr that is really a zip
        shutil.move(str(src), dst)
    elif _is_rar(src):
        _rar_to_zip(src, dst)
    else:
        raise ArchiveError("Not a CBZ or CBR comic archive.")
    with zipfile.ZipFile(dst) as zf:
        has_pages = bool(page_names(zf.namelist()))
    if not has_pages:  # zip must be closed before deleting on Windows
        dst.unlink(missing_ok=True)
        raise ArchiveError("No images found in this archive.")
