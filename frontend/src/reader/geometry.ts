import type { Box, Direction } from '../api'

/**
 * Knobs of the reading-order rules. The defaults match the PC (bubbles.py /
 * panels.py); the phone-only version tunes them to the orders you set by hand
 * (src/local/learn.ts).
 */
export interface OrderTuning {
  rowOverlap: number // how much two bubbles must overlap vertically to be read side by side
  clusterGap: number // bubbles closer than this (page fraction) are read through together
  panels: boolean // read panel by panel
}

export const DEFAULT_TUNING: OrderTuning = { rowOverlap: 0.5, clusterGap: 0.012, panels: true }

let tuning: OrderTuning = DEFAULT_TUNING

export function setOrderTuning(t: OrderTuning) {
  tuning = t
}

/** Same algorithm as sort_reading_order() in backend/app/bubbles.py. */
export function sortReadingOrder(boxes: Box[], direction: Direction, rowOverlap = tuning.rowOverlap): Box[] {
  type Row = { top: number; bottom: number; minH: number; items: Box[] }
  const rows: Row[] = []
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const row = rows[rows.length - 1]
    if (row) {
      const overlap = Math.min(row.bottom, b.y + b.h) - Math.max(row.top, b.y)
      if (overlap > rowOverlap * Math.min(b.h, row.minH)) {
        row.items.push(b)
        row.bottom = Math.max(row.bottom, b.y + b.h)
        row.minH = Math.min(row.minH, b.h)
        continue
      }
    }
    rows.push({ top: b.y, bottom: b.y + b.h, minH: b.h, items: [b] })
  }
  const sign = direction === 'rtl' ? -1 : 1
  return rows.flatMap((r) => r.items.sort((a, c) => sign * (a.x + a.w / 2 - (c.x + c.w / 2))))
}

// ---- panel-aware order: same as order_bubbles() in backend/app/panels.py ----

const GROUP_GAP = 0.006 // bubbles this close (page fraction) are joined

/**
 * Bubbles that touch or overlap (joined by a connector, or one speaker's
 * stacked balloons) form one group: bubble mode pops the group out as one.
 * Groups keep the reading order of their first bubble; bubbles keep their
 * order inside the group.
 */
export function groupBubbles(boxes: Box[]): Box[][] {
  const parent = boxes.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)
      const gy = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)
      if (gx <= GROUP_GAP && gy <= GROUP_GAP) parent[find(j)] = find(i)
    }
  const groups = new Map<number, Box[]>()
  boxes.forEach((b, i) => {
    const r = find(i)
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r)!.push(b)
  })
  // Map keeps insertion order = order of each group's first bubble
  return [...groups.values()]
}

export function bounds(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x))
  const y0 = Math.min(...boxes.map((b) => b.y))
  const x1 = Math.max(...boxes.map((b) => b.x + b.w))
  const y1 = Math.max(...boxes.map((b) => b.y + b.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Touching / nearly touching bubbles are read through together. */
function clusters(boxes: Box[], gap: number): Box[][] {
  const parent = boxes.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)
      const gy = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)
      if (gx <= gap && gy <= gap) parent[find(i)] = find(j)
    }
  const groups = new Map<number, Box[]>()
  boxes.forEach((b, i) => {
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), b])
  })
  return [...groups.values()]
}

/** Joined bubbles are read down the chain; only level tops are read side by side. */
function orderCluster(boxes: Box[], direction: Direction, t: OrderTuning): Box[] {
  const rows: Box[][] = []
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const first = rows[rows.length - 1]?.[0]
    if (first && b.y - first.y < t.rowOverlap * Math.min(b.h, first.h)) rows[rows.length - 1].push(b)
    else rows.push([b])
  }
  const sign = direction === 'rtl' ? -1 : 1
  return rows.flatMap((r) => r.sort((a, c) => sign * (a.x + a.w / 2 - (c.x + c.w / 2))))
}

function orderInPanel(boxes: Box[], direction: Direction, t: OrderTuning): Box[] {
  if (!boxes.length) return []
  const keyed = clusters(boxes, t.clusterGap).map((g) => ({ ...bounds(g), g }))
  return sortReadingOrder(keyed, direction, t.rowOverlap).flatMap((k) => orderCluster((k as (typeof keyed)[number]).g, direction, t))
}

function panelFor(b: Box, panels: Box[]): number {
  const cx = b.x + b.w / 2
  const cy = b.y + b.h / 2
  let best = 0
  let bestScore = -Infinity
  panels.forEach((p, i) => {
    const ix = Math.max(0, Math.min(p.x + p.w, b.x + b.w) - Math.max(p.x, b.x))
    const iy = Math.max(0, Math.min(p.y + p.h, b.y + b.h) - Math.max(p.y, b.y))
    let score = ix * iy
    if (p.x <= cx && cx <= p.x + p.w && p.y <= cy && cy <= p.y + p.h) score += 10 - p.w * p.h
    else if (score === 0) {
      const dx = Math.max(p.x - cx, 0, cx - (p.x + p.w))
      const dy = Math.max(p.y - cy, 0, cy - (p.y + p.h))
      score = -(dx * dx + dy * dy)
    }
    if (score > bestScore) {
      best = i
      bestScore = score
    }
  })
  return best
}

/** Panel by panel, cluster by cluster, row by row. */
export function orderBubbles(boxes: Box[], panels: Box[] | undefined, direction: Direction, t: OrderTuning = tuning): Box[] {
  if (!t.panels || !panels || panels.length < 2) return orderInPanel(boxes, direction, t)
  const groups: Box[][] = panels.map(() => [])
  for (const b of boxes) groups[panelFor(b, panels)].push(b)
  return groups.flatMap((g) => orderInPanel(g, direction, t))
}

export function iou(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  return inter / (a.w * a.h + b.w * b.h - inter + 1e-12)
}

/** Panels come from the server as [x, y, w, h] arrays. */
export function toBoxes(panels: unknown): Box[] | undefined {
  if (!Array.isArray(panels)) return undefined
  return panels.map((p) => (Array.isArray(p) ? { x: p[0], y: p[1], w: p[2], h: p[3] } : (p as Box)))
}

export interface View {
  s: number // scale
  x: number // translate x (px)
  y: number // translate y (px)
}

export interface Fit {
  w: number // displayed page width at scale 1
  h: number
  offX: number // where the page sits when fitted
  offY: number
}

export function fitPage(natW: number, natH: number, vpW: number, vpH: number): Fit {
  const k = Math.min(vpW / natW, vpH / natH)
  const w = natW * k
  const h = natH * k
  return { w, h, offX: (vpW - w) / 2, offY: (vpH - h) / 2 }
}

export function fullPageView(fit: Fit): View {
  return { s: 1, x: fit.offX, y: fit.offY }
}

/** Keep the page covering the viewport when zoomed; center it when smaller. */
export function clampView(v: View, fit: Fit, vpW: number, vpH: number): View {
  const pw = fit.w * v.s
  const ph = fit.h * v.s
  const x = pw <= vpW ? (vpW - pw) / 2 : Math.min(0, Math.max(vpW - pw, v.x))
  const y = ph <= vpH ? (vpH - ph) / 2 : Math.min(0, Math.max(vpH - ph, v.y))
  return { s: v.s, x, y }
}

/** The part of the page shown for a bubble: its box plus a little margin. */
export function bubbleCrop(b: Box, aspect: number): Box {
  const pad = 0.012
  const x = Math.max(0, b.x - pad)
  const y = Math.max(0, b.y - pad * aspect)
  return { x, y, w: Math.min(1 - x, b.w + 2 * pad), h: Math.min(1 - y, b.h + 2 * pad * aspect) }
}

export interface Pop {
  // the enlarged card, in screen px
  left: number
  top: number
  width: number
  height: number
  k: number // enlargement relative to the page as displayed
  // crop of the page shown inside the card (normalized page coords)
  cx: number
  cy: number
  cw: number
  ch: number
  // where the bubble sits on screen right now (for the pop-out animation)
  fromX: number
  fromY: number
  fromS: number // its size on the page relative to the pop-out
}

/**
 * Play Books-style bubble zoom: the page stays where it is and the bubble
 * "pops out", enlarged, staying over its own spot but fully on screen.
 */
export function bubblePop(b: Box, fit: Fit, view: View, vpW: number, vpH: number, maxZoom: number): Pop {
  const { x: cx, y: cy, w: cw, h: ch } = bubbleCrop(b, fit.w / fit.h)
  const bw = Math.max(cw * fit.w * view.s, 1) // bubble size on screen now
  const bh = Math.max(ch * fit.h * view.s, 1)
  const margin = 10
  const k = Math.max(1, Math.min((vpW - 2 * margin) / bw, (vpH * 0.7) / bh, maxZoom))
  const width = bw * k
  const height = bh * k
  const fromX = view.x + (cx + cw / 2) * fit.w * view.s
  const fromY = view.y + (cy + ch / 2) * fit.h * view.s
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))
  const left = clamp(fromX - width / 2, margin, vpW - margin - width)
  const top = clamp(fromY - height / 2, margin, vpH - margin - height)
  return { left, top, width, height, k: k * view.s, cx, cy, cw, ch, fromX, fromY, fromS: 1 / k }
}
