"""Bookmarks: pages you marked to come back to.

Adding and removing are idempotent and keyed by page (no ids), so a phone
that was offline can safely replay them later.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..db import get_session
from ..models import Bookmark
from .comics import get_comic_or_404

router = APIRouter(prefix="/api/comics/{comic_id}/bookmarks")


def bookmarks_out(session: Session, comic_id: int) -> list[dict]:
    rows = session.exec(select(Bookmark).where(Bookmark.comic_id == comic_id).order_by(Bookmark.page)).all()
    return [{"page": b.page, "created_at": b.created_at.isoformat()} for b in rows]


@router.get("")
def list_bookmarks(comic_id: int, session: Session = Depends(get_session)) -> list[dict]:
    get_comic_or_404(session, comic_id)
    return bookmarks_out(session, comic_id)


@router.put("/{page}")
def add_bookmark(comic_id: int, page: int, session: Session = Depends(get_session)) -> list[dict]:
    comic = get_comic_or_404(session, comic_id)
    if not 0 <= page < comic.page_count:
        raise HTTPException(400, "No such page")
    if not session.get(Bookmark, (comic_id, page)):
        session.add(Bookmark(comic_id=comic_id, page=page))
        session.commit()
    return bookmarks_out(session, comic_id)


@router.delete("/{page}")
def remove_bookmark(comic_id: int, page: int, session: Session = Depends(get_session)) -> list[dict]:
    get_comic_or_404(session, comic_id)
    b = session.get(Bookmark, (comic_id, page))
    if b:
        session.delete(b)
        session.commit()
    return bookmarks_out(session, comic_id)
