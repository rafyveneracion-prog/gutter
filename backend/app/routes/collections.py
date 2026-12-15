"""Collections: user-made shelves of comics (same hero, genre, event...).

A comic can be in any number of collections; deleting a collection never
deletes its comics.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, delete, func, select

from ..db import get_session
from ..models import Collection, CollectionItem, Comic

router = APIRouter(prefix="/api/collections")


def collection_out(session: Session, c: Collection) -> dict:
    items = session.exec(
        select(CollectionItem)
        .where(CollectionItem.collection_id == c.id)
        .order_by(CollectionItem.position, CollectionItem.added_at)
    ).all()
    return {
        "id": c.id,
        "name": c.name,
        "created_at": c.created_at.isoformat(),
        "comic_ids": [i.comic_id for i in items],
    }


def get_or_404(session: Session, collection_id: int) -> Collection:
    c = session.get(Collection, collection_id)
    if not c:
        raise HTTPException(404, "Collection not found")
    return c


def clean_name(name: str) -> str:
    name = name.strip()
    if not name:
        raise HTTPException(400, "Give the collection a name")
    return name[:100]


def add_comics(session: Session, collection_id: int, comic_ids: list[int]) -> None:
    have = set(
        session.exec(select(CollectionItem.comic_id).where(CollectionItem.collection_id == collection_id)).all()
    )
    existing = set(session.exec(select(Comic.id).where(Comic.id.in_(comic_ids))).all()) if comic_ids else set()
    last = session.exec(
        select(func.max(CollectionItem.position)).where(CollectionItem.collection_id == collection_id)
    ).one()
    pos = (last if last is not None else -1) + 1
    for cid in dict.fromkeys(comic_ids):  # keep order, drop repeats
        if cid in existing and cid not in have:
            session.add(CollectionItem(collection_id=collection_id, comic_id=cid, position=pos))
            have.add(cid)
            pos += 1


class CollectionCreate(BaseModel):
    name: str
    comic_ids: list[int] = []


class CollectionUpdate(BaseModel):
    name: str | None = None
    comic_ids: list[int] | None = None  # full new list, in order


class ComicIds(BaseModel):
    comic_ids: list[int]


@router.get("")
def list_collections(session: Session = Depends(get_session)) -> list[dict]:
    rows = session.exec(select(Collection)).all()
    rows = sorted(rows, key=lambda c: c.name.casefold())
    return [collection_out(session, c) for c in rows]


@router.post("")
def create_collection(body: CollectionCreate, session: Session = Depends(get_session)) -> dict:
    c = Collection(name=clean_name(body.name))
    session.add(c)
    session.commit()
    session.refresh(c)
    add_comics(session, c.id, body.comic_ids)
    session.commit()
    return collection_out(session, c)


@router.get("/{collection_id}")
def get_collection(collection_id: int, session: Session = Depends(get_session)) -> dict:
    return collection_out(session, get_or_404(session, collection_id))


@router.patch("/{collection_id}")
def update_collection(collection_id: int, body: CollectionUpdate, session: Session = Depends(get_session)) -> dict:
    c = get_or_404(session, collection_id)
    if body.name is not None:
        c.name = clean_name(body.name)
    if body.comic_ids is not None:
        session.exec(delete(CollectionItem).where(CollectionItem.collection_id == collection_id))
        session.flush()
        add_comics(session, collection_id, body.comic_ids)
    session.commit()
    session.refresh(c)
    return collection_out(session, c)


@router.delete("/{collection_id}")
def delete_collection(collection_id: int, session: Session = Depends(get_session)) -> dict:
    c = get_or_404(session, collection_id)
    session.exec(delete(CollectionItem).where(CollectionItem.collection_id == collection_id))
    session.delete(c)
    session.commit()
    return {"ok": True}


@router.post("/{collection_id}/comics")
def add_to_collection(collection_id: int, body: ComicIds, session: Session = Depends(get_session)) -> dict:
    c = get_or_404(session, collection_id)
    add_comics(session, collection_id, body.comic_ids)
    session.commit()
    return collection_out(session, c)


@router.delete("/{collection_id}/comics/{comic_id}")
def remove_from_collection(collection_id: int, comic_id: int, session: Session = Depends(get_session)) -> dict:
    c = get_or_404(session, collection_id)
    session.exec(
        delete(CollectionItem).where(CollectionItem.collection_id == collection_id, CollectionItem.comic_id == comic_id)
    )
    session.commit()
    return collection_out(session, c)
