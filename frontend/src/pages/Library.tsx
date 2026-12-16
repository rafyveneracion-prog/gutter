import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Comic } from '../api'
import ComicCard from '../components/ComicCard'
import ComicEditDialog from '../components/ComicEditDialog'
import ComicPicker from '../components/ComicPicker'
import { CollectionCard, NameDialog } from '../components/Collections'
import Icon from '../components/Icon'
import InstallHint, { isInstalled } from '../components/InstallHint'
import { useToast } from '../components/Toasts'
import { useCollections } from '../useCollections'
import { useComics } from '../useComics'
import { STANDALONE } from '../local/mode'

type View = 'all' | 'collections'

type Sort = 'added' | 'title' | 'series' | 'read'

const SORTS: { value: Sort; label: string }[] = [
  { value: 'added', label: 'Recently added' },
  { value: 'read', label: 'Recently read' },
  { value: 'title', label: 'Title' },
  { value: 'series', label: 'Series' },
]

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function sortComics(list: Comic[], sort: Sort): Comic[] {
  const c = [...list]
  switch (sort) {
    case 'title':
      return c.sort((a, b) => collator.compare(a.title, b.title))
    case 'series':
      return c.sort((a, b) => collator.compare(a.series, b.series) || collator.compare(a.number, b.number) || collator.compare(a.title, b.title))
    case 'read':
      return c.sort((a, b) => (b.progress?.updated_at ?? '').localeCompare(a.progress?.updated_at ?? ''))
    default:
      return c.sort((a, b) => b.added_at.localeCompare(a.added_at))
  }
}

// iPhones grey out files whose type they don't know (.cbz / .cbr) when a
// filter is given, so the phone-only version lets any file be picked and
// checks the name afterwards.
const ACCEPT = STANDALONE ? undefined : '.cbz,.cbr'
const COMIC_NAME = STANDALONE ? /\.(cbz|cbr|zip|rar)$/i : /\.(cbz|cbr)$/i

export function useUploader(onDone: (imported: Comic[]) => void) {
  const toast = useToast()
  return async (files: File[]) => {
    const comics = files.filter((f) => COMIC_NAME.test(f.name))
    if (!comics.length) {
      toast.show({ text: 'Only .cbz and .cbr files can be added.', error: true })
      return
    }
    const verb = STANDALONE ? 'Adding' : 'Uploading'
    const id = toast.show({ text: `${verb} ${comics.length} comic${comics.length > 1 ? 's' : ''}…`, progress: 0 })
    try {
      const res = await api.upload(comics, (p) =>
        toast.show({ id, text: p < 1 ? `${verb}… ${Math.round(p * 100)}%` : 'Processing…', progress: p }),
      )
      toast.hide(id)
      if (res.imported.length) toast.show({ text: `Added ${res.imported.length} comic${res.imported.length > 1 ? 's' : ''}` })
      res.errors.forEach((e) => toast.show({ text: `${e.file}: ${e.error}`, error: true }))
      onDone(res.imported)
    } catch (e) {
      toast.hide(id)
      toast.show({ text: (e as Error).message, error: true })
    }
  }
}

export default function Library() {
  const { comics, error, reload } = useComics()
  const { collections, reload: reloadCollections } = useCollections()
  const toast = useToast()
  const navigate = useNavigate()
  const [view, setView] = useState<View>(() => (localStorage.getItem('libraryView') as View) || 'all')
  // new collection: first a name, then pick its comics (search pre-filled with the name)
  const [naming, setNaming] = useState(false)
  const [picking, setPicking] = useState<string | null>(null)
  const byId = useMemo(() => new Map((comics ?? []).map((c) => [c.id, c])), [comics])
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem('librarySort') as Sort) || 'added')
  const [editing, setEditing] = useState<Comic | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const upload = useUploader((imported) => {
    imported.forEach((c) => knownIds.current?.add(c.id)) // already announced by the upload
    reload()
  })
  const uploadRef = useRef(upload)
  uploadRef.current = upload

  useEffect(() => localStorage.setItem('librarySort', sort), [sort])
  useEffect(() => localStorage.setItem('libraryView', view), [view])

  // Say so when comics appear by themselves (auto-import folder, another device).
  const knownIds = useRef<Set<number> | null>(null)
  useEffect(() => {
    if (!comics) return
    const prev = knownIds.current
    knownIds.current = new Set(comics.map((c) => c.id))
    if (!prev || STANDALONE) return // (the phone-only version only gets comics added by hand)
    const added = comics.filter((c) => !prev.has(c.id))
    if (added.length === 1) toast.show({ text: `New in your library: ${added[0].title}` })
    else if (added.length > 1) toast.show({ text: `${added.length} new comics in your library` })
  }, [comics, toast])

  const createCollection = async (name: string, ids: number[]) => {
    try {
      const col = await api.createCollection(name, ids)
      setPicking(null)
      toast.show({ text: `Created “${col.name}”` })
      navigate(`/collection/${col.id}`)
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    }
  }

  // Drag & drop anywhere on the page (desktop).
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => hasFiles(e) && (depth++, setDragging(true))
    const leave = (e: DragEvent) => hasFiles(e) && --depth <= 0 && (depth = 0, setDragging(false))
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      uploadRef.current(Array.from(e.dataTransfer!.files))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const sorted = useMemo(() => sortComics(comics ?? [], sort), [comics, sort])
  const groups = useMemo(() => {
    if (sort !== 'series') return null
    const m = new Map<string, Comic[]>()
    sorted.forEach((c) => m.set(c.series || 'Other', [...(m.get(c.series || 'Other') ?? []), c]))
    return [...m.entries()]
  }, [sorted, sort])

  return (
    <div className="page">
      <div className="page-header">
        <h1>Library</h1>
        <div className="segmented" role="tablist" aria-label="Library view">
          <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>
            All comics
          </button>
          <button
            role="tab"
            aria-selected={view === 'collections'}
            className={view === 'collections' ? 'on' : ''}
            onClick={() => setView('collections')}
          >
            Collections
          </button>
        </div>
      </div>
      <div className="page-header toolbar">
        {view === 'collections' ? (
          <button className="btn" onClick={() => setNaming(true)}>
            <Icon name="plus" size={18} /> New collection
          </button>
        ) : (
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by">
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        )}
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={18} /> Add comics
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            upload(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </div>

      {error && <p className="toast error">{STANDALONE ? 'Could not read your library' : "Can't reach the server"}: {error}</p>}

      {comics && comics.length === 0 && (
        <div className="empty">
          <h2>Your library is empty</h2>
          {STANDALONE ? (
            <>
              <p>
                Tap “Add comics” and pick .cbz or .cbr comic files you have, from the Files app, iCloud Drive or your downloads. They’re
                kept on this device, so you can read them anywhere, even with no connection. Nothing is uploaded.
              </p>
              {!isInstalled() && (
                <>
                  <h3>First, add Gutter to your Home Screen</h3>
                  <InstallHint />
                </>
              )}
            </>
          ) : (
            <p>Add your downloaded .cbz or .cbr comics with “Add comics”, or drag them onto this page.</p>
          )}
        </div>
      )}

      {view === 'collections' ? (
        collections && collections.length === 0 ? (
          <div className="empty">
            <h2>No collections yet</h2>
            <p>Bundle comics of the same hero, genre or event into a collection, like a small shelf.</p>
            <button className="btn primary" onClick={() => setNaming(true)}>
              <Icon name="plus" size={18} /> New collection
            </button>
          </div>
        ) : (
          <div className="grid">
            {(collections ?? []).map((col) => (
              <CollectionCard key={col.id} collection={col} comics={byId} />
            ))}
          </div>
        )
      ) : groups
        ? groups.map(([series, list]) => (
            <section key={series}>
              <h2 className="series-heading">
                {series} <span className="muted small">· {list.length}</span>
              </h2>
              <div className="grid">
                {list.map((c) => (
                  <ComicCard key={c.id} comic={c} onMore={setEditing} />
                ))}
              </div>
            </section>
          ))
        : comics && (
            <div className="grid">
              {sorted.map((c) => (
                <ComicCard key={c.id} comic={c} onMore={setEditing} />
              ))}
            </div>
          )}

      {dragging && <div className="dropzone-overlay">Drop comics to add them</div>}
      {editing && (
        <ComicEditDialog
          comic={editing}
          onClose={() => setEditing(null)}
          onChanged={() => {
            reload()
            reloadCollections()
          }}
        />
      )}
      {naming && (
        <NameDialog
          title="New collection"
          confirmLabel="Next"
          onClose={() => setNaming(false)}
          onConfirm={(name) => {
            setNaming(false)
            setPicking(name)
          }}
        />
      )}
      {picking !== null && comics && (
        <ComicPicker
          title={`Add comics to “${picking}”`}
          comics={comics}
          initialQuery={comics.some((c) => `${c.title} ${c.series} ${c.tags}`.toLowerCase().includes(picking.toLowerCase())) ? picking : ''}
          confirmLabel="Create"
          onClose={() => setPicking(null)}
          onConfirm={(ids) => createCollection(picking, ids)}
        />
      )}
    </div>
  )
}
