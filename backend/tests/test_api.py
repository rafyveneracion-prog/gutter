from conftest import make_cbz

COMIC_INFO = b"""<?xml version="1.0"?>
<ComicInfo><Series>Test Manga</Series><Number>3</Number><Manga>YesAndRightToLeft</Manga><Genre>Action</Genre></ComicInfo>"""


def upload(client, name, data):
    return client.post("/api/comics", files=[("files", (name, data, "application/octet-stream"))]).json()


def test_upload_read_and_delete(client):
    res = upload(client, "My Comic 001.cbz", make_cbz(["p2.png", "p10.png", "p1.png"]))
    assert res["errors"] == []
    comic = res["imported"][0]
    assert comic["page_count"] == 3
    assert comic["series"] == "My Comic"
    assert comic["bubble_status"] == "pending"
    cid = comic["id"]

    # pages stream in natural order and the cover exists
    assert client.get(f"/api/comics/{cid}/pages/0").headers["content-type"] == "image/png"
    assert client.get(f"/api/comics/{cid}/pages/3").status_code == 404
    assert client.get(f"/api/comics/{cid}/cover").status_code == 200

    # duplicates are refused
    again = upload(client, "My Comic 001.cbz", make_cbz(["p2.png", "p10.png", "p1.png"]))
    assert again["imported"] == [] and "Already" in again["errors"][0]["error"]

    assert client.delete(f"/api/comics/{cid}").json() == {"ok": True}
    assert client.get(f"/api/comics/{cid}").status_code == 404


def test_comicinfo_sets_manga_direction(client):
    comic = upload(client, "whatever.cbz", make_cbz(["a.png"], {"ComicInfo.xml": COMIC_INFO}))["imported"][0]
    assert comic["direction"] == "rtl"
    assert comic["title"] == "Test Manga #3"
    assert comic["tags"] == "Action"


def test_rejects_non_comics(client):
    res = upload(client, "notes.txt", b"hello")
    assert res["imported"] == [] and res["errors"]
    res = upload(client, "fake.cbz", b"not a zip")
    assert "Not a CBZ or CBR" in res["errors"][0]["error"]
    res = upload(client, "empty.cbz", make_cbz([], {"readme.txt": b"x"}))
    assert "No images" in res["errors"][0]["error"]


def test_hand_fixed_bubbles_keep_their_order(client):
    cid = upload(client, "Bubbles.cbz", make_cbz(["1.png", "2.png"]))["imported"][0]["id"]
    boxes = [
        {"x": 0.6, "y": 0.1, "w": 0.2, "h": 0.1},  # deliberately "wrong" order
        {"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.1},
    ]
    assert client.put(f"/api/comics/{cid}/pages/1/bubbles", json={"boxes": boxes}).status_code == 200
    data = client.get(f"/api/comics/{cid}/bubbles").json()
    assert data["pages"]["1"]["edited"] is True
    assert data["pages"]["1"]["boxes"] == boxes

    reset = client.delete(f"/api/comics/{cid}/pages/1/bubbles").json()
    assert reset["edited"] is False and reset["boxes"] == []
    assert client.put(f"/api/comics/{cid}/pages/9/bubbles", json={"boxes": []}).status_code == 404


def test_progress_and_reading_now(client):
    cid = upload(client, "Progress.cbz", make_cbz(["1.png", "2.png", "3.png"]))["imported"][0]["id"]
    client.put(f"/api/progress/{cid}", json={"page": 1, "step": 2})
    now = client.get("/api/reading-now").json()
    assert now[0]["id"] == cid and now[0]["progress"]["page"] == 1 and not now[0]["progress"]["finished"]
    client.put(f"/api/progress/{cid}", json={"page": 2})
    assert client.get(f"/api/comics/{cid}").json()["progress"]["finished"] is True


def test_settings(client):
    assert client.get("/api/settings").json()["default_direction"] == "ltr"
    assert client.put("/api/settings", json={"default_direction": "rtl"}).json()["default_direction"] == "rtl"
    assert client.put("/api/settings", json={"nope": 1}).status_code == 400
    client.put("/api/settings", json={"default_direction": "ltr"})
