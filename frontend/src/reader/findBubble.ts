/**
 * Tap-to-add: find the bubble under a tap from the page image itself.
 *
 * A speech bubble is an area of one flat colour (usually white) closed by an
 * outline. Starting at the tap, fill outwards across pixels of that colour;
 * the bubble is the box around what was filled (its lettering is inside the
 * box even though the fill flows around it). Small gaps in the outline are
 * closed by thickening the dark parts a little. If the fill escapes (no
 * outline, or a gap too wide), that try is given up.
 */
import type { Box } from '../api'

const WORK = 900 // longest side of the working copy, px
const TOLERANCE = 48 // per colour channel, 0-255
const MAX_AREA = 0.2 // of the page: more means the fill escaped
const MIN_W = 0.03 // of the page width
const MIN_H = 0.015

interface Pixels {
  w: number
  h: number
  d: Uint8ClampedArray
}

const cache = new WeakMap<HTMLImageElement, Pixels>()

function pixels(img: HTMLImageElement): Pixels {
  const hit = cache.get(img)
  if (hit) return hit
  const k = Math.min(1, WORK / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * k))
  const h = Math.max(1, Math.round(img.naturalHeight * k))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  const p = { w, h, d: ctx.getImageData(0, 0, w, h).data }
  cache.set(img, p)
  return p
}

const light = (px: Pixels, i: number) => (px.d[i * 4] * 299 + px.d[i * 4 + 1] * 587 + px.d[i * 4 + 2] * 114) / 1000

interface Region {
  x0: number
  y0: number
  x1: number
  y1: number
  count: number
  seen: Uint8Array
}

/** Fill from `seed`; the filled area, or null if it escaped. */
function fill(px: Pixels, seed: number, grow: number): Region | null {
  const { w, h, d } = px
  const n = w * h
  const r = d[seed * 4]
  const g = d[seed * 4 + 1]
  const b = d[seed * 4 + 2]
  let wall = new Uint8Array(n)
  for (let i = 0; i < n; i++)
    wall[i] = Math.abs(d[i * 4] - r) > TOLERANCE || Math.abs(d[i * 4 + 1] - g) > TOLERANCE || Math.abs(d[i * 4 + 2] - b) > TOLERANCE ? 1 : 0
  for (let k = 0; k < grow; k++) {
    const next = wall.slice()
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (wall[i]) continue
        if ((x > 0 && wall[i - 1]) || (x < w - 1 && wall[i + 1]) || (y > 0 && wall[i - w]) || (y < h - 1 && wall[i + w])) next[i] = 1
      }
    wall = next
  }
  if (wall[seed]) return null
  const seen = new Uint8Array(n)
  const stack = new Int32Array(n)
  let top = 0
  stack[top++] = seed
  seen[seed] = 1
  let count = 0
  let x0 = w
  let y0 = h
  let x1 = 0
  let y1 = 0
  const limit = MAX_AREA * n
  while (top) {
    const i = stack[--top]
    const x = i % w
    const y = (i - x) / w
    if (++count > limit) return null
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (x > 0 && !seen[i - 1] && !wall[i - 1]) (seen[i - 1] = 1), (stack[top++] = i - 1)
    if (x < w - 1 && !seen[i + 1] && !wall[i + 1]) (seen[i + 1] = 1), (stack[top++] = i + 1)
    if (y > 0 && !seen[i - w] && !wall[i - w]) (seen[i - w] = 1), (stack[top++] = i - w)
    if (y < h - 1 && !seen[i + w] && !wall[i + w]) (seen[i + w] = 1), (stack[top++] = i + w)
  }
  if (x1 - x0 > 0.9 * w || y1 - y0 > 0.6 * h) return null
  return { x0, y0, x1, y1, count, seen }
}

/**
 * The filled area without its narrow parts: a bubble's tail, or the neck
 * joining it to the next bubble. The area (with its lettering filled in) is
 * shrunk until parts much narrower than the bubble's body vanish; the piece
 * left nearest the tap, grown back, is the bubble.
 */
function trimNarrow(px: Pixels, r: Region, from: number): { x0: number; y0: number; x1: number; y1: number } {
  const { w, h } = px
  let R = Math.max(3, Math.round(0.012 * w))
  const ox = r.x0 - 1
  const oy = r.y0 - 1
  const bw = r.x1 - r.x0 + 3
  const bh = r.y1 - r.y0 + 3
  const n = bw * bh
  const filled = (i: number) => {
    const gx = ox + (i % bw)
    const gy = oy + Math.floor(i / bw)
    return gx >= 0 && gy >= 0 && gx < w && gy < h && r.seen[gy * w + gx] === 1
  }
  // 1. the area plus the holes the lettering made in it: everything not reachable from the window's edge
  const outside = new Uint8Array(n)
  const stack = new Int32Array(n)
  let top = 0
  for (let i = 0; i < n; i++) {
    const x = i % bw
    const y = (i - x) / bw
    if ((x === 0 || y === 0 || x === bw - 1 || y === bh - 1) && !filled(i)) (outside[i] = 1), (stack[top++] = i)
  }
  while (top) {
    const i = stack[--top]
    const x = i % bw
    for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw])
      if (j >= 0 && j < n && !outside[j] && !filled(j)) (outside[j] = 1), (stack[top++] = j)
  }
  // 2. distance from the edge of the area (chessboard)
  const dist = new Uint16Array(n)
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x
      if (outside[i]) continue
      let d = 1e4
      if (x > 0) d = Math.min(d, dist[i - 1] + 1)
      if (y > 0) d = Math.min(d, dist[i - bw] + 1, x > 0 ? dist[i - bw - 1] + 1 : 1e4, x < bw - 1 ? dist[i - bw + 1] + 1 : 1e4)
      dist[i] = x === 0 || y === 0 ? 1 : d
    }
  for (let y = bh - 1; y >= 0; y--)
    for (let x = bw - 1; x >= 0; x--) {
      const i = y * bw + x
      if (outside[i]) continue
      let d = dist[i]
      if (x < bw - 1) d = Math.min(d, dist[i + 1] + 1)
      if (y < bh - 1) d = Math.min(d, dist[i + bw] + 1, x < bw - 1 ? dist[i + bw + 1] + 1 : 1e4, x > 0 ? dist[i + bw - 1] + 1 : 1e4)
      dist[i] = d
    }
  // how deep the shrinking goes: part of the way into the area's thickest part, so a
  // tail or a join (narrower than the bubble's body) vanishes but the body doesn't.
  // 0.4 fitted best on test pages (82% of taps matched the AI's box, vs 76% without).
  let deepest = 0
  for (let i = 0; i < n; i++) if (dist[i] > deepest) deepest = dist[i]
  R = Math.max(R, Math.round(0.4 * deepest))
  // 3. from the tap, walk through the area to the nearest point of its thick part ...
  const fx = (from % w) - ox
  const fy = Math.floor(from / w) - oy
  const seen = new Uint8Array(n)
  const queue = new Int32Array(n)
  let head = 0
  let tail = 0
  queue[tail++] = fy * bw + fx
  seen[fy * bw + fx] = 1
  let core = -1
  while (head < tail) {
    const i = queue[head++]
    if (dist[i] > R) {
      core = i
      break
    }
    const x = i % bw
    for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw])
      if (j >= 0 && j < n && !seen[j] && !outside[j]) (seen[j] = 1), (queue[tail++] = j)
  }
  if (core < 0) return r // all of it is narrow: keep it whole
  // ... and take that thick part, grown back by what was shrunk
  let x0 = bw
  let y0 = bh
  let x1 = 0
  let y1 = 0
  seen.fill(0)
  top = 0
  stack[top++] = core
  seen[core] = 1
  while (top) {
    const i = stack[--top]
    const x = i % bw
    const y = (i - x) / bw
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw])
      if (j >= 0 && j < n && !seen[j] && dist[j] > R) (seen[j] = 1), (stack[top++] = j)
  }
  return {
    x0: Math.max(r.x0, ox + x0 - R),
    y0: Math.max(r.y0, oy + y0 - R),
    x1: Math.min(r.x1, ox + x1 + R),
    y1: Math.min(r.y1, oy + y1 + R),
  }
}

/** The bubble around point p (0-1 page coordinates), or null if none was found. */
export function bubbleAt(img: HTMLImageElement, p: { x: number; y: number }): Box | null {
  if (!img.complete || !img.naturalWidth) return null
  const px = pixels(img)
  const { w, h } = px
  const tx = Math.min(w - 1, Math.max(0, Math.round(p.x * (w - 1))))
  const ty = Math.min(h - 1, Math.max(0, Math.round(p.y * (h - 1))))
  // the tap itself, then points around it (the tap may land on a letter)
  const seeds: number[] = [ty * w + tx]
  for (const rad of [0.01, 0.02, 0.035])
    for (let a = 0; a < 8; a++) {
      const sx = Math.round(tx + Math.cos((a * Math.PI) / 4) * rad * w)
      const sy = Math.round(ty + Math.sin((a * Math.PI) / 4) * rad * w)
      if (sx >= 0 && sy >= 0 && sx < w && sy < h) seeds.push(sy * w + sx)
    }
  // A tap on lettering can start inside a pocket between letters; the bubble
  // is the biggest closed area found around the tap.
  let best: Box | null = null
  let bestCount = 0
  let covered: Uint8Array | null = null
  for (const seed of seeds) {
    if (light(px, seed) < 120) continue // ink, not a bubble's inside
    if (covered?.[seed]) continue // inside the best area already
    // thicken dark lines only if the fill escapes through a gap in the outline
    for (const grow of [0, 1, 2, 3]) {
      const filled = fill(px, seed, grow)
      if (!filled) continue
      const r = trimNarrow(px, filled, seed)
      const pad = grow + 1
      const box: Box = { x: Math.max(0, (r.x0 - pad) / w), y: Math.max(0, (r.y0 - pad) / h), w: 0, h: 0 }
      box.w = Math.min(1, (r.x1 + 1 + pad) / w) - box.x
      box.h = Math.min(1, (r.y1 + 1 + pad) / h) - box.y
      const holdsTap = p.x >= box.x - 0.02 && p.x <= box.x + box.w + 0.02 && p.y >= box.y - 0.02 && p.y <= box.y + box.h + 0.02
      if (box.w >= MIN_W && box.h >= MIN_H && holdsTap && filled.count > bestCount) {
        best = box
        bestCount = filled.count
        covered = filled.seen
      }
      break
    }
  }
  return best
}
