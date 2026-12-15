import os
import tempfile
import time
from pathlib import Path

from conftest import make_cbz


def write(folder: Path, name: str, pages: list[str]) -> Path:
    p = folder / name
    p.write_bytes(make_cbz(pages))
    return p


def test_auto_import_folder(client):
    from app.watcher import watcher

    folder = Path(tempfile.mkdtemp(prefix="watch-"))
    old = write(folder, "Old One 001.cbz", ["1.png"])
    (folder / "notes.txt").write_text("not a comic")

    assert client.put("/api/watch", json={"enabled": True, "folder": "relative\\path"}).status_code == 400
    assert client.put("/api/watch", json={"enabled": True, "folder": str(folder / "missing")}).status_code == 400
    assert client.post("/api/watch/check", json={"folder": str(folder)}).json()["comics"] == 1

    # "only new comics": what's already there is left alone
    st = client.put("/api/watch", json={"enabled": True, "folder": str(folder), "import_existing": False}).json()
    assert st["enabled"] and st["folder_exists"]
    assert watcher.scan(settle=0) == []

    sub = folder / "Some Download"
    sub.mkdir()
    new = write(sub, "New Hero 002.cbz", ["1.png", "2.png"])
    titles = lambda: [c["title"] for c in client.get("/api/comics").json()]  # noqa: E731

    # a file that just appeared may still be downloading: not imported on the first look
    assert watcher.scan(settle=60) == []
    assert "New Hero 002" not in titles()
    done = watcher.scan(settle=0)
    assert [d.status for d in done] == ["imported"]
    assert "New Hero 002" in titles()
    assert new.exists() and old.exists()  # originals are never moved or deleted

    # never imported twice, even after the comic is deleted from the library
    cid = done[0].comic_id
    client.delete(f"/api/comics/{cid}")
    assert watcher.scan(settle=0) == []
    assert "New Hero 002" not in titles()

    # a broken file is reported, not retried until it changes
    bad = folder / "Broken 003.cbz"
    bad.write_bytes(b"not a zip")
    assert [d.status for d in watcher.scan(settle=0)] == ["failed"]
    assert watcher.scan(settle=0) == []
    recent = client.get("/api/watch").json()["recent"]
    assert recent[0]["name"] == "Broken 003.cbz" and recent[0]["status"] == "failed"

    # subfolders off: comics in subfolders are ignored
    write(sub, "Deep 004.cbz", ["1.png"])
    client.put("/api/watch", json={"enabled": True, "folder": str(folder), "subfolders": False, "import_existing": True})
    assert watcher.scan(settle=0) == []

    # "import what's already there" picks up existing files
    later = Path(tempfile.mkdtemp(prefix="watch2-"))
    write(later, "Existing 005.cbz", ["1.png"])
    os.utime(later / "Existing 005.cbz", (time.time() - 60, time.time() - 60))
    client.put("/api/watch", json={"enabled": True, "folder": str(later), "import_existing": True})
    assert [d.status for d in watcher.scan(settle=0)] == ["imported"]

    st = client.put("/api/watch", json={"enabled": False}).json()
    assert not st["enabled"]
    write(later, "Ignored 006.cbz", ["1.png"])
    assert watcher.scan(settle=0) == []
