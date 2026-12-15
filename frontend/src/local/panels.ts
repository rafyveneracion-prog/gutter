/**
 * Comic panel detection, ported from backend/app/panels.py (keep in step).
 *
 * 1. Everything that isn't page background (gutters, margins) is split into
 *    connected blobs; each big blob's bounding box is a panel. Speech bubbles
 *    are blanked out first so a balloon crossing a gutter doesn't glue panels.
 * 2. Blobs holding panels drawn edge to edge are cut along long straight lines.
 * 3. Panels are arranged into a tree of tiers and columns so their order can be
 *    produced for either reading direction.
 */
import type { Box, Direction } from '../api'
import { DEFAULT_TUNING, sortReadingOrder } from '../reader/geometry'
import type { PanelTree } from './db'

export const WORK_WIDTH = 360 // analysis resolution (px)
const BG_TOLERANCE = 38 // grey levels
const MIN_PANEL_AREA = 0.012 // of the page
const CUT_TOLERANCE = 0.02
const EDGE_STEP = 55
const BORDER_COVER = 0.9
const BORDER_WOBBLE = 2

type Rect = number[] // [x, y, w, h] normalized
type PxBox = [number, number, number, number] // x0, y0, x1, y1 (exclusive)

function foreground(gray: Uint8Array, w: number, h: number, boxes: Box[]): Uint8Array {
  const m = Math.max(2, Math.floor(Math.min(w, h) * 0.015))
  const border: number[] = []
  for (let y = 0; y < m; y++) for (let x = 0; x < w; x++) border.push(gray[y * w + x])
  for (let y = h - m; y < h; y++) for (let x = 0; x < w; x++) border.push(gray[y * w + x])
  for (let y = 0; y < h; y++) for (let x = 0; x < m; x++) border.push(gray[y * w + x])
  for (let y = 0; y < h; y++) for (let x = w - m; x < w; x++) border.push(gray[y * w + x])
  border.sort((a, b) => a - b)
  const bg = border[Math.floor(border.length / 2)]
  const fg = new Uint8Array(w * h)
  for (let i = 0; i < fg.length; i++) fg[i] = Math.abs(gray[i] - bg) <= BG_TOLERANCE ? 0 : 1
  for (const b of boxes) {
    // whole pixels, both corners included (like Pillow's draw.rectangle)
    const x0 = Math.max(0, Math.trunc(b.x * w))
    const y0 = Math.max(0, Math.trunc(b.y * h))
    const x1 = Math.min(w - 1, Math.trunc((b.x + b.w) * w))
    const y1 = Math.min(h - 1, Math.trunc((b.y + b.h) * h))
    for (let y = y0; y <= y1; y++) fg.fill(0, y * w + x0, y * w + x1 + 1)
  }
  return fg
}

/** Bounding boxes of 8-connected blobs. */
function blobBoxes(fg: Uint8Array, w: number, h: number): PxBox[] {
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const out: PxBox[] = []
  for (let start = 0; start < fg.length; start++) {
    if (seen[start] || !fg[start]) continue
    seen[start] = 1
    let top = 0
    stack[top++] = start
    let x0 = w
    let y0 = h
    let x1 = -1
    let y1 = -1
    while (top) {
      const p = stack[--top]
      const x = p % w
      const y = (p - x) / w
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let ny = y - 1; ny <= y + 1; ny++) {
        if (ny < 0 || ny >= h) continue
        for (let nx = x - 1; nx <= x + 1; nx++) {
          if (nx < 0 || nx >= w) continue
          const q = ny * w + nx
          if (!seen[q] && fg[q]) {
            seen[q] = 1
            stack[top++] = q
          }
        }
      }
    }
    out.push([x0, y0, x1 + 1, y1 + 1])
  }
  return out
}

/** Best straight edge across a region: [cover, position]. axis 1 = vertical borders. */
function bestLine(gray: Uint8Array, w: number, b: PxBox, axis: 0 | 1): [number, number] {
  const [x0, y0, x1, y1] = b
  const rows = y1 - y0
  const cols = x1 - x0
  const nLines = axis === 1 ? cols - 2 : rows - 2
  const length = axis === 1 ? rows : cols
  if (nLines < 10 || length < 10) return [0, 0]
  // edge[line][along]
  const e = new Uint8Array(nLines * length)
  for (let line = 0; line < nLines; line++)
    for (let a = 0; a < length; a++) {
      const d =
        axis === 1
          ? gray[(y0 + a) * w + x0 + line + 2] - gray[(y0 + a) * w + x0 + line]
          : gray[(y0 + line + 2) * w + x0 + a] - gray[(y0 + line) * w + x0 + a]
      e[line * length + a] = Math.abs(d) > EDGE_STEP ? 1 : 0
    }
  const lo = Math.floor(nLines * 0.12)
  const hi = Math.floor(nLines * 0.88)
  if (hi <= lo) return [0, 0]
  let best = -1
  let bestI = lo
  for (let line = lo; line < hi; line++) {
    let n = 0
    for (let a = 0; a < length; a++) {
      let on = 0
      for (let k = -BORDER_WOBBLE; k <= BORDER_WOBBLE && !on; k++) {
        const l = line + k
        if (l >= 0 && l < nLines && e[l * length + a]) on = 1
      }
      n += on
    }
    const cover = n / length
    if (cover > best) {
      best = cover
      bestI = line
    }
  }
  return [best, bestI + 1]
}

function shrink(fg: Uint8Array, w: number, b: PxBox): PxBox | null {
  const [x0, y0, x1, y1] = b
  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (fg[y * w + x]) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
  if (maxX < 0) return null
  return [minX, minY, maxX + 1, maxY + 1]
}

function splitOnBorders(gray: Uint8Array, fg: Uint8Array, w: number, blobs: PxBox[], minArea: number): PxBox[] {
  const out: PxBox[] = []
  const area = (p: PxBox) => (p[2] - p[0]) * (p[3] - p[1])
  const visit = (b: PxBox, d: number) => {
    if (d < 4) {
      const [sv, iv] = bestLine(gray, w, b, 1)
      const [sh, ih] = bestLine(gray, w, b, 0)
      const options: [number, number, 0 | 1][] = [
        [sh, ih, 0],
        [sv, iv, 1],
      ]
      // like Python's sorted(..., reverse=True) on (score, i, axis)
      options.sort((a, c) => c[0] - a[0] || c[1] - a[1] || c[2] - a[2])
      for (const [score, i, axis] of options) {
        if (score < BORDER_COVER) break
        const [x0, y0, x1, y1] = b
        const halves: PxBox[] =
          axis === 1
            ? [
                [x0, y0, x0 + i, y1],
                [x0 + i, y0, x1, y1],
              ]
            : [
                [x0, y0, x1, y0 + i],
                [x0, y0 + i, x1, y1],
              ]
        const parts = halves.map((q) => shrink(fg, w, q)).filter((p): p is PxBox => !!p)
        if (parts.length === 2 && parts.every((p) => area(p) >= minArea)) {
          parts.forEach((p) => visit(p, d + 1))
          return
        }
      }
    }
    out.push(b)
  }
  blobs.forEach((b) => visit(b, 0))
  return out
}

/** Panels of a page (grayscale, WORK_WIDTH wide), largest first. */
export function findPanels(gray: Uint8Array, w: number, h: number, boxes: Box[] = []): Rect[] {
  const fg = foreground(gray, w, h, boxes)
  const minArea = MIN_PANEL_AREA * w * h
  let blobs = blobBoxes(fg, w, h).filter((b) => (b[2] - b[0]) * (b[3] - b[1]) >= minArea)
  blobs = splitOnBorders(gray, fg, w, blobs, minArea)
  const rects = blobs.map(([x0, y0, x1, y1]) => [x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h])
  const t = 0.01
  const inside = (a: Rect, b: Rect) =>
    a !== b && a[0] >= b[0] - t && a[1] >= b[1] - t && a[0] + a[2] <= b[0] + b[2] + t && a[1] + a[3] <= b[1] + b[3] + t
  rects.sort((a, b) => b[2] * b[3] - a[2] * a[3])
  const kept: Rect[] = []
  for (const r of rects) if (!kept.some((k) => inside(r, k))) kept.push(r)
  return kept
}

// ---------------------------------------------------------------- layout tree

function gaps(spans: [number, number][]): number[] {
  const cuts: number[] = []
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let end = sorted[0][1]
  for (const [a, b] of sorted.slice(1)) {
    if (a > end) cuts.push((end + a) / 2)
    end = Math.max(end, b)
  }
  return cuts
}

function rectBounds(rects: Rect[]): Rect {
  const x0 = Math.min(...rects.map((r) => r[0]))
  const y0 = Math.min(...rects.map((r) => r[1]))
  const x1 = Math.max(...rects.map((r) => r[0] + r[2]))
  const y1 = Math.max(...rects.map((r) => r[1] + r[3]))
  return [x0, y0, x1 - x0, y1 - y0]
}

export function buildTree(rects: Rect[]): PanelTree | null {
  if (!rects.length) return null
  if (rects.length === 1) return { r: rects[0], cut: null, kids: [] }
  const t = CUT_TOLERANCE
  for (const axis of ['h', 'v'] as const) {
    const spans: [number, number][] =
      axis === 'h'
        ? rects.map((r) => [r[1] + Math.min(t, r[3] / 3), r[1] + r[3] - Math.min(t, r[3] / 3)])
        : rects.map((r) => [r[0] + Math.min(t, r[2] / 3), r[0] + r[2] - Math.min(t, r[2] / 3)])
    const pos = axis === 'h' ? (r: Rect) => r[1] + r[3] / 2 : (r: Rect) => r[0] + r[2] / 2
    const cuts = gaps(spans)
    if (!cuts.length) continue
    const groups: Rect[][] = Array.from({ length: cuts.length + 1 }, () => [])
    for (const r of rects) groups[cuts.filter((c) => pos(r) > c).length].push(r)
    const nonEmpty = groups.filter((g) => g.length)
    if (nonEmpty.length < 2) continue
    return { r: rectBounds(rects), cut: axis, kids: nonEmpty.map((g) => buildTree(g)!) }
  }
  return { r: rectBounds(rects), cut: 'g', kids: rects.map((r) => ({ r, cut: null, kids: [] })) }
}

/** Leaf panels in reading order. */
export function panelOrder(tree: PanelTree | null, direction: Direction): Rect[] {
  if (!tree) return []
  if (!tree.cut) return [tree.r]
  let kids = tree.kids
  if (tree.cut === 'v' && direction === 'rtl') kids = [...kids].reverse()
  else if (tree.cut === 'g') {
    const keyed = kids.map((k, i) => ({ x: k.r[0], y: k.r[1], w: k.r[2], h: k.r[3], i }))
    kids = (sortReadingOrder(keyed, direction, DEFAULT_TUNING.rowOverlap) as typeof keyed).map((b) => kids[b.i])
  }
  return kids.flatMap((k) => panelOrder(k, direction))
}
