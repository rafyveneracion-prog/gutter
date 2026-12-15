"""FastAPI app: JSON API under /api plus the built React app."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from . import config
from .db import init_db
from .jobs import worker
from .routes import bookmarks, bubbles, collections, comics, progress, settings, watch
from .watcher import watcher

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    worker.start()
    watcher.start()  # auto-import folder (does nothing until one is chosen in Settings)
    urls = settings.lan_addresses()
    lines = ["", "  Gutter is running.", f"  On this PC:      http://localhost:{config.PORT}"]
    lines += [f"  On your phone:   https://{ip}:{config.HTTPS_PORT}   (same Wi-Fi; see Settings > Offline reading)" for ip in urls]
    lines += [f"                   http://{ip}:{config.PORT}    (no offline reading)" for ip in urls]
    print("\n".join(lines) + "\n", flush=True)
    yield
    watcher.stop()


app = FastAPI(title="Gutter", lifespan=lifespan)
for r in (comics.router, bubbles.router, bookmarks.router, collections.router, progress.router, settings.router, watch.router):
    app.include_router(r)


@app.get("/{full_path:path}", include_in_schema=False)
def spa(full_path: str):
    """Serve the built frontend; unknown routes fall back to index.html."""
    if full_path.startswith("api/"):
        raise HTTPException(404)
    dist = config.FRONTEND_DIST.resolve()
    index = dist / "index.html"
    if not index.exists():
        return {"message": "Frontend not built yet. Run: cd frontend && npm install && npm run build"}
    target = (dist / full_path).resolve()
    if full_path and target.is_file() and dist in target.parents:
        if "/assets/" in target.as_posix():
            headers = {"Cache-Control": "public, max-age=31536000, immutable"}
        elif target.name == "sw.js":  # the browser must always see the latest service worker
            headers = {"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"}
        else:
            headers = {}
        return FileResponse(target, headers=headers)
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
