"""SQLite engine and session helpers."""
from __future__ import annotations

import json
from typing import Any, Iterator

from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine, select

from . import config
from .models import Setting

engine = create_engine(
    f"sqlite:///{config.DB_PATH}",
    connect_args={"check_same_thread": False, "timeout": 30},
)


@event.listens_for(engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL")
    cur.execute("PRAGMA synchronous=NORMAL")
    cur.close()


def init_db() -> None:
    config.ensure_dirs()
    SQLModel.metadata.create_all(engine)


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session


DEFAULT_SETTINGS: dict[str, Any] = {
    "default_direction": "ltr",  # ltr = Western, rtl = manga
    "theme": "dark",  # dark | light | system
    "bubble_mode_default": False,
    "bubble_show_full_page": True,  # show the whole page before zooming into bubbles
    "bubble_max_zoom": 2.5,  # how much a popped-out bubble may grow
    "page_flip": True,  # page-curl animation when turning pages
    "auto_detect": True,  # analyze bubbles automatically after upload
    "watch_enabled": False,  # auto-import new comics from a folder on the PC
    "watch_folder": "",
    "watch_subfolders": True,
}


def get_settings(session: Session) -> dict[str, Any]:
    values = dict(DEFAULT_SETTINGS)
    for row in session.exec(select(Setting)).all():
        if row.key in DEFAULT_SETTINGS:
            try:
                values[row.key] = json.loads(row.value)
            except json.JSONDecodeError:
                pass
    return values


def set_settings(session: Session, updates: dict[str, Any]) -> dict[str, Any]:
    for key, value in updates.items():
        if key not in DEFAULT_SETTINGS:
            continue
        row = session.get(Setting, key)
        encoded = json.dumps(value)
        if row:
            row.value = encoded
        else:
            session.add(Setting(key=key, value=encoded))
    session.commit()
    return get_settings(session)
