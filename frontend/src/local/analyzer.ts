/**
 * Phone-only Gutter: runs the bubble worker and tells the app what it's doing.
 * The worker itself reads and writes the on-device database.
 */
import { useSyncExternalStore } from 'react'
import type { FromWorker, ToWorker } from './bubbleWorker'

const BASE = import.meta.env.BASE_URL // './' in the phone build
export const MODEL_FILE = 'models/bubbles-640-int8-v1.onnx'

export interface AnalyzerState {
  model: 'idle' | 'loading' | 'ready' | 'error'
  modelLoaded: number
  modelTotal: number
  error: string
  busyComic: number | null
  queued: number
}

let state: AnalyzerState = { model: 'idle', modelLoaded: 0, modelTotal: 0, error: '', busyComic: null, queued: 0 }
const listeners = new Set<() => void>()
const changeListeners = new Set<(comicId: number) => void>()
let worker: Worker | null = null

function set(patch: Partial<AnalyzerState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

const abs = (path: string) => new URL(BASE + path, location.href).href

function ensureWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./bubbleWorker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    if (m.type === 'model')
      set({ model: m.state, error: m.error ?? '', modelLoaded: m.loaded ?? state.modelLoaded, modelTotal: m.total ?? state.modelTotal })
    else if (m.type === 'busy') set({ busyComic: m.id, queued: Math.max(0, state.queued - 1) })
    else if (m.type === 'idle') set({ busyComic: null, queued: 0 })
    else if (m.type === 'progress') changeListeners.forEach((l) => l(m.id))
  }
  worker.onerror = (e) => set({ model: 'error', error: `Bubble AI stopped: ${e.message || 'unknown error'}` })
  const init: ToWorker = { type: 'init', modelUrl: abs(MODEL_FILE), wasmBase: abs('ort/') }
  worker.postMessage(init)
  return worker
}

function send(m: ToWorker) {
  set({ queued: state.queued + 1 })
  ensureWorker().postMessage(m)
}

export const analyzer = {
  comic: (id: number) => send({ type: 'comic', id }),
  page: (id: number, page: number) => send({ type: 'page', id, page }),
  /** Called after every analyzed page (and status change) of a comic. */
  onChange(l: (comicId: number) => void) {
    changeListeners.add(l)
    return () => {
      changeListeners.delete(l)
    }
  },
  get state() {
    return state
  },
}

export function useAnalyzer(): AnalyzerState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}
