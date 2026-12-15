/**
 * Phone-only Gutter: the same calls as the PC's API (src/api.ts), answered
 * from the on-device database. Behaviour follows backend/app/routes/*.
 */
import type {
  BubbleData,
  Bookmark,
  Box,
  Collection,
  Comic,
  DetectorStatus,
  Direction,
  PageBubbles,
  ServerInfo,
  Settings,
  UploadResult,
  WatchStatus,
} from '../api'
import { orderBubbles, toBoxes } from '../reader/geometry'
import { analyzer } from './analyzer'
import { comicRange, get, getAll, put, result, tx, updateComic, type BubbleRecord, type CollectionRecord } from './db'
import { asBox } from './guesses'
import { cleanUpImports, COMIC_FILE, importComic, wipeComic, type StoredComic } from './importer'
import { loadLearned, makeLesson, relearn, shown } from './learn'
import { panelOrder } from './panels'

export const DEFAULT_SETTINGS: Settings = {
  default_direction: 'ltr',
  theme: 'dark',
  bubble_mode_default: false,
  bubble_show_full_page: true,
  bubble_max_zoom: 2.5,
  page_flip: true,
  auto_detect: true,
}

const now = () => new Date().toISOString()
const fail = (msg: string): never => {
  throw new Error(msg)
}

const strip = (c: StoredComic): Comic => {
  const { importing: _, ...rest } = c
  return rest
}

async function listComics(): Promise<Comic[]> {
  return (await getAll<StoredComic>('comics'))
    .filter((c) => !c.importing)
    .map(strip)
    .sort((a, b) => b.added_at.localeCompare(a.added_at))
}

async function getComic(id: number): Promise<Comic> {
  const c = await get<StoredComic>('comics', id)
  if (!c || c.importing) return fail('Comic not found')
  return strip(c)
}

async function settings(): Promise<Settings> {
  const saved = (await get<Partial<Settings>>('kv', 'settings')) ?? {}
  return { ...DEFAULT_SETTINGS, ...saved }
}

async function direction(c: Comic): Promise<Direction> {
  return c.direction || (await settings()).default_direction
}

/** [key, value] pairs of a store keyed by [comicId, page]. */
async function byPage<T>(store: 'bubbles' | 'bookmarks', id: number): Promise<[number, T][]> {
  return tx(store, 'readonly', async (t) => {
    const s = t.objectStore(store)
    const [keys, values] = await Promise.all([result(s.getAllKeys(comicRange(id))), result(s.getAll(comicRange(id)))])
    return keys.map((k, i) => [(k as number[])[1], values[i] as T])
  })
}

function pagePayload(rec: BubbleRecord | undefined, dir: Direction): PageBubbles {
  const panels = panelOrder(rec?.tree ?? null, dir)
  const candidates = rec?.cand ? [...rec.cand].sort((a, b) => b.c - a.c).map(asBox) : undefined
  if (rec?.user) return { edited: true, boxes: rec.user, panels, candidates }
  // with the cut-off learned from your fixes, when the AI's guesses were kept
  const ai = rec?.cand ? shown(rec.cand) : (rec?.ai ?? [])
  return { edited: false, boxes: orderBubbles(ai, toBoxes(panels), dir), panels, candidates }
}

function checkPage(c: Comic, page: number) {
  if (!Number.isInteger(page) || page < 0 || page >= c.page_count) fail('Page not found')
}

function cleanBoxes(boxes: Box[]): Box[] {
  return boxes.map((b) => {
    const ok = [b.x, b.y, b.w, b.h].every((v) => Number.isFinite(v)) && b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x <= 1 && b.y <= 1 && b.w <= 1 && b.h <= 1
    if (!ok) fail('Bubble boxes must be inside the page')
    return { x: b.x, y: b.y, w: b.w, h: b.h }
  })
}

// ---------- bubbles: whole-comic edits ----------

async function setBubbleRecord(id: number, page: number, fn: (r: BubbleRecord) => BubbleRecord): Promise<BubbleRecord> {
  return tx('bubbles', 'readwrite', async (t) => {
    const s = t.objectStore('bubbles')
    const rec = ((await result(s.get([id, page]))) as BubbleRecord | undefined) ?? { ai: null, user: null, tree: null }
    const next = fn(rec)
    await result(s.put(next, [id, page]))
    return next
  })
}

// ---------- collections ----------

const cleanName = (name: string) => name.trim().slice(0, 100) || fail('Give the collection a name')

async function addComics(col: CollectionRecord, ids: number[]): Promise<CollectionRecord> {
  const existing = new Set((await getAll<StoredComic>('comics')).filter((c) => !c.importing).map((c) => c.id))
  const have = new Set(col.comic_ids)
  for (const id of ids) if (existing.has(id) && !have.has(id)) (have.add(id), col.comic_ids.push(id))
  return col
}

async function getCollection(id: number): Promise<CollectionRecord> {
  return (await get<CollectionRecord>('collections', id)) ?? fail('Collection not found')
}

async function saveCollection(c: CollectionRecord): Promise<Collection> {
  await put('collections', c)
  return c
}

// ---------- bookmarks ----------

async function bookmarks(id: number): Promise<Bookmark[]> {
  return (await byPage<string>('bookmarks', id)).map(([page, created_at]) => ({ page, created_at })).sort((a, b) => a.page - b.page)
}

const unavailable = () => fail('Not available in the phone-only version of Gutter.')

// ---------- the API ----------

export const localApi = {
  comics: listComics,
  comic: getComic,

  async updateComic(id: number, data: Partial<Pick<Comic, 'title' | 'series' | 'number' | 'tags' | 'direction'>>): Promise<Comic> {
    if (data.direction !== undefined && !['', 'ltr', 'rtl'].includes(data.direction)) fail("direction must be '', 'ltr' or 'rtl'")
    await getComic(id)
    const next = await updateComic(id, (c) => {
      for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null) (c as unknown as Record<string, unknown>)[k] = typeof v === 'string' ? v.trim() : v
    })
    return strip(next ?? fail('Comic not found'))
  },

  async deleteComic(id: number) {
    await getComic(id)
    await wipeComic(id)
    return { ok: true }
  },

  /** Throw away AI bubbles (hand-fixed pages are kept) and analyze again. */
  async redetect(id: number): Promise<Comic> {
    await getComic(id)
    await tx('bubbles', 'readwrite', async (t) => {
      const s = t.objectStore('bubbles')
      const [keys, values] = await Promise.all([result(s.getAllKeys(comicRange(id))), result(s.getAll(comicRange(id)))])
      keys.forEach((k, i) => {
        const r = values[i] as BubbleRecord
        if (!r.user) s.put({ ...r, ai: null, cand: null }, k)
      })
    })
    const c = await updateComic(id, (x) => {
      x.bubble_status = 'pending'
      x.bubble_done_pages = 0
      x.bubble_error = ''
    })
    analyzer.comic(id)
    return strip(c ?? fail('Comic not found'))
  },

  async collections(): Promise<Collection[]> {
    return (await getAll<CollectionRecord>('collections')).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  },
  collection: getCollection,
  async createCollection(name: string, comic_ids: number[] = []): Promise<Collection> {
    const col: Omit<CollectionRecord, 'id'> = { name: cleanName(name), created_at: now(), comic_ids: [] }
    const id = (await put('collections', col)) as number
    return saveCollection(await addComics({ ...col, id }, comic_ids))
  },
  async updateCollection(id: number, data: { name?: string; comic_ids?: number[] }): Promise<Collection> {
    let col = await getCollection(id)
    if (data.name !== undefined) col.name = cleanName(data.name)
    if (data.comic_ids) col = await addComics({ ...col, comic_ids: [] }, data.comic_ids)
    return saveCollection(col)
  },
  async deleteCollection(id: number) {
    await getCollection(id)
    await tx('collections', 'readwrite', (t) => result(t.objectStore('collections').delete(id)))
    return { ok: true }
  },
  async addToCollection(id: number, comic_ids: number[]): Promise<Collection> {
    return saveCollection(await addComics(await getCollection(id), comic_ids))
  },
  async removeFromCollection(id: number, comicId: number): Promise<Collection> {
    const col = await getCollection(id)
    return saveCollection({ ...col, comic_ids: col.comic_ids.filter((c) => c !== comicId) })
  },

  // Served from the on-device database by the service worker (public/sw-phone.js).
  // Ids are never reused, so no version is needed in the address.
  coverUrl: (c: Pick<Comic, 'id' | 'added_at'>) => `local/cover/${c.id}`,
  pageUrl: (id: number, page: number) => `local/page/${id}/${page}`,

  async bubbles(id: number): Promise<BubbleData> {
    const c = await getComic(id)
    const dir = await direction(c)
    const pages: Record<string, PageBubbles> = {}
    for (const [page, rec] of await byPage<BubbleRecord>('bubbles', id)) pages[String(page)] = pagePayload(rec, dir)
    return { status: c.bubble_status, error: c.bubble_error, done_pages: c.bubble_done_pages, page_count: c.page_count, direction: dir, pages }
  },
  /** Save a hand-fixed page. The list order *is* the reading order. */
  async saveBubbles(id: number, page: number, boxes: Box[]): Promise<PageBubbles> {
    const c = await getComic(id)
    checkPage(c, page)
    const clean = cleanBoxes(boxes)
    const rec = await setBubbleRecord(id, page, (r) => ({
      ...r,
      user: clean,
      saved_at: now(),
      // what this fix says about the AI's guesses, for learning
      lesson: r.cand ? makeLesson(r.cand, clean) : null,
    }))
    relearn().catch((e) => console.warn('Learning from fixes failed', e))
    return pagePayload(rec, await direction(c))
  },
  /** Drop the hand-fixed version and let the AI analyze this page again. */
  async resetBubbles(id: number, page: number): Promise<PageBubbles> {
    const c = await getComic(id)
    checkPage(c, page)
    const rec = await setBubbleRecord(id, page, (r) => ({ ...r, user: null, lesson: null, saved_at: null }))
    relearn().catch((e) => console.warn('Learning from fixes failed', e))
    if (c.bubble_status !== 'off' && c.bubble_status !== 'unavailable') analyzer.page(id, page)
    return pagePayload(rec, await direction(c))
  },

  async saveProgress(id: number, page: number, step: number) {
    const c = await getComic(id)
    const p = Math.min(Math.max(0, page), Math.max(c.page_count - 1, 0))
    await updateComic(id, (x) => {
      x.progress = { page: p, step: Math.max(0, step), finished: p >= c.page_count - 1, updated_at: now() }
    })
    return { ok: true }
  },
  bookmarks,
  async addBookmark(id: number, page: number) {
    checkPage(await getComic(id), page)
    await tx('bookmarks', 'readwrite', async (t) => {
      const s = t.objectStore('bookmarks')
      if (!(await result(s.get([id, page])))) await result(s.put(now(), [id, page]))
    })
    return bookmarks(id)
  },
  async removeBookmark(id: number, page: number) {
    await tx('bookmarks', 'readwrite', (t) => result(t.objectStore('bookmarks').delete([id, page])))
    return bookmarks(id)
  },
  async clearProgress(id: number) {
    await updateComic(id, (x) => {
      x.progress = null
    })
    return { ok: true }
  },
  async readingNow(): Promise<Comic[]> {
    return (await listComics()).filter((c) => c.progress).sort((a, b) => b.progress!.updated_at.localeCompare(a.progress!.updated_at))
  },

  settings,
  async saveSettings(patch: Partial<Settings>): Promise<Settings> {
    const next = { ...(await settings()) }
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) if (k in patch) (next as Record<string, unknown>)[k] = patch[k]
    await put('kv', next, 'settings')
    return next
  },
  async serverInfo(): Promise<ServerInfo> {
    const list = await listComics()
    return {
      urls: [],
      https_urls: [],
      secure: true,
      ca_fingerprint: '',
      ca_name: '',
      comic_count: list.length,
      library_bytes: list.reduce((n, c) => n + c.file_size, 0),
      data_dir: '',
      cbr_supported: true,
    }
  },
  async detector(): Promise<DetectorStatus> {
    const s = analyzer.state
    return { installed: true, loaded: s.model === 'ready', error: s.error, queued: s.queued, busy: s.busyComic !== null }
  },

  watch: async (): Promise<WatchStatus> => unavailable(),
  checkWatchFolder: async (_folder: string, _subfolders: boolean): Promise<{ folder: string; comics: number; new: number }> => unavailable(),
  setWatch: async (_data: { enabled: boolean; folder?: string; subfolders?: boolean; import_existing?: boolean }): Promise<WatchStatus> => unavailable(),
  scanWatchFolder: async (): Promise<WatchStatus> => unavailable(),

  /** Add comic files from this device; progress covers all files. */
  async upload(files: File[], onProgress: (fraction: number) => void): Promise<UploadResult> {
    const auto = (await settings()).auto_detect
    const imported: Comic[] = []
    const errors: { file: string; error: string }[] = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      try {
        if (!COMIC_FILE.test(f.name)) throw new Error('Only .cbz and .cbr files are supported.')
        const c = await importComic(f, auto, (p) => onProgress((i + p) / files.length))
        imported.push(c)
        if (auto) analyzer.comic(c.id)
      } catch (e) {
        errors.push({ file: f.name, error: (e as Error).message })
      }
      onProgress((i + 1) / files.length)
    }
    return { imported, errors }
  },
}

/** Start-up: tidy interrupted imports, resume unfinished bubble analysis. */
export async function startLocal() {
  // resolves once what was learned is loaded (before the first page is shown)
  await loadLearned().catch(() => {})
  void (async () => {
    await cleanUpImports().catch(() => {})
    for (const c of await listComics()) if (c.bubble_status === 'pending' || c.bubble_status === 'processing') analyzer.comic(c.id)
  })()
}
