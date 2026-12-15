import { useEffect, useState, type ChangeEvent } from 'react'
import { api, formatBytes, type Collection, type Comic } from '../api'
import { Link } from 'react-router-dom'
import { cancel, download, offlineSupported, remove, useOffline } from '../offline'
import { forgetProgress } from '../sync'
import { STANDALONE } from '../local/mode'
import Icon from './Icon'
import { useToast } from './Toasts'

/** Tick the collections this comic belongs to; changes save right away. */
function CollectionChips({ comicId, onChanged }: { comicId: number; onChanged: () => void }) {
  const toast = useToast()
  const [list, setList] = useState<Collection[] | null>(null)
  const [newName, setNewName] = useState<string | null>(null)

  useEffect(() => {
    api.collections().then(setList, () => setList([]))
  }, [])

  const replace = (c: Collection) => setList((l) => (l ?? []).map((x) => (x.id === c.id ? c : x)))
  const toggle = async (c: Collection) => {
    try {
      replace(c.comic_ids.includes(comicId) ? await api.removeFromCollection(c.id, comicId) : await api.addToCollection(c.id, [comicId]))
      onChanged()
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    }
  }
  const create = async () => {
    const name = newName?.trim()
    if (!name) return setNewName(null)
    try {
      const c = await api.createCollection(name, [comicId])
      setList((l) => [...(l ?? []), c].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })))
      setNewName(null)
      onChanged()
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    }
  }

  return (
    <div className="field">
      Collections
      <div className="chips" style={{ margin: 0 }}>
        {list?.map((c) => {
          const on = c.comic_ids.includes(comicId)
          return (
            <button key={c.id} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(c)}>
              {on && '✓ '}
              {c.name}
            </button>
          )
        })}
        {newName === null ? (
          <button type="button" className="chip" onClick={() => setNewName('')}>
            <Icon name="plus" size={12} /> New collection
          </button>
        ) : (
          <form
            className="chip-input"
            onSubmit={(e) => {
              e.preventDefault()
              create()
            }}
          >
            <input
              className="input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Collection name"
              maxLength={100}
              autoFocus
              onBlur={() => !newName.trim() && setNewName(null)}
            />
            <button type="submit" className="btn primary">
              Add
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

interface Props {
  comic: Comic
  onClose: () => void
  onChanged: () => void
}

/** Download for offline reading, with progress; or remove the download. */
function OfflineControls({ comic }: { comic: Comic }) {
  const toast = useToast()
  const { records, jobs } = useOffline()
  const rec = records[String(comic.id)]
  const job = jobs.get(comic.id)

  if (STANDALONE) return null // every comic is on the device already
  if (!offlineSupported())
    return (
      <p className="muted small offline-note">
        <Icon name="download" size={14} /> To download comics for offline reading, open the app on its secure address. See{' '}
        <Link to="/settings">Settings › Offline reading</Link>.
      </p>
    )

  const start = () =>
    download(comic).then(
      () => toast.show({ text: `“${comic.title}” is on this device — you can read it offline` }),
      (e) => toast.show({ text: `Download failed: ${(e as Error).message}`, error: true }),
    )

  return (
    <div className="offline-row">
      {job ? (
        <>
          <div className="offline-progress">
            <span>
              Downloading… {job.done} / {job.total} pages · {formatBytes(job.bytes)}
            </span>
            <div className="progress-line">
              <span style={{ width: `${(job.done / Math.max(job.total, 1)) * 100}%` }} />
            </div>
          </div>
          <button className="btn" onClick={() => cancel(comic.id)}>
            Cancel
          </button>
        </>
      ) : rec ? (
        <>
          <span className="offline-progress">
            <Icon name="check" size={16} /> On this device · {formatBytes(rec.bytes)}
          </span>
          <button className="btn" onClick={() => remove(comic.id).then(() => toast.show({ text: 'Download removed' }))}>
            Remove download
          </button>
        </>
      ) : (
        <button className="btn primary" onClick={start}>
          <Icon name="download" size={18} /> Download for offline · {formatBytes(comic.file_size)}
        </button>
      )}
    </div>
  )
}

export default function ComicEditDialog({ comic, onClose, onChanged }: Props) {
  const toast = useToast()
  const [form, setForm] = useState({
    title: comic.title,
    series: comic.series,
    number: comic.number,
    tags: comic.tags,
    direction: comic.direction,
  })
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await fn()
      toast.show({ text: done })
      onChanged()
      onClose()
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    } finally {
      setBusy(false)
    }
  }

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value })

  const bubbleInfo =
    comic.bubble_status === 'done'
      ? 'Bubbles analyzed'
      : comic.bubble_status === 'processing'
        ? `Analyzing bubbles: ${comic.bubble_done_pages}/${comic.page_count}`
        : comic.bubble_status === 'pending'
          ? 'Waiting to analyze bubbles'
          : comic.bubble_status === 'off'
            ? 'Bubbles not analyzed'
            : `Bubble analysis unavailable${comic.bubble_error ? `: ${comic.bubble_error}` : ''}`

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Comic details</h2>
        <OfflineControls comic={comic} />
        <label className="field">
          Title
          <input className="input" value={form.title} onChange={set('title')} />
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <label className="field" style={{ flex: 3 }}>
            Series
            <input className="input" value={form.series} onChange={set('series')} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            Issue #
            <input className="input" value={form.number} onChange={set('number')} />
          </label>
        </div>
        <label className="field">
          Tags (comma separated)
          <input className="input" value={form.tags} onChange={set('tags')} placeholder="action, favorite" />
        </label>
        <CollectionChips comicId={comic.id} onChanged={onChanged} />
        <label className="field">
          Reading direction
          <select className="select" value={form.direction} onChange={set('direction')}>
            <option value="">Use default setting</option>
            <option value="ltr">Left to right (Western comic)</option>
            <option value="rtl">Right to left (Manga)</option>
          </select>
        </label>
        <p className="muted small">
          {comic.filename} · {formatBytes(comic.file_size)} · {comic.page_count} pages
          <br />
          {bubbleInfo}
        </p>
        <div className="dialog-actions">
          <button
            className="btn danger"
            disabled={busy}
            onClick={() =>
              confirm(
                `Delete "${comic.title}" from your library? ${STANDALONE ? 'This removes it from this device.' : 'This removes the file from the server.'}`,
              ) &&
              run(() => api.deleteComic(comic.id), 'Comic deleted')
            }
          >
            Delete
          </button>
          {comic.progress && (
            <button className="btn" disabled={busy} onClick={() => run(() => (forgetProgress(comic.id), api.clearProgress(comic.id)), 'Marked as unread')}>
              Mark unread
            </button>
          )}
          <button className="btn" disabled={busy} onClick={() => run(() => api.redetect(comic.id), 'Bubble analysis restarted')}>
            Re-analyze bubbles
          </button>
          <span style={{ flex: 1 }} />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.updateComic(comic.id, form), 'Saved')}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
