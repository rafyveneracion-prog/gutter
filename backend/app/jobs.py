"""Background worker that runs bubble detection one comic (or page) at a time."""
from __future__ import annotations

import json
import logging
import queue
import threading
from dataclasses import dataclass

from sqlmodel import Session, delete, func, select

from . import archive
from .bubbles import detector
from .db import engine
from .library import library_path
from .models import Bubble, Comic, EditedPage, PagePanels
from .panels import detect_panels

log = logging.getLogger("comics.jobs")


@dataclass(frozen=True)
class Job:
    comic_id: int
    page: int | None = None  # None = whole comic
    kind: str = "detect"  # "detect" (bubbles + panels) or "panels" (layout only)


class Worker:
    def __init__(self) -> None:
        self.q: "queue.Queue[Job]" = queue.Queue()
        self.current: Job | None = None
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, name="bubble-worker", daemon=True)
        self._thread.start()
        # Resume anything left unfinished by a previous run.
        with Session(engine) as s:
            for c in s.exec(select(Comic).where(Comic.bubble_status.in_(["pending", "processing"]))).all():
                self.enqueue(c.id)
            # Comics analyzed before panel detection existed (or missing pages).
            counts = dict(
                s.exec(select(PagePanels.comic_id, func.count()).group_by(PagePanels.comic_id)).all()
            )
            for c in s.exec(select(Comic).where(Comic.bubble_status.not_in(["pending", "processing"]))).all():
                if counts.get(c.id, 0) < c.page_count:
                    self.enqueue(c.id, kind="panels")

    def enqueue(self, comic_id: int, page: int | None = None, kind: str = "detect") -> None:
        self.q.put(Job(comic_id, page, kind))

    @property
    def queued(self) -> int:
        return self.q.qsize()

    def _run(self) -> None:
        while True:
            job = self.q.get()
            self.current = job
            try:
                if job.kind == "panels":
                    self._panels_comic(job.comic_id)
                elif job.page is None:
                    self._process_comic(job.comic_id)
                else:
                    self._process_page(job.comic_id, job.page)
            except Exception:
                log.exception("Job %s failed", job)
            finally:
                self.current = None
                self.q.task_done()

    # -- helpers -----------------------------------------------------------

    @staticmethod
    def _save_panels(s: Session, comic_id: int, page: int, data: bytes, boxes: list) -> None:
        try:
            tree = detect_panels(data, boxes)
        except Exception as e:  # never let layout analysis break detection
            log.warning("Panel detection failed on comic %s page %s: %s", comic_id, page, e)
            tree = None
        row = s.get(PagePanels, (comic_id, page)) or PagePanels(comic_id=comic_id, page=page)
        row.tree = json.dumps(tree)
        s.add(row)

    @classmethod
    def _detect_page(cls, s: Session, comic: Comic, page: int) -> None:
        data, _ = archive.read_page(library_path(comic), page)
        found = detector.detect(data)
        s.exec(delete(Bubble).where(Bubble.comic_id == comic.id, Bubble.page == page, Bubble.source == "ai"))
        for box, score in found:
            s.add(Bubble(comic_id=comic.id, page=page, source="ai", score=score, **box))
        cls._save_panels(s, comic.id, page, data, [b for b, _ in found])

    def _panels_comic(self, comic_id: int) -> None:
        """Work out panel layouts for pages analyzed before panels existed."""
        with Session(engine) as s:
            comic = s.get(Comic, comic_id)
            if not comic:
                return
            have = {p.page for p in s.exec(select(PagePanels).where(PagePanels.comic_id == comic_id)).all()}
            boxes: dict[int, list] = {}
            for b in s.exec(select(Bubble).where(Bubble.comic_id == comic_id)).all():
                boxes.setdefault(b.page, []).append({"x": b.x, "y": b.y, "w": b.w, "h": b.h})
            path = library_path(comic)
            for page in range(comic.page_count):
                if page in have:
                    continue
                try:
                    data, _ = archive.read_page(path, page)
                except Exception:
                    return  # comic deleted or file missing
                self._save_panels(s, comic_id, page, data, boxes.get(page, []))
                s.commit()

    def _process_comic(self, comic_id: int) -> None:
        with Session(engine) as s:
            comic = s.get(Comic, comic_id)
            if not comic or comic.bubble_status == "done":
                return
            if not detector.load():
                comic.bubble_status = "unavailable"
                comic.bubble_error = detector.error
                s.commit()
                self.enqueue(comic_id, kind="panels")  # still useful for hand-marked bubbles
                return
            comic.bubble_status = "processing"
            comic.bubble_error = ""
            s.commit()
            edited = {e.page for e in s.exec(select(EditedPage).where(EditedPage.comic_id == comic_id)).all()}
            start = comic.bubble_done_pages
            for page in range(start, comic.page_count):
                try:
                    s.refresh(comic)  # picks up deletion / redetect requests
                except Exception:
                    return  # comic was deleted
                if comic.bubble_status != "processing":
                    return  # redetect was requested; the queued job starts over
                if page not in edited:
                    try:
                        self._detect_page(s, comic, page)
                    except Exception as e:
                        log.warning("Detection failed on comic %s page %s: %s", comic_id, page, e)
                comic.bubble_done_pages = page + 1
                s.commit()
            comic.bubble_status = "done"
            s.commit()
        self._panels_comic(comic_id)  # edited / failed pages

    def _process_page(self, comic_id: int, page: int) -> None:
        with Session(engine) as s:
            comic = s.get(Comic, comic_id)
            if not comic or not detector.load():
                return
            self._detect_page(s, comic, page)
            s.commit()


worker = Worker()
