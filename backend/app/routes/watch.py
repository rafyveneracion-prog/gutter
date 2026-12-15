"""Auto-import folder: choose it, see what it imported, check it now."""
from __future__ import annotations

import os
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, func, select

from ..db import get_session, get_settings, set_settings
from ..models import Comic, WatchedFile
from ..watcher import comic_files, watcher

router = APIRouter(prefix="/api/watch")


def _folder(raw: str) -> Path:
    p = Path(os.path.expandvars(os.path.expanduser(raw.strip().strip('"'))))
    if not raw.strip() or not p.is_absolute():
        raise HTTPException(400, "Enter the folder’s full path, like C:\\Users\\you\\Downloads")
    if not p.is_dir():
        raise HTTPException(400, f"That folder doesn’t exist on the PC: {p}")
    return p


def status(session: Session) -> dict:
    s = get_settings(session)
    counts = dict(session.exec(select(WatchedFile.status, func.count()).group_by(WatchedFile.status)).all())
    recent = session.exec(
        select(WatchedFile).where(WatchedFile.status != "skipped").order_by(WatchedFile.seen_at.desc()).limit(8)
    ).all()
    titles = {c.id: c.title for c in session.exec(select(Comic).where(Comic.id.in_([r.comic_id for r in recent if r.comic_id]))).all()}
    folder = Path(s["watch_folder"]) if s["watch_folder"] else None
    return {
        "enabled": s["watch_enabled"],
        "folder": s["watch_folder"],
        "subfolders": s["watch_subfolders"],
        "folder_exists": bool(folder and folder.is_dir()),
        "last_scan": watcher.last_scan.isoformat() if watcher.last_scan else None,
        "error": watcher.last_error,
        "waiting": watcher.waiting,
        "imported": counts.get("imported", 0),
        "recent": [
            {
                "name": Path(r.path).name,
                "status": r.status,
                "error": r.error,
                "comic_id": r.comic_id if r.comic_id in titles else None,
                "title": titles.get(r.comic_id, ""),
                "at": r.seen_at.isoformat(),
            }
            for r in recent
        ],
    }


def suggestions() -> list[str]:
    home = Path.home()
    out = []
    for p in (home / "Downloads", home / "Documents" / "Comics", home / "Comics", home / "Desktop"):
        if p.is_dir():
            out.append(str(p))
    return out


@router.get("")
def get_watch(session: Session = Depends(get_session)) -> dict:
    return {**status(session), "suggestions": suggestions()}


class Check(BaseModel):
    folder: str
    subfolders: bool = True


@router.post("/check")
def check_folder(body: Check, session: Session = Depends(get_session)) -> dict:
    """How many comics are in this folder now (and how many are new to the app)?"""
    folder = _folder(body.folder)
    files = comic_files(folder, body.subfolders)
    known = set(session.exec(select(WatchedFile.path)).all())
    new = [f for f in files if str(f.resolve()) not in known]
    return {"folder": str(folder), "comics": len(files), "new": len(new)}


class WatchIn(BaseModel):
    enabled: bool
    folder: str = ""
    subfolders: bool = True
    # when turning on: also import comics that are already in the folder?
    import_existing: bool = False


@router.put("")
def set_watch(body: WatchIn, session: Session = Depends(get_session)) -> dict:
    if body.enabled:
        folder = _folder(body.folder)
        before = get_settings(session)
        changed = (
            not before["watch_enabled"]
            or before["watch_folder"] != str(folder)
            or before["watch_subfolders"] != body.subfolders
        )
        if changed and not body.import_existing:
            watcher.mark_existing_as_seen(folder, body.subfolders)
        set_settings(session, {"watch_enabled": True, "watch_folder": str(folder), "watch_subfolders": body.subfolders})
    else:
        set_settings(session, {"watch_enabled": False})
    watcher.poke()
    return {**status(session), "suggestions": suggestions()}


@router.post("/scan")
def scan_now(session: Session = Depends(get_session)) -> dict:
    watcher.scan()
    watcher.poke()  # the background loop picks up files that were still settling
    session.expire_all()
    return {**status(session), "suggestions": suggestions()}
