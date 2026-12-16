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
  keepAwake()
}

// ---- keep the screen on while bubbles are being found ----
// A phone stops a web app as soon as it's in the background or the screen
// locks (iPhones allow no background work for web apps at all). Analysis
// then just pauses and carries on where it left off when Gutter is open again.
// So that it isn't cut short by the screen locking itself, Gutter can keep the
// screen on while it works (only while it's open and in front).

const AWAKE_KEY = 'gutter.keepAwake'
let lock: WakeLockSentinel | null = null
let asking = false

export const keepAwakeSupported = () => 'wakeLock' in navigator
export const keepAwakeOn = () => localStorage.getItem(AWAKE_KEY) !== '0'
export function setKeepAwake(on: boolean) {
  localStorage.setItem(AWAKE_KEY, on ? '1' : '0')
  keepAwake()
}

function keepAwake() {
  const want = keepAwakeOn() && state.busyComic !== null && document.visibilityState === 'visible'
  if (want && !lock && !asking && keepAwakeSupported()) {
    asking = true
    navigator.wakeLock
      .request('screen')
      .then((l) => {
        lock = l
        l.addEventListener('release', () => {
          if (lock === l) lock = null
        })
        keepAwake() // finished meanwhile?
      })
      .catch(() => {})
      .finally(() => {
        asking = false
      })
  } else if (!want && lock) {
    const l = lock
    lock = null
    l.release().catch(() => {})
  }
}

document.addEventListener('visibilitychange', keepAwake)

// ---- speed: how hard the phone works ----
// The bubble AI is heavy maths; flat out on every core a phone gets hot.
// Gentler speeds use fewer cores and rest after each page (a multiple of the
// time the page took), so the phone can shed heat.

export type Speed = 'cool' | 'balanced' | 'fast'
const SPEED_KEY = 'gutter.speed'
const SPEEDS: Record<Speed, { threads: number; rest: number }> = {
  cool: { threads: 1, rest: 2 },
  balanced: { threads: 2, rest: 1 },
  fast: { threads: 4, rest: 0 },
}
export const getSpeed = (): Speed => {
  const v = localStorage.getItem(SPEED_KEY)
  return v === 'cool' || v === 'fast' ? v : 'balanced'
}
let workerThreads = 0

export function setSpeed(s: Speed) {
  localStorage.setItem(SPEED_KEY, s)
  if (!worker) return
  worker.postMessage({ type: 'rest', rest: SPEEDS[s].rest } satisfies ToWorker)
  // the number of cores is fixed once the AI has started: restart it when idle
  if (state.busyComic === null) restartIfNeeded()
}

function restartIfNeeded() {
  if (worker && workerThreads !== SPEEDS[getSpeed()].threads) {
    worker.terminate()
    worker = null
    if (state.model !== 'error') set({ model: 'idle' })
  }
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
    else if (m.type === 'idle') {
      set({ busyComic: null, queued: 0 })
      restartIfNeeded()
    }
    else if (m.type === 'progress') changeListeners.forEach((l) => l(m.id))
  }
  worker.onerror = (e) => set({ model: 'error', error: `Bubble AI stopped: ${e.message || 'unknown error'}` })
  const speed = SPEEDS[getSpeed()]
  workerThreads = speed.threads
  const init: ToWorker = { type: 'init', modelUrl: abs(MODEL_FILE), wasmBase: abs('ort/'), ...speed }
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
