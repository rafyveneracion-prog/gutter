"""Auto-import: watch a folder on the PC (e.g. Downloads) for new comics.

Every few seconds the folder is checked for .cbz/.cbr files. A new file is
imported once it has stopped changing (so half-finished downloads are left
alone). The original file is never moved, changed or deleted: a copy goes into
the library. Every file is remembered (WatchedFile), so a comic you delete from
the library doesn't come back from the folder.
"""
from __future__ import annotations

import logging
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlmodel import Session, select

from . import config
from .db import engine, get_settings
from .jobs import worker
from .library import ImportError_, import_comic
from .models import WatchedFile

log = logging.getLogger(__name__)

EXTS = {".cbz", ".cbr"}
SCAN_SECONDS = 15
# a file must look the same on two checks this far apart before it's imported
SETTLE_SECONDS = 5


def comic_files(folder: Path, subfolders: bool) -> list[Path]:
    it = folder.rglob("*") if subfolders else folder.iterdir()
    out = []
    try:
        for p in it:
            try:
                if p.suffix.lower() in EXTS and p.is_file() and not p.name.startswith((".", "~$")):
                    out.append(p)
            except OSError:
                continue
    except OSError as e:
        log.warning("Could not list %s: %s", folder, e)
    return sorted(out)


def _key(p: Path) -> str:
    return str(p.resolve())


class Watcher:
    def __init__(self) -> None:
        self._wake = threading.Event()
        self._lock = threading.Lock()  # one scan at a time
        self._thread: threading.Thread | None = None
        self._stop = False
        self._candidates: dict[str, tuple[int, float, float]] = {}  # path -> (size, mtime, first seen)
        self.last_scan: datetime | None = None
        self.last_error = ""
        self.waiting = 0  # files seen but still changing (downloading)

    # ---------- lifecycle ----------
    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop = False
        self._thread = threading.Thread(target=self._run, name="folder-watcher", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop = True
        self._wake.set()

    def poke(self) -> None:
        """Check the folder now (settings changed, or "Check now")."""
        self._wake.set()

    def _run(self) -> None:
        while not self._stop:
            try:
                self.scan()
            except Exception as e:  # keep watching whatever happens
                log.exception("Folder scan failed")
                self.last_error = str(e)
            self._wake.wait(SCAN_SECONDS)
            self._wake.clear()

    # ---------- scanning ----------
    def scan(self, settle: float = SETTLE_SECONDS) -> list[WatchedFile]:
        """Check the folder once; returns the files dealt with in this scan."""
        with self._lock, Session(engine) as session:
            s = get_settings(session)
            if not s["watch_enabled"] or not s["watch_folder"]:
                self._candidates.clear()
                self.waiting = 0
                return []
            folder = Path(s["watch_folder"])
            self.last_scan = datetime.now(timezone.utc)
            if not folder.is_dir():
                self.last_error = f"Folder not found: {folder}"
                return []
            self.last_error = ""
            known = {w.path: w for w in session.exec(select(WatchedFile)).all()}
            now = time.time()
            done: list[WatchedFile] = []
            present = set()
            for p in comic_files(folder, bool(s["watch_subfolders"])):
                key = _key(p)
                present.add(key)
                try:
                    st = p.stat()
                except OSError:
                    continue
                prev = known.get(key)
                if prev and prev.size == st.st_size and prev.mtime == st.st_mtime:
                    continue  # already dealt with
                # wait until the file stops changing (a download in progress grows)
                cand = self._candidates.get(key)
                if not cand or cand[0] != st.st_size or cand[1] != st.st_mtime:
                    self._candidates[key] = (st.st_size, st.st_mtime, now)
                    if settle > 0:
                        continue
                elif now - cand[2] < settle or now - st.st_mtime < settle:
                    continue
                done.append(self._import(session, p, key, st.st_size, st.st_mtime, bool(s["auto_detect"])))
                self._candidates.pop(key, None)
            for key in list(self._candidates):
                if key not in present:
                    del self._candidates[key]
            self.waiting = len(self._candidates)
            return done

    def _import(self, session: Session, p: Path, key: str, size: int, mtime: float, auto: bool) -> WatchedFile:
        rec = session.get(WatchedFile, key) or WatchedFile(path=key)
        rec.size, rec.mtime, rec.seen_at, rec.error, rec.comic_id = size, mtime, datetime.now(timezone.utc), "", None
        tmp = config.TMP_DIR / f"{uuid.uuid4().hex}.watch"
        try:
            shutil.copy2(p, tmp)  # the import consumes its file; keep the original untouched
            comic = import_comic(session, tmp, p.name, auto)
            rec.status, rec.comic_id = "imported", comic.id
            if auto:
                worker.enqueue(comic.id)
            log.info("Auto-imported %s", p.name)
        except ImportError_ as e:
            rec.status = "duplicate" if "Already" in str(e) else "failed"
            rec.error = str(e)
        except PermissionError:
            # still locked by the program writing it: try again on a later scan
            tmp.unlink(missing_ok=True)
            rec.status, rec.error = "failed", "File is in use; will retry"
            session.rollback()
            return rec
        except Exception as e:
            rec.status, rec.error = "failed", f"Import failed: {e}"
        finally:
            tmp.unlink(missing_ok=True)
        session.add(rec)
        session.commit()
        session.refresh(rec)
        return rec

    def mark_existing_as_seen(self, folder: Path, subfolders: bool) -> int:
        """When a folder is chosen with "only new comics": remember what's there now."""
        with self._lock, Session(engine) as session:
            known = {w.path for w in session.exec(select(WatchedFile)).all()}
            n = 0
            for p in comic_files(folder, subfolders):
                key = _key(p)
                if key in known:
                    continue
                st = p.stat()
                session.add(WatchedFile(path=key, size=st.st_size, mtime=st.st_mtime, status="skipped"))
                n += 1
            session.commit()
            return n


watcher = Watcher()
