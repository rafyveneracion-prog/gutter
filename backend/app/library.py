"""Importing and deleting comics."""
from __future__ import annotations

import io
import re
import uuid
from pathlib import Path

from PIL import Image
from sqlmodel import Session, delete, select

from . import archive, config
from .models import Bookmark, Bubble, CollectionItem, Comic, EditedPage, PagePanels, Progress

ALLOWED_EXTS = {".cbz", ".cbr", ".zip", ".rar"}


class ImportError_(Exception):
    pass


def parse_filename(filename: str) -> tuple[str, str, str]:
    """Guess (title, series, number) from names like 'Saga 012 (2013) (Digital).cbz'."""
    stem = Path(filename).stem
    clean = re.sub(r"[\[\(\{][^\]\)\}]*[\]\)\}]", " ", stem)
    clean = re.sub(r"[_]+", " ", clean)
    clean = re.sub(r"\s+", " ", clean).strip(" -.")
    if not clean:
        clean = stem
    m = re.match(
        r"^(.*?)[\s\-]*(?:#|vol\.?\s*|v|ch\.?\s*|chapter\s*|issue\s*)?(\d+(?:\.\d+)?)$",
        clean,
        re.IGNORECASE,
    )
    if m and m.group(1).strip(" -#"):
        return clean, m.group(1).strip(" -#"), m.group(2)
    return clean, clean, ""


def library_path(comic: Comic) -> Path:
    return config.LIBRARY_DIR / comic.path


def thumb_path(comic_id: int) -> Path:
    return config.THUMBS_DIR / f"{comic_id}.jpg"


def make_thumbnail(cbz: Path, dest: Path) -> None:
    data, _ = archive.read_page(cbz, 0)
    with Image.open(io.BytesIO(data)) as img:
        img = img.convert("RGB")
        img.thumbnail((400, 600))
        img.save(dest, "JPEG", quality=85)


def import_comic(session: Session, tmp_file: Path, original_name: str, auto_detect: bool) -> Comic:
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise ImportError_("Only .cbz and .cbr files are supported.")
    size = tmp_file.stat().st_size
    dup = session.exec(
        select(Comic).where(Comic.filename == original_name, Comic.file_size == size)
    ).first()
    if dup:
        raise ImportError_("Already in your library.")

    stored = f"{uuid.uuid4().hex}.cbz"
    dest = config.LIBRARY_DIR / stored
    try:
        archive.store_as_cbz(tmp_file, dest)
    except archive.ArchiveError as e:
        dest.unlink(missing_ok=True)
        raise ImportError_(str(e)) from e

    title, series, number = parse_filename(original_name)
    info = archive.read_comic_info(dest)
    comic = Comic(
        title=info.title or title,
        series=info.series or series,
        number=info.number or number,
        tags=info.tags,
        filename=original_name,
        path=stored,
        page_count=len(archive.list_pages(dest)),
        file_size=size,
        direction="rtl" if info.manga_rtl else "",
        bubble_status="pending" if auto_detect else "off",
    )
    if info.series and info.number and not info.title:
        comic.title = f"{info.series} #{info.number}"
    session.add(comic)
    session.commit()
    session.refresh(comic)
    try:
        make_thumbnail(dest, thumb_path(comic.id))
    except Exception:  # a broken cover should not block the import
        pass
    return comic


def delete_comic(session: Session, comic: Comic) -> None:
    cid = comic.id
    library_path(comic).unlink(missing_ok=True)
    thumb_path(cid).unlink(missing_ok=True)
    session.exec(delete(Bubble).where(Bubble.comic_id == cid))
    session.exec(delete(EditedPage).where(EditedPage.comic_id == cid))
    session.exec(delete(PagePanels).where(PagePanels.comic_id == cid))
    session.exec(delete(Progress).where(Progress.comic_id == cid))
    session.exec(delete(CollectionItem).where(CollectionItem.comic_id == cid))
    session.exec(delete(Bookmark).where(Bookmark.comic_id == cid))
    session.delete(comic)
    session.commit()
