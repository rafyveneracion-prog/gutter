/**
 * Cuts a speech bubble out of the page along its own outline, so it can
 * "pop out" of the page like in Play Books instead of showing as a rectangle.
 *
 * 1. The bubble's inside is the big blob of (roughly) one colour around the
 *    middle of its box.
 * 2. Neighbouring bubbles are fenced off: a pixel that belongs more to another
 *    bubble's box than to this one is never part of this bubble, so bubbles
 *    joined by a connector (or overlapping) come out as separate bubbles.
 * 3. Everything reachable from the edge without crossing the blob is
 *    background; the rest (blob + the letters inside it) is the bubble.
 * 4. The shape is grown over the dark ink of its outline only (not over the
 *    art around it), then softened by a pixel.
 * The result is a mask image (white where the bubble is) as a data URL.
 * Returns null when the shape is unclear (captions, borderless text, a bubble
 * merging into a white background...); the caller then shows a rounded box.
 */
export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

// Analysis size. Small on purpose: this runs on the phone while reading, and
// the result is only a shape mask (the bubble itself is drawn from the page).
const MAX_SIDE = 320

const cache = new Map<string, string | null>()
const pending = new Map<string, Promise<string | null>>()
const images = new Map<string, Promise<HTMLImageElement>>()

const r4 = (b: Crop) => `${b.x.toFixed(4)},${b.y.toFixed(4)},${b.w.toFixed(4)},${b.h.toFixed(4)}`
const overlaps = (a: Crop, b: Crop) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Only the neighbours that reach into this bubble's crop matter. */
const neighbours = (crop: Crop, own: Crop[], all: Crop[]) => all.filter((o) => !own.includes(o) && overlaps(o, crop))

const keyOf = (url: string, crop: Crop, own: Crop[], others: Crop[]) =>
  `${url}|${r4(crop)}|${own.map(r4).join(';')}|${others.map(r4).join(';')}`

/** `own`: the bubbles popped out together (a group of joined bubbles). */
export function cachedCutout(url: string, crop: Crop, own: Crop[], all: Crop[]): string | null | undefined {
  return cache.get(keyOf(url, crop, own, neighbours(crop, own, all)))
}

function loadImage(url: string): Promise<HTMLImageElement> {
  let p = images.get(url)
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = reject
      img.src = url
    })
    images.set(url, p)
    if (images.size > 6) images.delete(images.keys().next().value as string)
  }
  return p
}

export function makeCutout(url: string, crop: Crop, own: Crop[], all: Crop[]): Promise<string | null> {
  const others = neighbours(crop, own, all)
  const key = keyOf(url, crop, own, others)
  if (cache.has(key)) return Promise.resolve(cache.get(key)!)
  let p = pending.get(key)
  if (!p) {
    p = loadImage(url)
      .then((img) => cut(img, crop, own, others))
      .catch(() => null)
      .then((r) => {
        cache.set(key, r)
        pending.delete(key)
        return r
      })
    pending.set(key, p)
  }
  return p
}

function cut(img: HTMLImageElement, c: Crop, own: Crop[], others: Crop[]): string | null {
  const sx = c.x * img.naturalWidth
  const sy = c.y * img.naturalHeight
  const sw = c.w * img.naturalWidth
  const sh = c.h * img.naturalHeight
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh))
  const W = Math.max(8, Math.round(sw * k))
  const H = Math.max(8, Math.round(sh * k))

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H)
  const d = ctx.getImageData(0, 0, W, H).data
  const N = W * H

  // --- boxes in crop pixels: centre + half size
  const toPx = (b: Crop) => ({
    cx: ((b.x + b.w / 2 - c.x) / c.w) * W,
    cy: ((b.y + b.h / 2 - c.y) / c.h) * H,
    hw: Math.max(1, ((b.w / 2) / c.w) * W),
    hh: Math.max(1, ((b.h / 2) / c.h) * H),
  })
  const mes = own.map(toPx)
  const them = others.map(toPx)
  // "how far inside" a box a pixel is: < 1 inside, 1 on the edge
  const reach = (b: ReturnType<typeof toPx>, x: number, y: number) => Math.max(Math.abs(x - b.cx) / b.hw, Math.abs(y - b.cy) / b.hh)
  const reachMe = (x: number, y: number) => {
    let r = Infinity
    for (const m of mes) r = Math.min(r, reach(m, x, y))
    return r
  }
  // the middle of each bubble of the group, where its inside colour is sampled
  const middles = mes.map((m) => ({
    x0: Math.max(0, Math.floor(m.cx - m.hw * 0.5)),
    x1: Math.min(W, Math.ceil(m.cx + m.hw * 0.5)),
    y0: Math.max(0, Math.floor(m.cy - m.hh * 0.5)),
    y1: Math.min(H, Math.ceil(m.cy + m.hh * 0.5)),
  }))

  // 2. pixels that belong to a neighbouring bubble rather than to this group
  const fenced = new Uint8Array(N)
  if (them.length)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const mine = reachMe(x + 0.5, y + 0.5)
        for (const o of them) {
          const theirs = reach(o, x + 0.5, y + 0.5)
          // inside their box and closer to them, or the connector stub leading
          // out of our box towards them
          if ((theirs <= 1.02 && theirs < mine) || (mine > 1.04 && theirs < 1.8)) {
            fenced[y * W + x] = 1
            break
          }
        }
      }

  // 1. bubble colour: the most common colour in the middle of the bubbles
  const bins = new Map<number, number>()
  for (const r of middles)
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        if (fenced[y * W + x]) continue
        const i = (y * W + x) * 4
        const bin = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4)
        bins.set(bin, (bins.get(bin) ?? 0) + 1)
      }
  let seedBin = -1
  let seedCount = 0
  for (const [bin, n] of bins) if (n > seedCount) [seedBin, seedCount] = [bin, n]
  if (seedBin < 0) return null
  const sr = ((seedBin >> 8) << 4) + 8
  const sg = (((seedBin >> 4) & 15) << 4) + 8
  const sb = ((seedBin & 15) << 4) + 8
  const seedLum = 0.3 * sr + 0.59 * sg + 0.11 * sb
  const similar = new Uint8Array(N)
  const ink = new Uint8Array(N) // clearly darker than the bubble: its outline / letters
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    if (fenced[p]) continue
    similar[p] = Math.abs(d[i] - sr) + Math.abs(d[i + 1] - sg) + Math.abs(d[i + 2] - sb) < 80 ? 1 : 0
    // outline ink is dark and colourless; coloured art next to it is not ink
    const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])
    ink[p] = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] < seedLum - 70 && sat < 70 ? 1 : 0
  }

  // the biggest similar blob in the middle of each bubble = inside of the bubbles
  const label = new Int32Array(N)
  const stack = new Int32Array(N)
  const sizes: number[] = [0]
  const chosen = new Set<number>()
  for (const r of middles) {
    let best = -1
    let bestSize = 0
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        const s = y * W + x
        if (!similar[s]) continue
        if (!label[s]) {
          const id = sizes.length
          let top = 0
          let size = 0
          stack[top++] = s
          label[s] = id
          while (top) {
            const p = stack[--top]
            size++
            const x2 = p % W
            if (x2 > 0 && similar[p - 1] && !label[p - 1]) (label[p - 1] = id), (stack[top++] = p - 1)
            if (x2 < W - 1 && similar[p + 1] && !label[p + 1]) (label[p + 1] = id), (stack[top++] = p + 1)
            if (p >= W && similar[p - W] && !label[p - W]) (label[p - W] = id), (stack[top++] = p - W)
            if (p < N - W && similar[p + W] && !label[p + W]) (label[p + W] = id), (stack[top++] = p + W)
          }
          sizes.push(size)
        }
        if (sizes[label[s]] > bestSize) [best, bestSize] = [label[s], sizes[label[s]]]
      }
    if (best > 0) chosen.add(best)
  }
  const boxArea = mes.reduce((a, m) => a + 4 * m.hw * m.hh, 0)
  let blobSize = 0
  for (const id of chosen) blobSize += sizes[id]
  if (!chosen.size || blobSize < boxArea * 0.2) return null
  const blob = new Uint8Array(N)
  let edgeTouch = 0
  for (let p = 0; p < N; p++) {
    if (!chosen.has(label[p])) continue
    blob[p] = 1
    const x = p % W
    const y = (p / W) | 0
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edgeTouch++
  }
  if (edgeTouch > 2 * (W + H) * 0.3) return null // leaked into the page: no closed outline

  // 3. fill the letters: background = reachable from the border (or a neighbour)
  const outside = new Uint8Array(N)
  let top = 0
  const pushOut = (p: number) => {
    if (!blob[p] && !outside[p]) {
      outside[p] = 1
      stack[top++] = p
    }
  }
  for (let x = 0; x < W; x++) pushOut(x), pushOut(N - W + x)
  for (let y = 0; y < H; y++) pushOut(y * W), pushOut(y * W + W - 1)
  for (let p = 0; p < N; p++) if (fenced[p]) pushOut(p)
  while (top) {
    const p = stack[--top]
    const x = p % W
    if (x > 0) pushOut(p - 1)
    if (x < W - 1) pushOut(p + 1)
    if (p >= W) pushOut(p - W)
    if (p < N - W) pushOut(p + W)
  }
  let inside = 0
  for (let p = 0; p < N; p++) if (!outside[p]) inside++
  if (inside < boxArea * 0.3) return null

  // 4. grow over the outline ink (a few px), then 1 px more for a soft edge
  let mask = new Uint8Array(N)
  for (let p = 0; p < N; p++) mask[p] = outside[p] ? 0 : 1
  const steps = Math.max(2, Math.round(Math.min(...mes.map((m) => Math.min(m.hw, m.hh))) * 0.06))
  const growOnce = (onlyInk: boolean) => {
    const next = mask.slice()
    for (let p = 0; p < N; p++) {
      if (mask[p] || fenced[p] || (onlyInk && !ink[p])) continue
      const x = p % W
      if ((x > 0 && mask[p - 1]) || (x < W - 1 && mask[p + 1]) || (p >= W && mask[p - W]) || (p < N - W && mask[p + W])) next[p] = 1
    }
    mask = next
  }
  for (let i = 0; i < steps; i++) growOnce(true)
  growOnce(false)

  // 5. apply the mask with a soft edge
  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = W
  maskCanvas.height = H
  const mctx = maskCanvas.getContext('2d')
  if (!mctx) return null
  const m = mctx.createImageData(W, H)
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    m.data[i] = m.data[i + 1] = m.data[i + 2] = 255
    m.data[i + 3] = mask[p] ? 255 : 0
  }
  mctx.putImageData(m, 0, 0)
  // Only the (small, soft-edged) shape is returned; the reader lays it as a
  // CSS mask over the full-resolution page, so lettering stays sharp.
  ctx.clearRect(0, 0, W, H)
  ctx.filter = 'blur(0.5px)'
  ctx.drawImage(maskCanvas, 0, 0)
  return canvas.toDataURL('image/png')
}
