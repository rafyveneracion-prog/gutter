/**
 * Phone-only Gutter: learns from the pages you fix by hand.
 *
 * The AI itself can't be retrained on a phone, but two things around it can
 * be tuned to you, and both apply to the whole library at once:
 *
 * 1. Which guesses to show. The AI rates every possible bubble (how sure it
 *    is, 0-100%) and Gutter shows the ones above a cut-off (35% to start).
 *    Each fixed page says which guesses were right: kept or added = right,
 *    deleted or left out = wrong. The cut-off for each kind (speech bubbles,
 *    other text) moves to where it makes the fewest mistakes on your fixes.
 * 2. Reading order. The order rules have a few knobs (see OrderTuning). They
 *    are set to whatever reproduces the orders you set by hand most often.
 *
 * Everything stays on the device. "Start over" (Settings) forgets it all.
 */
import { useSyncExternalStore } from 'react'
import type { Box, Direction, Settings } from '../api'
import { DEFAULT_TUNING, iou, orderBubbles, setOrderTuning, toBoxes, type OrderTuning } from '../reader/geometry'
import { get, getAll, put, tx, result, type BubbleRecord, type Cand, type ComicRecord, type Lesson } from './db'
import { BASE_CONFIDENCE, FLOOR, shown as shownWith, type Thresholds } from './guesses'
import { panelOrder } from './panels'

/** A kept box this close to a guess means the guess was right. */
const MATCH_IOU = 0.5
/** Hand-ordered pages needed before the order rules change. */
const MIN_ORDER_PAGES = 3
/** Examples of a kind needed before its cut-off moves. */
const MIN_EXAMPLES = 3

export interface Learned {
  th: Thresholds // cut-off for speech bubbles, other text
  tuning: OrderTuning
  fixedPages: number // fixed pages learned from
  orderPages: number // of which with 2+ bubbles (used for order)
  orderBefore: number // of those, how many the standard rules got right
  orderAfter: number // ... and the tuned rules
  since: string | null // "Start over" time: older fixes are ignored
}

const DEFAULT: Learned = {
  th: [BASE_CONFIDENCE, BASE_CONFIDENCE],
  tuning: DEFAULT_TUNING,
  fixedPages: 0,
  orderPages: 0,
  orderBefore: 0,
  orderAfter: 0,
  since: null,
}

let learned: Learned = DEFAULT
const listeners = new Set<() => void>()

function apply(l: Learned) {
  learned = l
  setOrderTuning(l.tuning)
  listeners.forEach((f) => f())
}

export const currentLearned = () => learned

export function useLearned(): Learned {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => learned,
  )
}

/** Read what was learned (start-up; also used by the bubble worker). */
export async function loadLearned(): Promise<Learned> {
  const saved = await get<Learned>('kv', 'learned').catch(() => undefined)
  const l = saved ? { ...DEFAULT, ...saved } : DEFAULT
  apply(l)
  return l
}

/** The guesses worth showing, with the cut-offs learned so far. */
export const shown = (cand: Cand[]): Box[] => shownWith(cand, learned.th)

/** Which guesses on a fixed page were right. */
export function makeLesson(cand: Cand[], kept: Box[]): Lesson {
  const used = new Set<number>()
  const pos: [number, number][] = []
  const neg: [number, number][] = []
  for (const c of [...cand].sort((a, b) => b.c - a.c)) {
    let best = -1
    let bestIou = MATCH_IOU
    kept.forEach((b, i) => {
      if (used.has(i)) return
      const v = iou(c, b)
      if (v >= bestIou) {
        best = i
        bestIou = v
      }
    })
    if (best >= 0) {
      used.add(best)
      pos.push([c.c, c.k])
    } else neg.push([c.c, c.k])
  }
  return { pos, neg }
}

/** The cut-off that makes the fewest mistakes on these examples (ties: nearest the AI's own). */
function fitThreshold(ex: [number, boolean][]): number {
  if (ex.length < MIN_EXAMPLES || !ex.some(([, right]) => right)) return BASE_CONFIDENCE
  let best = BASE_CONFIDENCE
  let bestCost = Infinity
  for (let i = Math.round(FLOOR * 100); i <= 90; i++) {
    const t = i / 100
    let wrong = 0
    for (const [c, right] of ex) if (right ? c < t : c >= t) wrong++
    // a small pull towards the AI's own cut-off, so a single odd page moves it little
    const cost = wrong + 2 * Math.abs(t - BASE_CONFIDENCE)
    if (cost < bestCost - 1e-9) {
      best = t
      bestCost = cost
    }
  }
  return best
}

const TUNINGS: OrderTuning[] = []
for (const panels of [true, false])
  for (const rowOverlap of [0.5, 0.3, 0.7])
    for (const clusterGap of [0.012, 0, 0.006, 0.025]) TUNINGS.push({ rowOverlap, clusterGap, panels })

const sameOrder = (a: Box[], b: Box[]) => a.length === b.length && a.every((x, i) => x === b[i])

let running: Promise<Learned> | null = null
let again = false

/** Learn again from every fixed page. Cheap: no AI involved. */
export function relearn(): Promise<Learned> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      let l: Learned
      do {
        again = false
        l = await fit()
      } while (again)
      await put('kv', l, 'learned')
      apply(l)
      return l
    } finally {
      running = null
    }
  })()
  return running
}

async function fit(): Promise<Learned> {
  const since = learned.since
  const settings = (await get<Partial<Settings>>('kv', 'settings')) ?? {}
  const comics = new Map((await getAll<ComicRecord>('comics')).map((c) => [c.id, c]))
  const pages = await tx('bubbles', 'readonly', async (t) => {
    const s = t.objectStore('bubbles')
    const [keys, values] = await Promise.all([result(s.getAllKeys()), result(s.getAll())])
    return keys.map((k, i) => ({ id: (k as number[])[0], rec: values[i] as BubbleRecord }))
  })

  const ex: [[number, boolean][], [number, boolean][]] = [[], []]
  const ordered: { boxes: Box[]; panels: Box[] | undefined; dir: Direction }[] = []
  let fixedPages = 0
  for (const { id, rec } of pages) {
    if (!rec.user) continue
    if (since && (!rec.saved_at || rec.saved_at <= since)) continue
    const comic = comics.get(id)
    if (!comic) continue
    fixedPages++
    for (const [c, k] of rec.lesson?.pos ?? []) ex[k]?.push([c, true])
    for (const [c, k] of rec.lesson?.neg ?? []) ex[k]?.push([c, false])
    if (rec.user.length >= 2) {
      const dir: Direction = comic.direction || settings.default_direction || 'ltr'
      ordered.push({ boxes: rec.user, panels: toBoxes(panelOrder(rec.tree ?? null, dir)), dir })
    }
  }

  const score = (t: OrderTuning) => ordered.filter((p) => sameOrder(orderBubbles(p.boxes, p.panels, p.dir, t), p.boxes)).length
  const before = score(DEFAULT_TUNING)
  let tuning = DEFAULT_TUNING
  let after = before
  if (ordered.length >= MIN_ORDER_PAGES)
    for (const t of TUNINGS) {
      const s = score(t)
      if (s > after) {
        tuning = t
        after = s
      }
    }
  return {
    th: [fitThreshold(ex[0]), fitThreshold(ex[1])],
    tuning,
    fixedPages,
    orderPages: ordered.length,
    orderBefore: before,
    orderAfter: after,
    since,
  }
}

/** Forget everything learned; fixed pages themselves stay as they are. */
export async function forget(): Promise<Learned> {
  const l = { ...DEFAULT, since: new Date().toISOString() }
  await put('kv', l, 'learned')
  apply(l)
  return l
}
