from conftest import make_cbz
from test_api import upload


def test_collections_crud(client):
    a = upload(client, "Hero One 001.cbz", make_cbz(["1.png"]))["imported"][0]["id"]
    b = upload(client, "Hero One 002.cbz", make_cbz(["1.png", "2.png"]))["imported"][0]["id"]
    c = upload(client, "Other 001.cbz", make_cbz(["1.png", "2.png", "3.png"]))["imported"][0]["id"]

    assert client.post("/api/collections", json={"name": "  "}).status_code == 400

    col = client.post("/api/collections", json={"name": " Hero One ", "comic_ids": [b, a, b, 9999]}).json()
    assert col["name"] == "Hero One"
    assert col["comic_ids"] == [b, a]  # order kept, repeats and unknown ids dropped

    col = client.post(f"/api/collections/{col['id']}/comics", json={"comic_ids": [a, c]}).json()
    assert col["comic_ids"] == [b, a, c]

    col = client.delete(f"/api/collections/{col['id']}/comics/{a}").json()
    assert col["comic_ids"] == [b, c]

    col = client.patch(f"/api/collections/{col['id']}", json={"name": "Heroes", "comic_ids": [c, b]}).json()
    assert col["name"] == "Heroes" and col["comic_ids"] == [c, b]

    client.post("/api/collections", json={"name": "action"})
    names = [x["name"] for x in client.get("/api/collections").json()]
    assert names == ["action", "Heroes"]  # alphabetical, case-insensitive

    # deleting a comic removes it from collections; deleting a collection keeps comics
    client.delete(f"/api/comics/{c}")
    assert client.get(f"/api/collections/{col['id']}").json()["comic_ids"] == [b]
    assert client.delete(f"/api/collections/{col['id']}").json() == {"ok": True}
    assert client.get(f"/api/collections/{col['id']}").status_code == 404
    assert client.get(f"/api/comics/{b}").status_code == 200
