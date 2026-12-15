/**
 * Open CBZ (zip) and CBR (rar) comics in the browser. Same page rules as
 * backend/app/archive.py: images only, no hidden / __MACOSX files, natural
 * sort ("page2" before "page10").
 *
 * Zips are read lazily from the file (fine for big comics). RAR has no lazy
 * reader in the browser, so a CBR is loaded into memory whole.
 */
import { BlobReader, BlobWriter, TextWriter, ZipReader, type Entry } from '@zip.js/zip.js'

const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
}

const ext = (name: string) => name.split('.').pop()!.toLowerCase()

export function isPage(name: string): boolean {
  if (name.endsWith('/')) return false
  const parts = name.replace(/\\/g, '/').split('/')
  if (parts.some((p) => p.startsWith('.') || p === '__MACOSX')) return false
  return ext(name) in IMAGE_TYPES
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** Same order as natural_key() in archive.py for real-world names. */
export function naturalSort(names: string[]): string[] {
  const key = (s: string) => s.toLowerCase().split(/(\d+)/)
  return [...names].sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) {
      if (ka[i] === kb[i]) continue
      const na = i % 2 === 1 ? Number(ka[i]) : NaN
      const nb = i % 2 === 1 ? Number(kb[i]) : NaN
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb
      return ka[i] < kb[i] ? -1 : 1
    }
    return ka.length - kb.length || collator.compare(a, b)
  })
}

export const mediaType = (name: string) => IMAGE_TYPES[ext(name)] ?? 'application/octet-stream'

export interface OpenedComic {
  pages: string[]
  /** Every page once, in any order (index = place in `pages`). */
  eachPage: (onPage: (index: number, blob: Blob) => Promise<void>) => Promise<void>
  comicInfo: string | null
  close: () => Promise<void>
}

export class ArchiveError extends Error {}

async function magic(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, 8).arrayBuffer())
}

const isZip = (m: Uint8Array) => m[0] === 0x50 && m[1] === 0x4b // "PK"
const isRar = (m: Uint8Array) => m[0] === 0x52 && m[1] === 0x61 && m[2] === 0x72 && m[3] === 0x21 && m[4] === 0x1a && m[5] === 0x07 // "Rar!\x1a\x07"

export async function openComic(file: Blob): Promise<OpenedComic> {
  const m = await magic(file)
  if (isZip(m)) return openZip(file)
  if (isRar(m)) return openRar(file)
  throw new ArchiveError('Not a CBZ or CBR comic archive.')
}

async function openZip(file: Blob): Promise<OpenedComic> {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  let entries: Entry[]
  try {
    entries = await reader.getEntries()
  } catch (e) {
    await reader.close().catch(() => {})
    throw new ArchiveError(`Could not open this comic: ${(e as Error).message}`)
  }
  const byName = new Map(entries.filter((e) => !e.directory).map((e) => [e.filename, e]))
  const pages = naturalSort([...byName.keys()].filter(isPage))
  const infoEntry = entries.find((e) => !e.directory && e.filename.toLowerCase().endsWith('comicinfo.xml') && e.uncompressedSize < 1_000_000)
  const comicInfo = infoEntry && !infoEntry.directory ? await infoEntry.getData(new TextWriter()).catch(() => null) : null
  return {
    pages,
    comicInfo,
    eachPage: async (onPage) => {
      for (let i = 0; i < pages.length; i++) {
        const entry = byName.get(pages[i])
        if (!entry || entry.directory) throw new ArchiveError('Page not found')
        await onPage(i, await entry.getData(new BlobWriter(mediaType(pages[i]))))
      }
    },
    close: () => reader.close().then(() => {}),
  }
}

let unrarWasm: Promise<ArrayBuffer> | null = null

async function openRar(file: Blob): Promise<OpenedComic> {
  const [{ createExtractorFromData }, wasmUrl] = await Promise.all([
    import('node-unrar-js'),
    import('node-unrar-js/esm/js/unrar.wasm?url').then((m) => m.default as string),
  ])
  unrarWasm ??= fetch(wasmUrl).then((r) => {
    if (!r.ok) throw new ArchiveError('Could not load the CBR reader.')
    return r.arrayBuffer()
  })
  let data: ArrayBuffer
  try {
    data = await file.arrayBuffer()
  } catch {
    throw new ArchiveError('This CBR is too big to open on this device. Convert it to CBZ on a computer first.')
  }
  const extractor = await createExtractorFromData({ wasmBinary: await unrarWasm, data })
  // node-unrar-js only closes the archive (and rewinds it) once a listing or an
  // extraction has been read to the very end: always run them to completion.
  const names = [...extractor.getFileList().fileHeaders].filter((h) => !h.flags.directory).map((h) => h.name)
  const pages = naturalSort(names.filter(isPage))
  const index = new Map(pages.map((p, i) => [p, i]))
  const infoName = names.find((n) => n.toLowerCase().endsWith('comicinfo.xml'))
  // It keeps every extracted file in memory; drop each once it's been used.
  const forget = (name: string) => delete (extractor as unknown as { dataFiles: Record<string, unknown> }).dataFiles[`*Extracted*/${name}`]

  let comicInfo: string | null = null
  if (infoName) {
    for (const f of extractor.extract({ files: [infoName] }).files) {
      if (f.extraction) comicInfo = new TextDecoder().decode(f.extraction)
      forget(f.fileHeader.name)
    }
  }
  return {
    pages,
    comicInfo,
    // One pass through the archive (RAR is often "solid": each file can only be
    // unpacked after the ones before it, so page-by-page access would be slow).
    eachPage: async (onPage) => {
      for (const f of extractor.extract({ files: (h) => index.has(h.name) }).files) {
        const name = f.fileHeader.name
        if (f.extraction) {
          const blob = new Blob([f.extraction as BlobPart], { type: mediaType(name) })
          forget(name)
          await onPage(index.get(name)!, blob)
        }
      }
    },
    close: async () => {
      data = new ArrayBuffer(0)
    },
  }
}

// ---------- ComicInfo.xml (ComicRack metadata) ----------

export interface ComicInfo {
  title: string
  series: string
  number: string
  tags: string
  mangaRtl: boolean
}

export function parseComicInfo(xml: string | null): ComicInfo {
  const info: ComicInfo = { title: '', series: '', number: '', tags: '', mangaRtl: false }
  if (!xml) return info
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.querySelector('parsererror')) return info
  } catch {
    return info
  }
  const text = (tag: string) => doc.documentElement?.querySelector(`:scope > ${tag}`)?.textContent?.trim() ?? ''
  info.title = text('Title')
  info.series = text('Series')
  info.number = text('Number')
  info.tags = [text('Genre'), text('Tags')].filter(Boolean).join(', ')
  info.mangaRtl = text('Manga').toLowerCase() === 'yesandrighttoleft'
  return info
}

/** Guess (title, series, number) from names like "Saga 012 (2013) (Digital).cbz"; same as library.py. */
export function parseFilename(filename: string): { title: string; series: string; number: string } {
  const base = filename.split(/[\\/]/).pop() ?? filename
  const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base
  let clean = stem
    .replace(/[[({][^\])}]*[\])}]/g, ' ')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-.]+|[\s\-.]+$/g, '')
  if (!clean) clean = stem
  const m = clean.match(/^(.*?)[\s-]*(?:#|vol\.?\s*|v|ch\.?\s*|chapter\s*|issue\s*)?(\d+(?:\.\d+)?)$/i)
  const series = m?.[1].replace(/^[\s\-#]+|[\s\-#]+$/g, '')
  if (m && series) return { title: clean, series, number: m[2] }
  return { title: clean, series: clean, number: '' }
}
