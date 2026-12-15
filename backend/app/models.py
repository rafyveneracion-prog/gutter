"""Database tables."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Comic(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    title: str
    series: str = ""
    number: str = ""
    tags: str = ""
    filename: str  # original upload name
    path: str  # stored .cbz file name inside LIBRARY_DIR
    page_count: int = 0
    file_size: int = 0
    direction: str = ""  # "" = use default setting, "ltr" or "rtl"
    added_at: datetime = Field(default_factory=utcnow)
    # Bubble detection: pending | processing | done | failed | unavailable | off
    bubble_status: str = "pending"
    bubble_done_pages: int = 0
    bubble_error: str = ""


class Bubble(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    comic_id: int = Field(index=True)
    page: int = Field(index=True)
    # Normalized 0..1 coordinates relative to the page image.
    x: float
    y: float
    w: float
    h: float
    order: int = 0
    source: str = "ai"  # "ai" or "user"
    score: float = 0.0


class PagePanels(SQLModel, table=True):
    """Detected panel layout of a page (JSON tree, see panels.py)."""

    comic_id: int = Field(primary_key=True)
    page: int = Field(primary_key=True)
    tree: str = "null"


class EditedPage(SQLModel, table=True):
    """Pages whose bubbles were fixed by hand; the AI never overwrites these."""

    comic_id: int = Field(primary_key=True)
    page: int = Field(primary_key=True)


class Progress(SQLModel, table=True):
    comic_id: int = Field(primary_key=True)
    page: int = 0
    step: int = 0  # bubble step within the page
    finished: bool = False
    updated_at: datetime = Field(default_factory=utcnow)


class WatchedFile(SQLModel, table=True):
    """A file the auto-import folder has dealt with, so it's never imported twice
    (not even after its comic is deleted from the library)."""

    path: str = Field(primary_key=True)  # full path, as found in the folder
    size: int = 0
    mtime: float = 0.0
    # imported | duplicate | failed | skipped (was already there when the folder was chosen)
    status: str = "imported"
    comic_id: int | None = None
    error: str = ""
    seen_at: datetime = Field(default_factory=utcnow)


class Bookmark(SQLModel, table=True):
    """A page you marked to come back to (one per page)."""

    comic_id: int = Field(primary_key=True)
    page: int = Field(primary_key=True)
    created_at: datetime = Field(default_factory=utcnow)


class Collection(SQLModel, table=True):
    """A user-made shelf: comics of one hero, genre, event..."""

    id: int | None = Field(default=None, primary_key=True)
    name: str
    created_at: datetime = Field(default_factory=utcnow)


class CollectionItem(SQLModel, table=True):
    collection_id: int = Field(primary_key=True)
    comic_id: int = Field(primary_key=True, index=True)
    position: int = 0  # order inside the collection
    added_at: datetime = Field(default_factory=utcnow)


class Setting(SQLModel, table=True):
    key: str = Field(primary_key=True)
    value: str  # JSON-encoded
