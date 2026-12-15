/**
 * Offline-safe writes for reading progress and bookmarks.
 *
 * Every change is kept on the device first (localStorage) and sent to the PC
 * when it can be reached; changes made away from home wait in an outbox and
 * are sent once the phone is back on the home Wi-Fi. The server's endpoints
 * for these are idempotent, so replaying them is safe.
 */
import { api, type Comic, type Progress } from './api'

type Op =
  | { kind: 'progress'; id: number; page: number; step: number; at: number }
  | { kind: 'bookmark'; id: number; page: number; on: boolean; at: number }

const OUTBOX = 'outbox'
const PROGRESS = (id: number) => `progress:${id}`
const MARKS = (id: number) => `bookmarks:${id}`

const read = <T>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full: the server copy still works */
  }
}

const sameTarget = (a: Op, b: Op) =>
  a.kind === b.kind && a.id === b.id && (a.kind === 'progress' || a.page === (b as typeof a).page)

function queue(op: Op) {
  // only the latest change per target matters
  write(OUTBOX, [...read<Op[]>(OUTBOX, []).filter((o) => !sameTarget(o, op)), op])
  flush()
}

const send = (op: Op) =>
  op.kind === 'progress'
    ? api.saveProgress(op.id, op.page, op.step)
    : op.on
      ? api.addBookmark(op.id, op.page)
      : api.removeBookmark(op.id, op.page)

let flushing: Promise<void> | null = null

/** Send what's waiting; stops at the first failure and tries again later. */
export function flush(): Promise<void> {
  if (flushing) return flushing
  flushing = (async () => {
    for (const op of read<Op[]>(OUTBOX, [])) {
      try {
        await send(op)
      } catch (e) {
        if (isOffline(e)) break
        // the server refused it (e.g. the comic was deleted): drop it
      }
      write(OUTBOX, read<Op[]>(OUTBOX, []).filter((o) => !(sameTarget(o, op) && o.at === op.at)))
    }
  })().finally(() => (flushing = null))
  return flushing
}

/** fetch() throws a TypeError when the server can't be reached at all. */
export const isOffline = (e: unknown) => e instanceof TypeError || !navigator.onLine

export const pendingChanges = () => read<Op[]>(OUTBOX, []).length

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flush())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && flush())
  window.setInterval(() => pendingChanges() && flush(), 30_000)
  flush()
}

// ---------- progress ----------

export function saveProgress(id: number, page: number, step: number) {
  const at = Date.now()
  write(PROGRESS(id), { page, step, at })
  queue({ kind: 'progress', id, page, step, at })
}

/** The newer of the server's progress and the one saved on this device. */
export function latestProgress(c: Comic): Pick<Progress, 'page' | 'step' | 'finished'> | null {
  const local = read<{ page: number; step: number; at: number } | null>(PROGRESS(c.id), null)
  const server = c.progress
  if (local && (!server || local.at > Date.parse(server.updated_at))) {
    return { page: local.page, step: local.step, finished: local.page >= c.page_count - 1 }
  }
  return server
}

/** Forget this device's copy (e.g. after "Mark unread"). */
export function forgetProgress(id: number) {
  localStorage.removeItem(PROGRESS(id))
  write(OUTBOX, read<Op[]>(OUTBOX, []).filter((o) => !(o.kind === 'progress' && o.id === id)))
}

// ---------- bookmarks ----------

/** Bookmarked pages: the server's list (or this device's copy when offline), plus changes not sent yet. */
export async function loadBookmarks(id: number): Promise<number[]> {
  let pages = read<number[]>(MARKS(id), [])
  try {
    pages = (await api.bookmarks(id)).map((b) => b.page)
  } catch {
    /* offline: use this device's copy */
  }
  for (const op of read<Op[]>(OUTBOX, [])) {
    if (op.kind !== 'bookmark' || op.id !== id) continue
    pages = op.on ? [...new Set([...pages, op.page])] : pages.filter((p) => p !== op.page)
  }
  pages.sort((a, b) => a - b)
  write(MARKS(id), pages)
  return pages
}

export function setBookmark(id: number, page: number, on: boolean, current: number[]): number[] {
  const pages = (on ? [...new Set([...current, page])] : current.filter((p) => p !== page)).sort((a, b) => a - b)
  write(MARKS(id), pages)
  queue({ kind: 'bookmark', id, page, on, at: Date.now() })
  return pages
}
