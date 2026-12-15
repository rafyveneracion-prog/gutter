import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Collection, type Comic } from '../api'
import Icon from './Icon'

/** Up to three covers fanned out, like a small stack of comics. */
export function CollectionCard({ collection, comics }: { collection: Collection; comics: Map<number, Comic> }) {
  const members = collection.comic_ids.map((id) => comics.get(id)).filter((c): c is Comic => !!c)
  const covers = members.slice(0, 3)
  const read = members.filter((c) => c.progress?.finished).length
  return (
    <Link to={`/collection/${collection.id}`} className="card collection-card">
      <div className={`stack n${covers.length}`}>
        {covers.length === 0 && (
          <span className="stack-empty">
            <Icon name="library" size={34} />
          </span>
        )}
        {covers
          .map((c, i) => <img key={c.id} src={api.coverUrl(c)} alt="" loading="lazy" className={`s${i}`} />)
          .reverse()}
      </div>
      <div className="card-title">{collection.name}</div>
      <div className="card-sub">
        {members.length} comic{members.length === 1 ? '' : 's'}
        {read > 0 && ` · ${read} read`}
      </div>
    </Link>
  )
}

/** Ask for a collection name (new or rename). */
export function NameDialog({
  title,
  initial = '',
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string
  initial?: string
  confirmLabel: string
  onClose: () => void
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState(initial)
  const ok = name.trim().length > 0
  return (
    <div className="backdrop" onClick={onClose}>
      <form
        className="dialog"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onConfirm(name.trim())
        }}
      >
        <h2>{title}</h2>
        <label className="field">
          Name
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Green Arrow, Horror, Marvel events"
            maxLength={100}
            autoFocus
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!ok}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
