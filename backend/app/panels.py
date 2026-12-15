"""Comic panel detection and panel-aware bubble reading order.

1. Everything that isn't page background (usually white or black gutters) is
   split into connected blobs; each big blob's bounding box is a panel.
   Speech bubbles are blanked out first so a balloon crossing a gutter doesn't
   glue two panels together.
2. The panels are arranged into a small tree by cutting the page into tiers
   (horizontal cuts) and columns (vertical cuts), so the panel order can be
   produced for either reading direction without re-analyzing the image.
3. Bubbles are read panel by panel, and row by row inside a panel.
"""
from __future__ import annotations

import io
from collections import deque
from typing import Iterable

from PIL import Image, ImageDraw

from .bubbles import Box, sort_reading_order

WORK_WIDTH = 360  # analysis resolution (px)
BG_TOLERANCE = 38  # grey levels
MIN_PANEL_AREA = 0.012  # of the page
CUT_TOLERANCE = 0.02  # panels may overlap a cut line by this much (page fraction)

Rect = list[float]  # [x, y, w, h], normalized
Tree = dict  # {"r": Rect, "cut": "h" | "v" | "g" | None, "kids": [Tree]}


# ---------------------------------------------------------------- image side


def _foreground(gray: Image.Image, boxes: list[Box]) -> Image.Image:
    """255 where the page has content, 0 for background (gutters, margins)."""
    w, h = gray.size
    m = max(2, int(min(w, h) * 0.015))
    border = (
        list(gray.crop((0, 0, w, m)).getdata())
        + list(gray.crop((0, h - m, w, h)).getdata())
        + list(gray.crop((0, 0, m, h)).getdata())
        + list(gray.crop((w - m, 0, w, h)).getdata())
    )
    border.sort()
    bg = border[len(border) // 2]
    fg = gray.point([0 if abs(i - bg) <= BG_TOLERANCE else 255 for i in range(256)])
    draw = ImageDraw.Draw(fg)
    for b in boxes:
        draw.rectangle((b["x"] * w, b["y"] * h, (b["x"] + b["w"]) * w, (b["y"] + b["h"]) * h), fill=0)
    return fg


def _blob_boxes(fg: Image.Image) -> list[tuple[int, int, int, int, int]]:
    """Bounding boxes (x0, y0, x1, y1, pixel count) of 8-connected blobs."""
    try:
        import cv2
        import numpy as np

        arr = np.asarray(fg, dtype=np.uint8)
        n, _, stats, _ = cv2.connectedComponentsWithStats(arr, connectivity=8)
        return [
            (int(x), int(y), int(x + w), int(y + h), int(a))
            for x, y, w, h, a in stats[1:n].tolist()
        ]
    except ImportError:  # plain-Python fallback (slower, used without the AI extras)
        pass
    w, h = fg.size
    px = fg.load()
    seen = bytearray(w * h)
    out = []
    for sy in range(h):
        for sx in range(w):
            if seen[sy * w + sx] or not px[sx, sy]:
                continue
            seen[sy * w + sx] = 1
            q = deque([(sx, sy)])
            x0 = x1 = sx
            y0 = y1 = sy
            count = 0
            while q:
                x, y = q.popleft()
                count += 1
                x0, x1, y0, y1 = min(x0, x), max(x1, x), min(y0, y), max(y1, y)
                for nx in (x - 1, x, x + 1):
                    for ny in (y - 1, y, y + 1):
                        if 0 <= nx < w and 0 <= ny < h and not seen[ny * w + nx] and px[nx, ny]:
                            seen[ny * w + nx] = 1
                            q.append((nx, ny))
            out.append((x0, y0, x1 + 1, y1 + 1, count))
    return out


EDGE_STEP = 55  # grey-level jump that counts as an edge
BORDER_COVER = 0.9  # a panel border runs along this much of the blob
BORDER_WOBBLE = 2  # px a border may drift (slightly tilted panels)


def _split_on_borders(gray: Image.Image, fg: Image.Image, blobs: list[tuple[int, int, int, int]], min_area: float, depth: int = 0) -> list[tuple[int, int, int, int]]:
    """Panels drawn edge to edge (no gutter) come out as one blob. Panel borders
    are long straight lines, which art rarely has, so cut a blob along a
    straight edge that runs across most of it, and repeat on the pieces."""
    try:
        import numpy as np
    except ImportError:
        return blobs
    g = np.asarray(gray, dtype=np.int16)
    f = np.asarray(fg, dtype=bool)
    out: list[tuple[int, int, int, int]] = []

    def best_line(sub: "np.ndarray", axis: int) -> tuple[float, int]:
        # axis 1: vertical borders (look for x), axis 0: horizontal borders
        if axis == 1:
            e = np.abs(sub[:, 2:] - sub[:, :-2]) > EDGE_STEP
        else:
            e = (np.abs(sub[2:, :] - sub[:-2, :]) > EDGE_STEP).T
        n_lines, length = e.shape[1], e.shape[0]
        if n_lines < 10 or length < 10:
            return 0.0, 0
        # allow the border to wobble a few px: OR neighbouring lines
        wob = e.copy()
        for k in range(1, BORDER_WOBBLE + 1):
            wob[:, k:] |= e[:, :-k]
            wob[:, :-k] |= e[:, k:]
        cover = wob.mean(axis=0)
        lo, hi = int(n_lines * 0.12), int(n_lines * 0.88)
        if hi <= lo:
            return 0.0, 0
        i = int(np.argmax(cover[lo:hi])) + lo
        return float(cover[i]), i + 1

    def shrink(x0: int, y0: int, x1: int, y1: int) -> tuple[int, int, int, int] | None:
        m = f[y0:y1, x0:x1]
        ys, xs = np.nonzero(m.any(axis=1))[0], np.nonzero(m.any(axis=0))[0]
        if len(ys) == 0 or len(xs) == 0:
            return None
        return x0 + int(xs[0]), y0 + int(ys[0]), x0 + int(xs[-1]) + 1, y0 + int(ys[-1]) + 1

    def visit(b: tuple[int, int, int, int], d: int) -> None:
        x0, y0, x1, y1 = b
        if d < 4:
            sub = g[y0:y1, x0:x1]
            sv, iv = best_line(sub, 1)
            sh, ih = best_line(sub, 0)
            for score, i, axis in sorted([(sh, ih, 0), (sv, iv, 1)], reverse=True):
                if score < BORDER_COVER:
                    break
                if axis == 1:
                    parts = [(x0, y0, x0 + i, y1), (x0 + i, y0, x1, y1)]
                else:
                    parts = [(x0, y0, x1, y0 + i), (x0, y0 + i, x1, y1)]
                parts = [p for p in (shrink(*q) for q in parts) if p]
                if len(parts) == 2 and all((p[2] - p[0]) * (p[3] - p[1]) >= min_area for p in parts):
                    for p in parts:
                        visit(p, d + 1)
                    return
        out.append(b)

    for b in blobs:
        visit(b, depth)
    return out


def find_panels(image_bytes: bytes, boxes: Iterable[Box] = ()) -> list[Rect]:
    with Image.open(io.BytesIO(image_bytes)) as img:
        img.draft("L", (WORK_WIDTH * 2, WORK_WIDTH * 4))  # fast JPEG decode
        gray = img.convert("L")
    w, h = gray.size
    if w > WORK_WIDTH:
        gray = gray.resize((WORK_WIDTH, max(1, round(h * WORK_WIDTH / w))), Image.BILINEAR)
    w, h = gray.size
    fg = _foreground(gray, list(boxes))
    min_area = MIN_PANEL_AREA * w * h
    blobs = [b[:4] for b in _blob_boxes(fg) if (b[2] - b[0]) * (b[3] - b[1]) >= min_area]
    blobs = _split_on_borders(gray, fg, blobs, min_area)
    rects = [[x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h] for x0, y0, x1, y1 in blobs]
    # drop panels sitting inside a bigger one (inset panels, art details)
    def inside(a: Rect, b: Rect) -> bool:
        t = 0.01
        return a is not b and a[0] >= b[0] - t and a[1] >= b[1] - t and a[0] + a[2] <= b[0] + b[2] + t and a[1] + a[3] <= b[1] + b[3] + t

    rects.sort(key=lambda r: -r[2] * r[3])
    kept: list[Rect] = []
    for r in rects:
        if not any(inside(r, k) for k in kept):
            kept.append(r)
    return kept


# ---------------------------------------------------------------- layout tree


def _gaps(spans: list[tuple[float, float]]) -> list[float]:
    """Cut positions between the (shrunk) spans."""
    cuts = []
    spans = sorted(spans)
    end = spans[0][1]
    for a, b in spans[1:]:
        if a > end:
            cuts.append((end + a) / 2)
        end = max(end, b)
    return cuts


def _bounds(rects: list[Rect]) -> Rect:
    x0 = min(r[0] for r in rects)
    y0 = min(r[1] for r in rects)
    x1 = max(r[0] + r[2] for r in rects)
    y1 = max(r[1] + r[3] for r in rects)
    return [x0, y0, x1 - x0, y1 - y0]


def build_tree(rects: list[Rect]) -> Tree | None:
    if not rects:
        return None
    if len(rects) == 1:
        return {"r": rects[0], "cut": None, "kids": []}
    t = CUT_TOLERANCE
    for axis in ("h", "v"):
        if axis == "h":
            spans = [(r[1] + min(t, r[3] / 3), r[1] + r[3] - min(t, r[3] / 3)) for r in rects]
            pos = lambda r: r[1] + r[3] / 2  # noqa: E731
        else:
            spans = [(r[0] + min(t, r[2] / 3), r[0] + r[2] - min(t, r[2] / 3)) for r in rects]
            pos = lambda r: r[0] + r[2] / 2  # noqa: E731
        cuts = _gaps(spans)
        if not cuts:
            continue
        groups: list[list[Rect]] = [[] for _ in range(len(cuts) + 1)]
        for r in rects:
            groups[sum(1 for c in cuts if pos(r) > c)].append(r)
        groups = [g for g in groups if g]
        if len(groups) < 2:
            continue
        return {"r": _bounds(rects), "cut": axis, "kids": [build_tree(g) for g in groups]}
    # tangled layout (diagonal / overlapping panels): order them like bubbles
    return {"r": _bounds(rects), "cut": "g", "kids": [{"r": r, "cut": None, "kids": []} for r in rects]}


def detect_panels(image_bytes: bytes, boxes: Iterable[Box] = ()) -> Tree | None:
    return build_tree(find_panels(image_bytes, boxes))


def panel_order(tree: Tree | None, direction: str) -> list[Rect]:
    """Leaf panels in reading order: tiers top to bottom, columns left to right
    (Western) or right to left (manga)."""
    if not tree:
        return []
    cut = tree.get("cut")
    if not cut:
        return [tree["r"]]
    kids = tree["kids"]
    if cut == "v" and direction == "rtl":
        kids = kids[::-1]
    elif cut == "g":
        order = sort_reading_order(
            [{"x": k["r"][0], "y": k["r"][1], "w": k["r"][2], "h": k["r"][3], "i": i} for i, k in enumerate(kids)],  # type: ignore[typeddict-unknown-key]
            direction,
        )
        kids = [kids[b["i"]] for b in order]  # type: ignore[typeddict-item]
    out: list[Rect] = []
    for k in kids:
        out.extend(panel_order(k, direction))
    return out


# ---------------------------------------------------------------- bubbles


def _panel_for(b: Box, panels: list[Rect]) -> int:
    cx, cy = b["x"] + b["w"] / 2, b["y"] + b["h"] / 2
    best, best_score = 0, float("-inf")
    for i, (px, py, pw, ph) in enumerate(panels):
        ix = max(0.0, min(px + pw, b["x"] + b["w"]) - max(px, b["x"]))
        iy = max(0.0, min(py + ph, b["y"] + b["h"]) - max(py, b["y"]))
        score = ix * iy
        if px <= cx <= px + pw and py <= cy <= py + ph:
            score += 10.0 - pw * ph  # holds the centre; the smaller such panel wins
        elif score == 0:  # outside every panel: the nearest one
            dx = max(px - cx, 0.0, cx - (px + pw))
            dy = max(py - cy, 0.0, cy - (py + ph))
            score = -(dx * dx + dy * dy)
        if score > best_score:
            best, best_score = i, score
    return best


CLUSTER_GAP = 0.012  # bubbles closer than this (page fraction) belong together


def _clusters(boxes: list[Box]) -> list[list[Box]]:
    """Groups of touching / nearly touching bubbles (one speaker's stack, or a
    back-and-forth chain). Each group is read through before moving on."""
    n = len(boxes)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(n):
        a = boxes[i]
        for j in range(i + 1, n):
            b = boxes[j]
            gx = max(a["x"], b["x"]) - min(a["x"] + a["w"], b["x"] + b["w"])
            gy = max(a["y"], b["y"]) - min(a["y"] + a["h"], b["y"] + b["h"])
            if gx <= CLUSTER_GAP and gy <= CLUSTER_GAP:
                parent[find(i)] = find(j)
    groups: dict[int, list[Box]] = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(boxes[i])
    return list(groups.values())


def _order_cluster(boxes: list[Box], direction: str) -> list[Box]:
    """Bubbles joined together are read down the chain: by their tops, and only
    bubbles whose tops are nearly level are read side by side."""
    rows: list[list[Box]] = []
    for b in sorted(boxes, key=lambda b: b["y"]):
        if rows:
            first = rows[-1][0]
            if b["y"] - first["y"] < 0.5 * min(b["h"], first["h"]):
                rows[-1].append(b)
                continue
        rows.append([b])
    out: list[Box] = []
    for row in rows:
        out.extend(sorted(row, key=lambda b: b["x"] + b["w"] / 2, reverse=direction == "rtl"))
    return out


def _order_in_panel(boxes: list[Box], direction: str) -> list[Box]:
    groups = _clusters(boxes)
    keyed = [{**_bounds_box(g), "i": i} for i, g in enumerate(groups)]
    out: list[Box] = []
    for k in sort_reading_order(keyed, direction):  # type: ignore[arg-type]
        out.extend(_order_cluster(groups[k["i"]], direction))  # type: ignore[typeddict-item]
    return out


def _bounds_box(boxes: list[Box]) -> Box:
    x0, y0, w, h = _bounds([[b["x"], b["y"], b["w"], b["h"]] for b in boxes])
    return {"x": x0, "y": y0, "w": w, "h": h}


def order_bubbles(boxes: Iterable[Box], panels: list[Rect], direction: str) -> list[Box]:
    """Panel by panel; inside a panel, cluster by cluster (bubbles that touch),
    and row by row inside a cluster.
    Must stay in sync with orderBubbles() in frontend/src/reader/geometry.ts."""
    boxes = list(boxes)
    if len(panels) < 2:
        return _order_in_panel(boxes, direction)
    groups: list[list[Box]] = [[] for _ in panels]
    for b in boxes:
        groups[_panel_for(b, panels)].append(b)
    out: list[Box] = []
    for g in groups:
        out.extend(_order_in_panel(g, direction))
    return out
