import { localApi } from './local/localApi'
import { STANDALONE } from './local/mode'

export type Direction = 'ltr' | 'rtl'

export interface Progress {
  page: number
  step: number
  finished: boolean
  updated_at: string
}

export interface Comic {
  id: number
  title: string
  series: string
  number: string
  tags: string
  filename: string
  page_count: number
  file_size: number
  direction: '' | Direction
  added_at: string
  bubble_status: 'pending' | 'processing' | 'done' | 'failed' | 'unavailable' | 'off'
  bubble_done_pages: number
  bubble_error: string
  progress: Progress | null
}

export interface Bookmark {
  page: number
  created_at: string
}

export interface Collection {
  id: number
  name: string
  created_at: string
  comic_ids: number[]
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface PageBubbles {
  edited: boolean
  boxes: Box[]
  panels?: number[][] // detected panels [x, y, w, h], in reading order
  candidates?: Box[] // phone-only: every AI guess, surest first (for tap-to-add)
}

export interface BubbleData {
  status: Comic['bubble_status']
  error: string
  done_pages: number
  page_count: number
  direction: Direction
  pages: Record<string, PageBubbles>
}

export interface Settings {
  default_direction: Direction
  theme: 'dark' | 'light' | 'system'
  bubble_mode_default: boolean
  bubble_show_full_page: boolean
  bubble_max_zoom: number
  page_flip: boolean
  auto_detect: boolean
}

export interface ServerInfo {
  urls: string[]
  https_urls: string[]
  secure: boolean
  ca_fingerprint: string
  ca_name: string
  comic_count: number
  library_bytes: number
  data_dir: string
  cbr_supported: boolean
}

export interface WatchStatus {
  enabled: boolean
  folder: string
  subfolders: boolean
  folder_exists: boolean
  last_scan: string | null
  error: string
  waiting: number
  imported: number
  recent: { name: string; status: 'imported' | 'duplicate' | 'failed'; error: string; comic_id: number | null; title: string; at: string }[]
  suggestions: string[]
}

export interface DetectorStatus {
  installed: boolean
  loaded: boolean
  error: string
  queued: number
  busy: boolean
}

export interface UploadResult {
  imported: Comic[]
  errors: { file: string; error: string }[]
}

// ---------- can the PC be reached? ----------
// False when the last request failed for lack of a connection, or was answered
// from this device's saved copy (the service worker marks those "X-Offline").
let reachable = true
const reachListeners = new Set<() => void>()
function setReachable(v: boolean) {
  if (v === reachable) return
  reachable = v
  reachListeners.forEach((l) => l())
}
export const connection = {
  get reachable() {
    return reachable
  },
  subscribe(l: () => void) {
    reachListeners.add(l)
    return () => {
      reachListeners.delete(l)
    }
  },
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    })
  } catch (e) {
    setReachable(false)
    throw e
  }
  setReachable(res.headers.get('X-Offline') !== '1')
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body.detail) msg = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* not JSON */
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

/** Comic id → image version (from when it was added); filled as comics are fetched. */
const versions = new Map<number, string>()
const version = (c: Pick<Comic, 'id' | 'added_at'>) => {
  const v = String(Date.parse(c.added_at) || 0)
  versions.set(c.id, v)
  return v
}
const remember = <T extends Comic | Comic[]>(data: T): T => {
  ;(Array.isArray(data) ? data : [data]).forEach(version)
  return data
}

const serverApi = {
  comics: () => req<Comic[]>('/api/comics').then(remember),
  comic: (id: number) => req<Comic>(`/api/comics/${id}`).then(remember),
  updateComic: (id: number, data: Partial<Pick<Comic, 'title' | 'series' | 'number' | 'tags' | 'direction'>>) =>
    req<Comic>(`/api/comics/${id}`, json('PATCH', data)),
  deleteComic: (id: number) => req<{ ok: boolean }>(`/api/comics/${id}`, { method: 'DELETE' }),
  redetect: (id: number) => req<Comic>(`/api/comics/${id}/redetect`, { method: 'POST' }),

  collections: () => req<Collection[]>('/api/collections'),
  collection: (id: number) => req<Collection>(`/api/collections/${id}`),
  createCollection: (name: string, comic_ids: number[] = []) =>
    req<Collection>('/api/collections', json('POST', { name, comic_ids })),
  updateCollection: (id: number, data: { name?: string; comic_ids?: number[] }) =>
    req<Collection>(`/api/collections/${id}`, json('PATCH', data)),
  deleteCollection: (id: number) => req<{ ok: boolean }>(`/api/collections/${id}`, { method: 'DELETE' }),
  addToCollection: (id: number, comic_ids: number[]) =>
    req<Collection>(`/api/collections/${id}/comics`, json('POST', { comic_ids })),
  removeFromCollection: (id: number, comicId: number) =>
    req<Collection>(`/api/collections/${id}/comics/${comicId}`, { method: 'DELETE' }),

  // Images are cached by the browser for good, so their links carry a version
  // unique to the comic: a new comic that reuses a deleted one's id never
  // shows the old comic's cached cover or pages.
  coverUrl: (c: Pick<Comic, 'id' | 'added_at'>) => `/api/comics/${c.id}/cover?v=${version(c)}`,
  pageUrl: (id: number, page: number) => `/api/comics/${id}/pages/${page}?v=${versions.get(id) ?? ''}`,

  bubbles: (id: number) => req<BubbleData>(`/api/comics/${id}/bubbles`),
  saveBubbles: (id: number, page: number, boxes: Box[]) =>
    req<PageBubbles>(`/api/comics/${id}/pages/${page}/bubbles`, json('PUT', { boxes })),
  resetBubbles: (id: number, page: number) =>
    req<PageBubbles>(`/api/comics/${id}/pages/${page}/bubbles`, { method: 'DELETE' }),

  saveProgress: (id: number, page: number, step: number) =>
    req<{ ok: boolean }>(`/api/progress/${id}`, json('PUT', { page, step })),
  bookmarks: (id: number) => req<Bookmark[]>(`/api/comics/${id}/bookmarks`),
  addBookmark: (id: number, page: number) => req<Bookmark[]>(`/api/comics/${id}/bookmarks/${page}`, { method: 'PUT' }),
  removeBookmark: (id: number, page: number) =>
    req<Bookmark[]>(`/api/comics/${id}/bookmarks/${page}`, { method: 'DELETE' }),
  clearProgress: (id: number) => req<{ ok: boolean }>(`/api/progress/${id}`, { method: 'DELETE' }),
  readingNow: () => req<Comic[]>('/api/reading-now').then(remember),

  settings: () => req<Settings>('/api/settings'),
  saveSettings: (s: Partial<Settings>) => req<Settings>('/api/settings', json('PUT', s)),
  serverInfo: () => req<ServerInfo>('/api/server-info'),
  detector: () => req<DetectorStatus>('/api/detector'),

  watch: () => req<WatchStatus>('/api/watch'),
  checkWatchFolder: (folder: string, subfolders: boolean) =>
    req<{ folder: string; comics: number; new: number }>('/api/watch/check', json('POST', { folder, subfolders })),
  setWatch: (data: { enabled: boolean; folder?: string; subfolders?: boolean; import_existing?: boolean }) =>
    req<WatchStatus>('/api/watch', json('PUT', data)),
  scanWatchFolder: () => req<WatchStatus>('/api/watch/scan', { method: 'POST' }),

  /** Upload with progress (fetch cannot report upload progress). */
  upload(files: File[], onProgress: (fraction: number) => void): Promise<UploadResult> {
    return new Promise((resolve, reject) => {
      const form = new FormData()
      files.forEach((f) => form.append('files', f, f.name))
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/comics')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText))
        else reject(new Error(`Upload failed (${xhr.status})`))
      }
      xhr.onerror = () => reject(new Error('Upload failed: network error'))
      xhr.send(form)
    })
  },
}

/**
 * The PC version talks to the server; the phone-only version (npm run
 * build:phone) answers the same calls from the device's own storage.
 */
export const api: typeof serverApi = STANDALONE ? localApi : serverApi

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let i = -1
  do {
    n /= 1024
    i++
  } while (n >= 1024 && i < units.length - 1)
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`
}
