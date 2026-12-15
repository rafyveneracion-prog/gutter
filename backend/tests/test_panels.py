import io

from PIL import Image, ImageDraw

from app.panels import detect_panels, order_bubbles, panel_order


def page_png(panels, size=(600, 900)) -> bytes:
    """White page with grey, black-bordered panels (pixel rects)."""
    img = Image.new("RGB", size, "white")
    d = ImageDraw.Draw(img)
    for x0, y0, x1, y1 in panels:
        d.rectangle((x0, y0, x1, y1), fill=(120, 140, 160), outline="black", width=3)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


# Tall panel on the left, two stacked panels on the right, one wide panel below.
LAYOUT = [(20, 20, 280, 560), (300, 20, 580, 280), (300, 300, 580, 560), (20, 580, 580, 880)]


def bubble(px, py, w=40, h=30):
    return {"x": px / 600, "y": py / 900, "w": w / 600, "h": h / 900}


def test_panel_order_ltr_and_rtl():
    tree = detect_panels(page_png(LAYOUT))
    ltr = panel_order(tree, "ltr")
    assert len(ltr) == 4
    centers = [(round((x + w / 2) * 600), round((y + h / 2) * 900)) for x, y, w, h in ltr]
    assert centers[0][0] < 300 and centers[1][1] < 300 and centers[2][1] > 300 and centers[3][1] > 600
    rtl = panel_order(tree, "rtl")
    assert rtl[0] == ltr[1] and rtl[1] == ltr[2] and rtl[2] == ltr[0] and rtl[3] == ltr[3]


def test_bubbles_follow_panels_not_rows():
    left_low = bubble(60, 400)  # low in the tall left panel
    right_top = bubble(400, 60)  # top of the right column
    left_top = bubble(60, 60)
    bottom = bubble(100, 700)
    tree = detect_panels(page_png(LAYOUT), [left_low, right_top, left_top, bottom])
    order = order_bubbles([bottom, right_top, left_low, left_top], panel_order(tree, "ltr"), "ltr")
    assert order == [left_top, left_low, right_top, bottom]


def test_touching_bubbles_are_read_together():
    # one speaker's stack on the left, another bubble up on the right, no panels
    a, b, c = bubble(50, 50, 120, 60), bubble(80, 112, 120, 60), bubble(60, 174, 120, 60)
    other = bubble(450, 120, 100, 60)
    assert order_bubbles([other, c, a, b], [], "ltr") == [a, b, c, other]


def test_connected_chain_reads_down_even_when_it_steps_left():
    top = bubble(300, 100, 160, 80)
    lower_left = bubble(150, 150, 160, 80)  # joined to `top`, half a bubble lower
    assert order_bubbles([lower_left, top], [], "ltr") == [top, lower_left]
    # side by side at the same height: still left to right
    left, right = bubble(100, 400, 120, 60), bubble(225, 395, 120, 60)
    assert order_bubbles([right, left], [], "ltr") == [left, right]
