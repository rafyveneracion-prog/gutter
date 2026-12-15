from conftest import make_cbz
from test_api import upload


def test_bookmarks(client):
    cid = upload(client, "Marks 001.cbz", make_cbz(["1.png", "2.png", "3.png"]))["imported"][0]["id"]
    url = f"/api/comics/{cid}/bookmarks"
    assert client.get(url).json() == []

    assert [b["page"] for b in client.put(f"{url}/2").json()] == [2]
    assert [b["page"] for b in client.put(f"{url}/0").json()] == [0, 2]
    assert [b["page"] for b in client.put(f"{url}/2").json()] == [0, 2]  # adding twice is fine
    assert client.put(f"{url}/3").status_code == 400  # past the last page

    assert [b["page"] for b in client.delete(f"{url}/0").json()] == [2]
    assert [b["page"] for b in client.delete(f"{url}/0").json()] == [2]  # removing twice is fine

    client.delete(f"/api/comics/{cid}")
    assert client.get(url).status_code == 404
