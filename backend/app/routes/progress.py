"""Reading progress and the "Reading now" shelf."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..db import get_session
from ..models import Comic, Progress, utcnow
from .comics import comic_out, get_comic_or_404

router = APIRouter(prefix="/api")


class ProgressIn(BaseModel):
    page: int = Field(ge=0)
    step: int = Field(default=0, ge=0)


@router.put("/progress/{comic_id}")
def save_progress(comic_id: int, body: ProgressIn, session: Session = Depends(get_session)) -> dict:
    comic = get_comic_or_404(session, comic_id)
    page = min(body.page, max(comic.page_count - 1, 0))
    p = session.get(Progress, comic_id) or Progress(comic_id=comic_id)
    p.page = page
    p.step = body.step
    p.finished = page >= comic.page_count - 1
    p.updated_at = utcnow()
    session.add(p)
    session.commit()
    return {"ok": True}


@router.delete("/progress/{comic_id}")
def clear_progress(comic_id: int, session: Session = Depends(get_session)) -> dict:
    p = session.get(Progress, comic_id)
    if p:
        session.delete(p)
        session.commit()
    return {"ok": True}


@router.get("/reading-now")
def reading_now(session: Session = Depends(get_session)) -> list[dict]:
    rows = session.exec(
        select(Comic, Progress).join(Progress, Progress.comic_id == Comic.id).order_by(Progress.updated_at.desc())
    ).all()
    return [comic_out(c, p) for c, p in rows]
