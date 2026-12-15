"""Library: list, upload, edit, delete comics; stream covers and pages."""
from __future__ import annotations

import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlmodel import Session, delete, select

from .. import archive, config
from ..db import get_session, get_settings
from ..jobs import worker
from ..library import ImportError_, delete_comic, import_comic, library_path, thumb_path
from ..models import Bubble, Comic, EditedPage, Progress

router = APIRouter(prefix="/api")

IMMUTABLE = {"Cache-Control": "public, max-age=31536000, immutable"}


def comic_out(c: Comic, p: Progress | None) -> dict:
    return {
        "id": c.id,
        "title": c.title,
        "series": c.series,
        "number": c.number,
        "tags": c.tags,
        "filename": c.filename,
        "page_count": c.page_count,
        "file_size": c.file_size,
        "direction": c.direction,
        "added_at": c.added_at.isoformat(),
        "bubble_status": c.bubble_status,
        "bubble_done_pages": c.bubble_done_pages,
        "bubble_error": c.bubble_error,
        "progress": None
        if p is None
        else {
            "page": p.page,
            "step": p.step,
            "finished": p.finished,
            "updated_at": p.updated_at.isoformat(),
        },
    }


def get_comic_or_404(session: Session, comic_id: int) -> Comic:
    comic = session.get(Comic, comic_id)
    if not comic:
        raise HTTPException(404, "Comic not found")
    return comic


@router.get("/comics")
def list_comics(session: Session = Depends(get_session)) -> list[dict]:
    progress = {p.comic_id: p for p in session.exec(select(Progress)).all()}
    comics = session.exec(select(Comic).order_by(Comic.added_at.desc())).all()
    return [comic_out(c, progress.get(c.id)) for c in comics]


@router.post("/comics")
def upload_comics(files: list[UploadFile] = File(...), session: Session = Depends(get_session)) -> dict:
    auto = bool(get_settings(session)["auto_detect"])
    imported, errors = [], []
    for f in files:
        name = Path(f.filename or "comic.cbz").name
        tmp = config.TMP_DIR / f"{uuid.uuid4().hex}.upload"
        try:
            with open(tmp, "wb") as out:
                shutil.copyfileobj(f.file, out, length=1024 * 1024)
            comic = import_comic(session, tmp, name, auto)
            imported.append(comic_out(comic, None))
            if auto:
                worker.enqueue(comic.id)
        except ImportError_ as e:
            errors.append({"file": name, "error": str(e)})
        except Exception as e:  # unexpected - report, keep going with other files
            errors.append({"file": name, "error": f"Import failed: {e}"})
        finally:
            tmp.unlink(missing_ok=True)
    return {"imported": imported, "errors": errors}


@router.get("/comics/{comic_id}")
def get_comic(comic_id: int, session: Session = Depends(get_session)) -> dict:
    comic = get_comic_or_404(session, comic_id)
    return comic_out(comic, session.get(Progress, comic_id))


class ComicUpdate(BaseModel):
    title: str | None = None
    series: str | None = None
    number: str | None = None
    tags: str | None = None
    direction: str | None = None


@router.patch("/comics/{comic_id}")
def update_comic(comic_id: int, body: ComicUpdate, session: Session = Depends(get_session)) -> dict:
    comic = get_comic_or_404(session, comic_id)
    data = body.model_dump(exclude_none=True)
    if "direction" in data and data["direction"] not in ("", "ltr", "rtl"):
        raise HTTPException(400, "direction must be '', 'ltr' or 'rtl'")
    for k, v in data.items():
        setattr(comic, k, v.strip() if isinstance(v, str) else v)
    session.commit()
    session.refresh(comic)
    return comic_out(comic, session.get(Progress, comic_id))


@router.delete("/comics/{comic_id}")
def remove_comic(comic_id: int, session: Session = Depends(get_session)) -> dict:
    delete_comic(session, get_comic_or_404(session, comic_id))
    return {"ok": True}


@router.post("/comics/{comic_id}/redetect")
def redetect(comic_id: int, session: Session = Depends(get_session)) -> dict:
    """Throw away AI bubbles (hand-fixed pages are kept) and analyze again."""
    comic = get_comic_or_404(session, comic_id)
    edited = [e.page for e in session.exec(select(EditedPage).where(EditedPage.comic_id == comic_id)).all()]
    stmt = delete(Bubble).where(Bubble.comic_id == comic_id, Bubble.source == "ai")
    if edited:
        stmt = stmt.where(Bubble.page.not_in(edited))
    session.exec(stmt)
    comic.bubble_status = "pending"
    comic.bubble_done_pages = 0
    comic.bubble_error = ""
    session.commit()
    worker.enqueue(comic_id)
    return comic_out(comic, session.get(Progress, comic_id))


@router.get("/comics/{comic_id}/cover")
def cover(comic_id: int, session: Session = Depends(get_session)):
    comic = get_comic_or_404(session, comic_id)
    thumb = thumb_path(comic.id)
    if thumb.exists():
        return FileResponse(thumb, media_type="image/jpeg", headers=IMMUTABLE)
    data, mtype = archive.read_page(library_path(comic), 0)
    return Response(data, media_type=mtype)


@router.get("/comics/{comic_id}/pages/{page}")
def page_image(comic_id: int, page: int, session: Session = Depends(get_session)):
    comic = get_comic_or_404(session, comic_id)
    try:
        data, mtype = archive.read_page(library_path(comic), page)
    except IndexError:
        raise HTTPException(404, "Page not found")
    return Response(data, media_type=mtype, headers=IMMUTABLE)
