/** The AI's guesses and the cut-off for showing them (shared by the app and the bubble worker). */
import type { Box } from '../api'
import type { Cand } from './db'

/** The AI's own cut-off, as on the PC. */
export const BASE_CONFIDENCE = 0.35
/** Guesses below this are never kept. */
export const FLOOR = 0.1

export type Thresholds = [number, number] // speech bubbles, other text

export const asBox = (c: Box): Box => ({ x: c.x, y: c.y, w: c.w, h: c.h })

/** The guesses worth showing with these cut-offs. */
export function shown(cand: Cand[], th: Thresholds): Box[] {
  return cand.filter((c) => c.c >= (th[c.k] ?? BASE_CONFIDENCE)).map(asBox)
}
