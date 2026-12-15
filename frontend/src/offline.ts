/**
 * Download comics to this device for reading with no connection to the PC.
 *
 * Pages go into the "comics-v1" cache that the service worker (public/sw.js)
 * reads from; the comic's details and bubbles go into its API cache so the
 * reader has everything it needs. A short record per comic is kept in
 * localStorage so the library can show what's on the device.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, type Comic } from './api'
import { STANDALONE } from './local/mode'

const COMICS = 'comics-v1'
const API = 'api-v1'
const COVERS = 'covers-v1'
const RECORDS = 'offlineComics'
const PARALLEL = 4

export interface OfflineRecord {
  pages: number
  bytes: number
  at: string
  title: string
}

export interface Job {
  done: number
  total: number
  bytes: number
  error?: string
}

/**
 * Offline reading needs a secure (https) address and a browser that can cache.
 * (The phone-only version has every comic on the device already.)
 */
export const offlineSupported = () =>
  !STANDALONE && typeof window !== 'undefined' && window.isSecureContext && 'caches' in window && 'serviceWorker' in navigator

// ---------- tiny store so every screen sees the same state ----------

let records: Record<string, OfflineRecord> = load()
const jobs = new Map<number, Job>()
const aborts = new Map<number, AbortController>()
const listeners = new Set<() => void>()
let snapshot = { records, jobs: new Map(jobs) }

function load(): Record<string, OfflineRecord> {
  try {
    return JSON.parse(localStorage.getItem(RECORDS) || '{}')
  } catch {
    return {}
  }
}
function changed() {
  localStorage.setItem(RECORDS, JSON.stringify(records))
  snapshot = { records: { ...records }, jobs: new Map(jobs) }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Downloaded comics and running downloads; re-renders when they change. */
export function useOffline() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export const isDownloaded = (id: number) => !!records[String(id)]

// ---------- downloading ----------

async function store(cache: Cache, url: string, signal: AbortSignal): Promise<number> {
  const res = await fetch(url, { signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  const blob = await res.blob()
  await cache.put(url, new Response(blob, { headers: { 'Content-Type': res.headers.get('Content-Type') || 'image/jpeg' } }))
  return blob.size
}

export async function download(comic: Comic): Promise<void> {
  if (!offlineSupported()) throw new Error('Offline reading needs the secure address — see Settings › Offline reading.')
  if (jobs.has(comic.id)) return
  const ctrl = new AbortController()
  aborts.set(comic.id, ctrl)
  const job: Job = { done: 0, total: comic.page_count, bytes: 0 }
  jobs.set(comic.id, job)
  changed()
  // ask the browser not to clear downloads when the phone runs low on space
  navigator.storage?.persist?.().catch(() => {})
  try {
    const pages = await caches.open(COMICS)
    const apiCache = await caches.open(API)
    const covers = await caches.open(COVERS)
    // what the reader needs besides the pages
    for (const url of [`/api/comics/${comic.id}`, `/api/comics/${comic.id}/bubbles`, `/api/comics/${comic.id}/bookmarks`, '/api/settings', '/api/comics'])
      await store(apiCache, url, ctrl.signal).catch(() => 0)
    await store(covers, api.coverUrl(comic), ctrl.signal).catch(() => 0)

    let next = 0
    const worker = async () => {
      while (next < comic.page_count) {
        const p = next++
        const url = api.pageUrl(comic.id, p)
        const have = await pages.match(url)
        // (await first, then add: several pages download at once)
        const size = have ? (await have.blob()).size : await store(pages, url, ctrl.signal)
        job.bytes += size
        job.done++
        changed()
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
    records[String(comic.id)] = { pages: comic.page_count, bytes: job.bytes, at: new Date().toISOString(), title: comic.title }
    jobs.delete(comic.id)
    changed()
  } catch (e) {
    jobs.delete(comic.id)
    changed()
    if (ctrl.signal.aborted) {
      await remove(comic.id) // cancelled: don't leave half a comic behind
      return
    }
    throw e
  } finally {
    aborts.delete(comic.id)
  }
}

export function cancel(id: number) {
  aborts.get(id)?.abort()
}

export async function remove(id: number): Promise<void> {
  if ('caches' in window) {
    const pages = await caches.open(COMICS)
    const prefix = `/api/comics/${id}/pages/`
    for (const req of await pages.keys()) if (new URL(req.url).pathname.startsWith(prefix)) await pages.delete(req)
  }
  delete records[String(id)]
  changed()
}

/** Forget downloads of comics that were deleted from the library. */
export function prune(comics: Comic[]) {
  const ids = new Set(comics.map((c) => String(c.id)))
  for (const id of Object.keys(records)) if (!ids.has(id)) remove(Number(id))
}

export function useStorageEstimate(deps: unknown[]) {
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null)
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setEst({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return est
}
