/**
 * Phone-only Gutter: add a comic file to the on-device library. Pages are
 * unpacked once into the database, so reading never has to open the archive.
 */
import type { Comic } from '../api'
import { ArchiveError, openComic, parseComicInfo, parseFilename } from './archive'
import { comicRange, getAll, put, tx, type ComicRecord } from './db'

export const COMIC_FILE = /\.(cbz|cbr|zip|rar)$/i

export class ImportError extends Error {}

/** A record still being imported (or left behind by an import that was cut short). */
export type StoredComic = ComicRecord & { importing?: boolean }

async function makeCover(page: Blob): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(page)
    const k = Math.min(1, 400 / bmp.width, 600 / bmp.height)
    const w = Math.max(1, Math.round(bmp.width * k))
    const h = Math.max(1, Math.round(bmp.height * k))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  } catch {
    return null // a broken cover should not block the import
  }
}

const isQuota = (e: unknown) => e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'UnknownError')

/** Remove everything stored for a comic. */
export async function wipeComic(id: number) {
  await tx(['comics', 'pages', 'covers', 'bubbles', 'bookmarks', 'collections'], 'readwrite', async (t) => {
    t.objectStore('comics').delete(id)
    t.objectStore('pages').delete(comicRange(id))
    t.objectStore('covers').delete(id)
    t.objectStore('bubbles').delete(comicRange(id))
    t.objectStore('bookmarks').delete(comicRange(id))
    const cols = t.objectStore('collections')
    const all = await new Promise<{ id: number; comic_ids: number[] }[]>((resolve, reject) => {
      const r = cols.getAll()
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    for (const c of all) if (c.comic_ids.includes(id)) cols.put({ ...c, comic_ids: c.comic_ids.filter((x) => x !== id) })
  })
}

/** Clean up imports that were interrupted (app closed mid-import). */
export async function cleanUpImports() {
  for (const c of await getAll<StoredComic>('comics')) if (c.importing) await wipeComic(c.id)
}

export async function importComic(file: File, autoDetect: boolean, onFraction: (f: number) => void): Promise<Comic> {
  if (!COMIC_FILE.test(file.name)) throw new ImportError('Only .cbz and .cbr files are supported.')
  const existing = await getAll<StoredComic>('comics')
  if (existing.some((c) => !c.importing && c.filename === file.name && c.file_size === file.size)) throw new ImportError('Already in your library.')

  let archive
  try {
    archive = await openComic(file)
  } catch (e) {
    throw new ImportError(e instanceof ArchiveError ? e.message : `Could not open this comic: ${(e as Error).message}`)
  }
  try {
    if (!archive.pages.length) throw new ImportError('No images found in this archive.')
    // ask the browser not to clear the library when the phone runs low on space
    navigator.storage?.persist?.().catch(() => {})

    const guess = parseFilename(file.name)
    const info = parseComicInfo(archive.comicInfo)
    const record: Omit<StoredComic, 'id'> = {
      title: info.title || (info.series && info.number ? `${info.series} #${info.number}` : guess.title),
      series: info.series || guess.series,
      number: info.number || guess.number,
      tags: info.tags,
      filename: file.name,
      page_count: archive.pages.length,
      file_size: file.size,
      direction: info.mangaRtl ? 'rtl' : '',
      added_at: new Date().toISOString(),
      bubble_status: autoDetect ? 'pending' : 'off',
      bubble_done_pages: 0,
      bubble_error: '',
      progress: null,
      importing: true,
    }
    const id = (await put('comics', record)) as number
    try {
      let stored = 0
      await archive.eachPage(async (i, blob) => {
        await put('pages', { blob }, [id, i])
        if (i === 0) {
          const cover = await makeCover(blob)
          if (cover) await put('covers', cover, id)
        }
        onFraction(++stored / archive.pages.length)
      })
      if (stored !== archive.pages.length) throw new ImportError(`Only ${stored} of ${archive.pages.length} pages could be read.`)
      const done: StoredComic = { ...record, id }
      delete done.importing
      await put('comics', done)
      return done
    } catch (e) {
      await wipeComic(id).catch(() => {})
      if (isQuota(e)) throw new ImportError('Not enough storage left on this device for this comic.')
      throw e instanceof ImportError ? e : new ImportError(`Import failed: ${(e as Error).message}`)
    }
  } finally {
    await archive.close().catch(() => {})
  }
}
