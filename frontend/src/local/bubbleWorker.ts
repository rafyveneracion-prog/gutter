/// <reference lib="webworker" />
/**
 * Phone-only Gutter: finds speech bubbles and panels on the device, in the
 * background, one page at a time. Same steps as backend/app/jobs.py.
 *
 * The bubble model is the PC's YOLOv8 detector converted to ONNX (640 px,
 * 8-bit weights; see scripts/export_model.py), run with ONNX Runtime Web.
 * Results go straight into the on-device database; the app is told after
 * every page so badges and the reader update.
 */
import * as ort from 'onnxruntime-web/wasm'
import type { Box } from '../api'
import { get, result, tx, updateComic, type BubbleRecord, type Cand, type ComicRecord } from './db'
import { BASE_CONFIDENCE, FLOOR, shown, type Thresholds } from './guesses'
import { buildTree, findPanels, WORK_WIDTH } from './panels'

declare const self: DedicatedWorkerGlobalScope

const SIZE = 640
// Guesses are kept down to FLOOR (the app shows those above the cut-off it has
// learned, normally 35% like the PC). Filtering after this NMS gives the same
// boxes as running it at the higher cut-off.
const IOU = 0.7
const MAX_DET = 300

export type ToWorker =
  | { type: 'init'; modelUrl: string; wasmBase: string; threads: number; rest: number }
  | { type: 'rest'; rest: number }
  | { type: 'comic'; id: number }
  | { type: 'page'; id: number; page: number }

export type FromWorker =
  | { type: 'model'; state: 'loading' | 'ready' | 'error'; error?: string; loaded?: number; total?: number }
  | { type: 'progress'; id: number; page: number }
  | { type: 'idle' }
  | { type: 'busy'; id: number }

const post = (m: FromWorker) => self.postMessage(m)

let modelUrl = ''
let session: ort.InferenceSession | null = null
let loading: Promise<boolean> | null = null
let modelError = ''
/**
 * Pause after each page of a comic, as a multiple of the time the page took,
 * so the phone gets to cool down (see the speed setting in analyzer.ts).
 */
let rest = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function fetchModel(): Promise<ArrayBuffer> {
  const res = await fetch(modelUrl)
  if (!res.ok) throw new Error(`could not download the bubble AI (${res.status})`)
  // (Content-Length may be the compressed size: only a rough guide for progress)
  const total = Number(res.headers.get('Content-Length')) || 0
  if (!res.body) return res.arrayBuffer()
  const chunks: Uint8Array[] = []
  const reader = res.body.getReader()
  let loaded = 0
  let lastPost = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    if (loaded - lastPost > 512 * 1024) {
      lastPost = loaded
      post({ type: 'model', state: 'loading', loaded, total: Math.max(total, loaded) })
    }
  }
  return new Blob(chunks as BlobPart[]).arrayBuffer()
}

function loadModel(): Promise<boolean> {
  if (session) return Promise.resolve(true)
  loading ??= (async () => {
    post({ type: 'model', state: 'loading' })
    try {
      const bytes = await fetchModel()
      session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
      modelError = ''
      post({ type: 'model', state: 'ready' })
      return true
    } catch (e) {
      modelError = `Bubble AI could not start: ${(e as Error).message || e}`
      post({ type: 'model', state: 'error', error: modelError })
      return false
    } finally {
      loading = null
    }
  })()
  return loading
}

// ---------------------------------------------------------------- one page

async function pageBitmap(id: number, page: number): Promise<{ bmp: ImageBitmap; isJpeg: boolean }> {
  const rec = await get<{ blob: Blob }>('pages', [id, page])
  if (!rec) throw new Error('page missing')
  return { bmp: await createImageBitmap(rec.blob), isJpeg: rec.blob.type === 'image/jpeg' }
}

function iou(a: number[], b: number[]): number {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const inter = ix * iy
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9)
}

async function detectBubbles(bmp: ImageBitmap): Promise<Cand[]> {
  // letterbox to SIZE x SIZE on grey, like Ultralytics
  const k = Math.min(SIZE / bmp.width, SIZE / bmp.height)
  const nw = Math.round(bmp.width * k)
  const nh = Math.round(bmp.height * k)
  const left = Math.round((SIZE - nw) / 2 - 0.1)
  const top = Math.round((SIZE - nh) / 2 - 0.1)
  const canvas = new OffscreenCanvas(SIZE, SIZE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = 'rgb(114,114,114)'
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, left, top, nw, nh)
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data
  const plane = SIZE * SIZE
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    input[i] = px[i * 4] / 255
    input[plane + i] = px[i * 4 + 1] / 255
    input[2 * plane + i] = px[i * 4 + 2] / 255
  }
  const s = session!
  const feeds = { [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) }
  const output = (await s.run(feeds))[s.outputNames[0]]
  const [, channels, n] = output.dims as number[]
  const d = output.data as Float32Array
  const classes = channels - 4
  type Raw = { b: number[]; score: number; cls: number }
  const cands: Raw[] = []
  for (let j = 0; j < n; j++) {
    let score = 0
    let cls = 0
    for (let c = 0; c < classes; c++) {
      const v = d[(4 + c) * n + j]
      if (v > score) {
        score = v
        cls = c
      }
    }
    if (score < FLOOR) continue
    const cx = d[j]
    const cy = d[n + j]
    const w = d[2 * n + j]
    const h = d[3 * n + j]
    cands.push({ b: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], score, cls })
  }
  output.dispose?.()
  // non-maximum suppression, per class (Ultralytics' default)
  cands.sort((a, b) => b.score - a.score)
  const kept: Raw[] = []
  for (const c of cands) {
    if (kept.length >= MAX_DET) break
    if (!kept.some((k2) => k2.cls === c.cls && iou(k2.b, c.b) > IOU)) kept.push(c)
  }
  const out: Cand[] = []
  for (const { b, score, cls } of kept) {
    const x1 = Math.max(0, (b[0] - left) / k / bmp.width)
    const y1 = Math.max(0, (b[1] - top) / k / bmp.height)
    const x2 = Math.min(1, (b[2] - left) / k / bmp.width)
    const y2 = Math.min(1, (b[3] - top) / k / bmp.height)
    if (x2 - x1 < 0.005 || y2 - y1 < 0.005) continue
    out.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, c: Math.round(score * 1000) / 1000, k: cls })
  }
  return out
}

/** The cut-offs learned from your fixes (src/local/learn.ts). */
async function thresholds(): Promise<Thresholds> {
  const l = await get<{ th?: Thresholds }>('kv', 'learned').catch(() => undefined)
  return l?.th ?? [BASE_CONFIDENCE, BASE_CONFIDENCE]
}

/**
 * The page in grey, WORK_WIDTH wide, made the way the PC makes it (Pillow:
 * JPEG "draft" reduction, then a bilinear resize). Panel borders are thin, and
 * a browser's own image scaling can open or close gaps in them, which changes
 * the panels found; this keeps phone and PC in agreement.
 */
function workingGray(bmp: ImageBitmap, isJpeg: boolean): { gray: Uint8Array; w: number; h: number } {
  const W = bmp.width
  const H = bmp.height
  const canvas = new OffscreenCanvas(W, H)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  const px = ctx.getImageData(0, 0, W, H).data
  // like Pillow's draft("L", (2*WORK_WIDTH, 4*WORK_WIDTH)): shrink JPEGs by 1/2, 1/4 or 1/8 while still that big
  const fit = Math.min(Math.floor(W / (WORK_WIDTH * 2)), Math.floor(H / (WORK_WIDTH * 4)))
  const scale = !isJpeg ? 1 : fit >= 8 ? 8 : fit >= 4 ? 4 : fit >= 2 ? 2 : 1
  const w0 = Math.ceil(W / scale)
  const h0 = Math.ceil(H / scale)
  let g: Uint8Array = new Uint8Array(w0 * h0)
  for (let y = 0; y < h0; y++)
    for (let x = 0; x < w0; x++) {
      let sum = 0
      let n = 0
      for (let yy = y * scale; yy < Math.min(H, (y + 1) * scale); yy++)
        for (let xx = x * scale; xx < Math.min(W, (x + 1) * scale); xx++) {
          const i = (yy * W + xx) * 4
          sum += (px[i] * 19595 + px[i + 1] * 38470 + px[i + 2] * 7471 + 0x8000) >> 16 // Pillow's RGB -> L
          n++
        }
      g[y * w0 + x] = Math.round(sum / n)
    }
  if (w0 <= WORK_WIDTH) return { gray: g, w: w0, h: h0 }
  const w = WORK_WIDTH
  const h = Math.max(1, Math.round((h0 * WORK_WIDTH) / w0))
  g = resizeAxis(g, w0, h0, w, true)
  g = resizeAxis(g, w, h0, h, false)
  return { gray: g, w, h }
}

/** One pass of Pillow's BILINEAR resize (triangle filter widened when shrinking). */
function resizeAxis(src: Uint8Array, w: number, h: number, out: number, horizontal: boolean): Uint8Array {
  const inSize = horizontal ? w : h
  const scale = inSize / out
  const ss = Math.max(scale, 1)
  const support = ss // bilinear support is 1.0
  const dst = new Uint8Array(horizontal ? out * h : w * out)
  const coeffs: { min: number; k: Float64Array }[] = []
  for (let i = 0; i < out; i++) {
    const center = (i + 0.5) * scale
    const min = Math.max(Math.trunc(center - support + 0.5), 0)
    const max = Math.min(Math.trunc(center + support + 0.5), inSize)
    const k = new Float64Array(max - min)
    let total = 0
    for (let x = 0; x < k.length; x++) {
      const t = Math.abs((x + min - center + 0.5) / ss)
      k[x] = t < 1 ? 1 - t : 0
      total += k[x]
    }
    if (total) for (let x = 0; x < k.length; x++) k[x] /= total
    coeffs.push({ min, k })
  }
  if (horizontal) {
    for (let y = 0; y < h; y++)
      for (let i = 0; i < out; i++) {
        const { min, k } = coeffs[i]
        let v = 0
        for (let x = 0; x < k.length; x++) v += src[y * w + min + x] * k[x]
        dst[y * out + i] = Math.min(255, Math.max(0, Math.round(v)))
      }
  } else {
    for (let i = 0; i < out; i++) {
      const { min, k } = coeffs[i]
      for (let x = 0; x < w; x++) {
        let v = 0
        for (let y = 0; y < k.length; y++) v += src[(min + y) * w + x] * k[y]
        dst[i * w + x] = Math.min(255, Math.max(0, Math.round(v)))
      }
    }
  }
  return dst
}

function panelTree(bmp: ImageBitmap, isJpeg: boolean, boxes: Box[]) {
  try {
    const { gray, w, h } = workingGray(bmp, isJpeg)
    return buildTree(findPanels(gray, w, h, boxes))
  } catch {
    return null // never let layout analysis break detection
  }
}

/** Save AI results without touching a hand-fixed version saved meanwhile. */
function saveBubbles(id: number, page: number, patch: Partial<BubbleRecord>) {
  return tx('bubbles', 'readwrite', async (t) => {
    const s = t.objectStore('bubbles')
    const rec = ((await result(s.get([id, page]))) as BubbleRecord | undefined) ?? { ai: null, user: null, tree: null }
    await result(s.put({ ...rec, ...patch }, [id, page]))
  })
}

async function analyzePage(id: number, page: number, withAi: boolean): Promise<void> {
  const rec = await get<BubbleRecord>('bubbles', [id, page])
  const { bmp, isJpeg } = await pageBitmap(id, page)
  try {
    if (withAi && !rec?.user) {
      const cand = await detectBubbles(bmp)
      const ai = shown(cand, await thresholds())
      await saveBubbles(id, page, { ai, cand, tree: panelTree(bmp, isJpeg, ai) })
    } else if (!rec?.tree) {
      await saveBubbles(id, page, { tree: panelTree(bmp, isJpeg, rec?.user ?? rec?.ai ?? []) })
    }
  } finally {
    bmp.close()
  }
}

// ---------------------------------------------------------------- jobs

/** Panels only (no AI): still useful for bubbles marked by hand. */
async function panelsOnly(id: number) {
  const c = await get<ComicRecord>('comics', id)
  if (!c) return
  for (let page = 0; page < c.page_count; page++) {
    if (!(await get<ComicRecord>('comics', id))) return
    await analyzePage(id, page, false).catch(() => {})
  }
}

async function processComic(id: number) {
  const c = await get<ComicRecord>('comics', id)
  if (!c || c.bubble_status === 'done' || c.bubble_status === 'off') return
  if (!(await loadModel())) {
    await updateComic(id, (x) => {
      x.bubble_status = 'unavailable'
      x.bubble_error = modelError
    })
    post({ type: 'progress', id, page: -1 })
    return panelsOnly(id)
  }
  const started = await updateComic(id, (x) => {
    x.bubble_status = 'processing'
    x.bubble_error = ''
  })
  if (!started) return
  post({ type: 'progress', id, page: -1 })
  for (let page = started.bubble_done_pages; page < started.page_count; page++) {
    const now = await get<ComicRecord>('comics', id)
    if (!now || now.bubble_status !== 'processing') return // deleted, or analysis restarted
    const t0 = performance.now()
    try {
      await analyzePage(id, page, true)
    } catch (e) {
      console.warn(`Bubble detection failed on comic ${id} page ${page}:`, e)
    }
    const took = performance.now() - t0
    await updateComic(id, (x) => {
      if (x.bubble_status === 'processing') x.bubble_done_pages = page + 1
    })
    post({ type: 'progress', id, page })
    if (rest > 0 && page + 1 < started.page_count) await sleep(Math.min(took * rest, 20_000))
  }
  await updateComic(id, (x) => {
    if (x.bubble_status === 'processing') x.bubble_status = 'done'
  })
  post({ type: 'progress', id, page: -1 })
}

const queue: ToWorker[] = []
let running = false

async function run() {
  if (running) return
  running = true
  while (queue.length) {
    const job = queue.shift()!
    if (job.type === 'init' || job.type === 'rest') continue
    post({ type: 'busy', id: job.id })
    try {
      if (job.type === 'comic') await processComic(job.id)
      else if (await loadModel()) {
        await analyzePage(job.id, job.page, true)
        post({ type: 'progress', id: job.id, page: job.page })
      }
    } catch (e) {
      console.warn('Bubble job failed', job, e)
    }
  }
  running = false
  post({ type: 'idle' })
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.type === 'init') {
    modelUrl = m.modelUrl
    ort.env.wasm.wasmPaths = m.wasmBase
    // several threads need a "cross-origin isolated" page; otherwise one
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(m.threads, navigator.hardwareConcurrency || 1)) : 1
    rest = m.rest
    return
  }
  if (m.type === 'rest') {
    rest = m.rest
    return
  }
  if (queue.some((q) => q.type === m.type && q.id === m.id && (m.type !== 'page' || (q as typeof m).page === m.page))) return
  queue.push(m)
  run()
}
