"""Speech bubbles per page: read (in reading order), hand-fix, reset to AI."""
from __future__ import annotations

import json
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, delete, select

from ..bubbles import detector
from ..db import get_session, get_settings
from ..jobs import worker
from ..models import Bubble, Comic, EditedPage, PagePanels
from ..panels import order_bubbles, panel_order
from .comics import get_comic_or_404

router = APIRouter(prefix="/api")


def effective_direction(session: Session, comic: Comic) -> str:
    return comic.direction or get_settings(session)["default_direction"]


def _panels(trees: dict[int, str], page: int, direction: str) -> list[list[float]]:
    try:
        return panel_order(json.loads(trees.get(page, "null")), direction)
    except (ValueError, KeyError, TypeError):
        return []


def page_payload(rows: list[Bubble], edited: bool, direction: str, panels: list[list[float]]) -> dict:
    boxes = [{"x": b.x, "y": b.y, "w": b.w, "h": b.h} for b in sorted(rows, key=lambda b: b.order)]
    if not edited:
        boxes = order_bubbles(boxes, panels, direction)
    # panels (in reading order) let the editor's "Auto-sort" match the server
    return {"edited": edited, "boxes": boxes, "panels": panels}


@router.get("/comics/{comic_id}/bubbles")
def get_bubbles(comic_id: int, session: Session = Depends(get_session)) -> dict:
    comic = get_comic_or_404(session, comic_id)
    direction = effective_direction(session, comic)
    edited = {e.page for e in session.exec(select(EditedPage).where(EditedPage.comic_id == comic_id)).all()}
    trees = {p.page: p.tree for p in session.exec(select(PagePanels).where(PagePanels.comic_id == comic_id)).all()}
    by_page: dict[int, list[Bubble]] = defaultdict(list)
    for b in session.exec(select(Bubble).where(Bubble.comic_id == comic_id)).all():
        if b.page in edited and b.source != "user":
            continue
        by_page[b.page].append(b)
    pages = {}
    for p in by_page.keys() | edited | trees.keys():
        pages[str(p)] = page_payload(by_page.get(p, []), p in edited, direction, _panels(trees, p, direction))
    return {
        "status": comic.bubble_status,
        "error": comic.bubble_error,
        "done_pages": comic.bubble_done_pages,
        "page_count": comic.page_count,
        "direction": direction,
        "pages": pages,
    }


class BoxIn(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class PageBubbles(BaseModel):
    boxes: list[BoxIn]


def _check_page(comic: Comic, page: int) -> None:
    if page < 0 or page >= comic.page_count:
        raise HTTPException(404, "Page not found")


@router.put("/comics/{comic_id}/pages/{page}/bubbles")
def save_page_bubbles(comic_id: int, page: int, body: PageBubbles, session: Session = Depends(get_session)) -> dict:
    """Save a hand-fixed page. The list order *is* the reading order."""
    comic = get_comic_or_404(session, comic_id)
    _check_page(comic, page)
    session.exec(delete(Bubble).where(Bubble.comic_id == comic_id, Bubble.page == page, Bubble.source == "user"))
    for i, b in enumerate(body.boxes):
        session.add(Bubble(comic_id=comic_id, page=page, order=i, source="user", score=1.0, **b.model_dump()))
    if not session.get(EditedPage, (comic_id, page)):
        session.add(EditedPage(comic_id=comic_id, page=page))
    session.commit()
    tree = session.get(PagePanels, (comic_id, page))
    panels = _panels({page: tree.tree} if tree else {}, page, effective_direction(session, comic))
    return {"edited": True, "boxes": [b.model_dump() for b in body.boxes], "panels": panels}


@router.delete("/comics/{comic_id}/pages/{page}/bubbles")
def reset_page_bubbles(comic_id: int, page: int, session: Session = Depends(get_session)) -> dict:
    """Drop the hand-fixed version and let the AI analyze this page again."""
    comic = get_comic_or_404(session, comic_id)
    _check_page(comic, page)
    session.exec(delete(Bubble).where(Bubble.comic_id == comic_id, Bubble.page == page, Bubble.source == "user"))
    edited = session.get(EditedPage, (comic_id, page))
    if edited:
        session.delete(edited)
    session.commit()
    if comic.bubble_status not in ("off", "unavailable"):
        worker.enqueue(comic_id, page)
    rows = session.exec(select(Bubble).where(Bubble.comic_id == comic_id, Bubble.page == page)).all()
    direction = effective_direction(session, comic)
    tree = session.get(PagePanels, (comic_id, page))
    panels = _panels({page: tree.tree} if tree else {}, page, direction)
    return page_payload(list(rows), False, direction, panels)


@router.get("/detector")
def detector_status() -> dict:
    return {
        "installed": detector.installed(),
        "loaded": detector.loaded,
        "error": detector.error,
        "queued": worker.queued,
        "busy": worker.current is not None,
    }
