from app.archive import natural_key, page_names
from app.bubbles import sort_reading_order
from app.library import parse_filename


def test_natural_page_order_skips_junk():
    names = ["p10.jpg", "p2.jpg", "p1.jpg", "__MACOSX/._p1.jpg", "notes.txt", "sub/", ".hidden.png", "ComicInfo.xml"]
    assert page_names(names) == ["p1.jpg", "p2.jpg", "p10.jpg"]
    assert natural_key("a2") < natural_key("a10")


def test_parse_filename():
    assert parse_filename("Saga 012 (2013) (Digital).cbz") == ("Saga 012", "Saga", "012")
    assert parse_filename("One_Piece_v01.cbr")[1:] == ("One Piece", "01")
    assert parse_filename("Batman #5.cbz")[1:] == ("Batman", "5")
    assert parse_filename("Watchmen.cbz") == ("Watchmen", "Watchmen", "")


def box(x, y, w=0.2, h=0.1):
    return {"x": x, "y": y, "w": w, "h": h}


# A page with two rows of bubbles; second row's bubbles are slightly staggered.
A, B = box(0.05, 0.05), box(0.60, 0.07)
C, D, E = box(0.70, 0.50), box(0.40, 0.52), box(0.05, 0.48)


def test_sort_ltr():
    assert sort_reading_order([C, A, E, B, D], "ltr") == [A, B, E, D, C]


def test_sort_rtl_manga():
    assert sort_reading_order([C, A, E, B, D], "rtl") == [B, A, C, D, E]


def test_sort_separates_rows_that_barely_touch():
    top, bottom = box(0.6, 0.10, h=0.10), box(0.1, 0.19, h=0.10)  # 0.01 overlap -> new row
    assert sort_reading_order([bottom, top], "ltr") == [top, bottom]
