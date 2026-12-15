/**
 * Phone-only Gutter keeps everything in the browser's own database
 * (IndexedDB), on the device. Used by the app, the service worker (images)
 * and the bubble worker; keep the three in step with DB_NAME / DB_VERSION.
 *
 *   comics       one record per comic (details, reading progress, bubble status)
 *   pages        [comicId, page] -> image Blob
 *   covers       comicId -> small JPEG Blob
 *   bubbles      [comicId, page] -> AI boxes, hand-fixed boxes, panel layout
 *   bookmarks    [comicId, page] -> when it was added
 *   collections  user-made shelves
 *   kv           settings and other small values
 */
import type { Box, Comic } from '../api'

export const DB_NAME = 'gutter'
export const DB_VERSION = 1

export type ComicRecord = Omit<Comic, 'id'> & { id: number }

export interface PageRecord {
  blob: Blob
}

export interface BubbleRecord {
  ai: Box[] | null // null: not analyzed yet
  user: Box[] | null // hand-fixed (list order is the reading order); null: not edited
  tree: PanelTree | null
  /** Everything the AI thought might be a bubble (down to 10% sure). Pages analyzed before learning existed have none. */
  cand?: Cand[] | null
  /** What a hand fix taught: which of the AI's guesses were right. */
  lesson?: Lesson | null
  saved_at?: string | null // when the hand fix was saved
}

/** One AI guess: a box, how sure it was (0-1), and its kind (0 speech bubble, 1 other text). */
export interface Cand extends Box {
  c: number
  k: number
}

/** [how sure, kind] of the AI's guesses on a fixed page, split by whether you kept them. */
export interface Lesson {
  pos: [number, number][]
  neg: [number, number][]
}

export interface PanelTree {
  r: number[] // [x, y, w, h], normalized
  cut: 'h' | 'v' | 'g' | null
  kids: PanelTree[]
}

export interface CollectionRecord {
  id: number
  name: string
  created_at: string
  comic_ids: number[]
}

export type Store = 'comics' | 'pages' | 'covers' | 'bubbles' | 'bookmarks' | 'collections' | 'kv'

let opening: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (opening) return opening
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('comics')) db.createObjectStore('comics', { keyPath: 'id', autoIncrement: true })
      if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages')
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers')
      if (!db.objectStoreNames.contains('bubbles')) db.createObjectStore('bubbles')
      if (!db.objectStoreNames.contains('bookmarks')) db.createObjectStore('bookmarks')
      if (!db.objectStoreNames.contains('collections')) db.createObjectStore('collections', { keyPath: 'id', autoIncrement: true })
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
    }
    req.onsuccess = () => {
      const db = req.result
      // another tab / the service worker upgraded the database: reopen next time
      db.onversionchange = () => {
        db.close()
        opening = null
      }
      resolve(db)
    }
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
    req.onblocked = () => reject(new Error('Close other Gutter tabs and try again.'))
  })
  return opening
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Storage aborted (is the device full?)'))
  })

export const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

/**
 * Run fn inside one transaction; resolves with fn's value once the
 * transaction has committed. Requests made in fn must not await anything
 * but other requests of the same transaction.
 */
export async function tx<T>(stores: Store | Store[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await openDb()
  const t = db.transaction(stores, mode)
  const finished = done(t)
  let value: T
  try {
    value = await fn(t)
  } catch (e) {
    try {
      t.abort()
    } catch {
      /* already finished */
    }
    finished.catch(() => {})
    throw e
  }
  await finished
  return value
}

export const get = <T>(store: Store, key: IDBValidKey) => tx(store, 'readonly', (t) => result(t.objectStore(store).get(key) as IDBRequest<T | undefined>))

export const getAll = <T>(store: Store, range?: IDBKeyRange) => tx(store, 'readonly', (t) => result(t.objectStore(store).getAll(range) as IDBRequest<T[]>))

export const put = (store: Store, value: unknown, key?: IDBValidKey) => tx(store, 'readwrite', (t) => result(t.objectStore(store).put(value, key)))

export const del = (store: Store, key: IDBValidKey | IDBKeyRange) => tx(store, 'readwrite', (t) => result(t.objectStore(store).delete(key)))

/** All keys [comicId, *] of a store keyed by [comicId, page]. */
export const comicRange = (id: number) => IDBKeyRange.bound([id, -Infinity], [id, Infinity])

/** Read-modify-write one comic atomically; returns the new record (undefined if it's gone). */
export function updateComic(id: number, fn: (c: ComicRecord) => ComicRecord | void): Promise<ComicRecord | undefined> {
  return tx('comics', 'readwrite', async (t) => {
    const s = t.objectStore('comics')
    const c = (await result(s.get(id))) as ComicRecord | undefined
    if (!c) return undefined
    const next = fn(c) || c
    await result(s.put(next))
    return next
  })
}
