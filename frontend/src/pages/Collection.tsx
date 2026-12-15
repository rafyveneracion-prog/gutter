import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, type Collection } from '../api'
import ComicCard from '../components/ComicCard'
import ComicEditDialog from '../components/ComicEditDialog'
import ComicPicker from '../components/ComicPicker'
import { NameDialog } from '../components/Collections'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'
import { download, offlineSupported, useOffline } from '../offline'
import { useComics } from '../useComics'
import type { Comic } from '../api'

export default function CollectionPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const toast = useToast()
  const { comics, reload: reloadComics } = useComics()
  const [col, setCol] = useState<Collection | null>(null)
  const [missing, setMissing] = useState(false)
  const [editing, setEditing] = useState<Comic | null>(null)
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false) // "Edit" mode: an × on each cover
  const { records } = useOffline()

  const load = useCallback(async () => {
    try {
      setCol(await api.collection(id))
    } catch {
      setMissing(true)
    }
  }, [id])
  useEffect(() => {
    load()
  }, [load])

  const members = useMemo(() => {
    if (!col || !comics) return null
    const byId = new Map(comics.map((c) => [c.id, c]))
    return col.comic_ids.map((cid) => byId.get(cid)).filter((c): c is Comic => !!c)
  }, [col, comics])

  // Continue: the comic you were last reading in this collection, else the first unread one.
  const next = useMemo(() => {
    if (!members?.length) return null
    const started = members
      .filter((c) => c.progress && !c.progress.finished)
      .sort((a, b) => (b.progress!.updated_at > a.progress!.updated_at ? 1 : -1))
    return started[0] ?? members.find((c) => !c.progress?.finished) ?? null
  }, [members])

  const act = async (fn: () => Promise<Collection>, done?: string) => {
    try {
      setCol(await fn())
      if (done) toast.show({ text: done })
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    }
  }

  if (missing)
    return (
      <div className="page">
        <div className="empty">
          <h2>Collection not found</h2>
          <Link className="btn" to="/">
            Back to library
          </Link>
        </div>
      </div>
    )

  return (
    <div className="page">
      <div className="page-header">
        <button className="icon-btn" aria-label="Back" onClick={() => navigate('/')}>
          <Icon name="back" />
        </button>
        <h1>{col?.name ?? ''}</h1>
        <button className="icon-btn" aria-label="Rename collection" title="Rename" onClick={() => setRenaming(true)}>
          <Icon name="edit" size={20} />
        </button>
        <button
          className="icon-btn"
          aria-label="Delete collection"
          title="Delete collection"
          onClick={async () => {
            if (!col || !confirm(`Delete the collection “${col.name}”? The comics stay in your library.`)) return
            try {
              await api.deleteCollection(col.id)
              toast.show({ text: 'Collection deleted' })
              navigate('/')
            } catch (e) {
              toast.show({ text: (e as Error).message, error: true })
            }
          }}
        >
          <Icon name="trash" size={20} />
        </button>
      </div>

      <div className="page-header toolbar">
        <span className="muted small" style={{ flex: 1 }}>
          {members ? `${members.length} comic${members.length === 1 ? '' : 's'}` : ''}
        </span>
        {members && members.length > 0 && (
          <button className={`btn${removing ? ' primary' : ''}`} onClick={() => setRemoving((r) => !r)}>
            {removing ? 'Done' : 'Remove…'}
          </button>
        )}
        {offlineSupported() && members && members.some((c) => !records[String(c.id)]) && (
          <button
            className="btn"
            title="Download every comic in this collection for offline reading"
            onClick={async () => {
              const todo = members.filter((c) => !records[String(c.id)])
              toast.show({ text: `Downloading ${todo.length} comic${todo.length === 1 ? '' : 's'}…` })
              for (const c of todo) {
                try {
                  await download(c)
                } catch (e) {
                  toast.show({ text: `${c.title}: ${(e as Error).message}`, error: true })
                }
              }
            }}
          >
            <Icon name="download" size={18} /> Download all
          </button>
        )}
        <button className="btn primary" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} /> Add comics
        </button>
      </div>

      {next && !removing && (
        <Link to={`/read/${next.id}`} className="continue-card">
          <span className="thumb">
            <img src={api.coverUrl(next)} alt="" />
          </span>
          <span>
            <span className="section-title" style={{ margin: 0, display: 'block' }}>
              {next.progress ? 'Continue' : 'Up next'}
            </span>
            <strong>{next.title}</strong>
          </span>
        </Link>
      )}

      {members && members.length === 0 && (
        <div className="empty">
          <h2>This collection is empty</h2>
          <p>Add comics with “Add comics”, or from any comic’s ⋯ menu in the library.</p>
        </div>
      )}

      <div className="grid">
        {members?.map((c) => (
          <div key={c.id} className={`removable${removing ? ' on' : ''}`}>
            <ComicCard comic={c} onMore={setEditing} />
            {removing && (
              <button
                className="remove-x"
                aria-label={`Remove ${c.title} from this collection`}
                onClick={() => act(() => api.removeFromCollection(id, c.id))}
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <ComicEditDialog
          comic={editing}
          onClose={() => setEditing(null)}
          onChanged={() => {
            reloadComics()
            load()
          }}
        />
      )}
      {adding && comics && col && (
        <ComicPicker
          title={`Add to “${col.name}”`}
          comics={comics}
          already={col.comic_ids}
          confirmLabel="Add"
          onClose={() => setAdding(false)}
          onConfirm={(ids) => {
            setAdding(false)
            if (ids.length) act(() => api.addToCollection(id, ids), `Added ${ids.length} comic${ids.length === 1 ? '' : 's'}`)
          }}
        />
      )}
      {renaming && col && (
        <NameDialog
          title="Rename collection"
          initial={col.name}
          confirmLabel="Save"
          onClose={() => setRenaming(false)}
          onConfirm={(name) => {
            setRenaming(false)
            act(() => api.updateCollection(id, { name }))
          }}
        />
      )}
    </div>
  )
}
