import { useMemo, useState } from 'react'
import { api, type Comic } from '../api'
import Icon from './Icon'

interface Props {
  title: string
  comics: Comic[]
  /** Comics already in the collection: shown ticked and locked. */
  already?: number[]
  /** Pre-fills the search (e.g. the collection's name, to find that hero fast). */
  initialQuery?: string
  confirmLabel: string
  onClose: () => void
  onConfirm: (ids: number[]) => void
}

const norm = (s: string) => s.toLocaleLowerCase()

/** Pick several comics at once; search narrows the list, "Select all" ticks what's shown. */
export default function ComicPicker({ title, comics, already = [], initialQuery = '', confirmLabel, onClose, onConfirm }: Props) {
  const [query, setQuery] = useState(initialQuery)
  const [picked, setPicked] = useState<number[]>([])
  const have = useMemo(() => new Set(already), [already])

  const shown = useMemo(() => {
    const words = norm(query).split(/\s+/).filter(Boolean)
    const list = words.length
      ? comics.filter((c) => {
          const hay = norm(`${c.title} ${c.series} ${c.tags} ${c.filename}`)
          return words.every((w) => hay.includes(w))
        })
      : comics
    return [...list].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }))
  }, [comics, query])

  const selectable = shown.filter((c) => !have.has(c.id))
  const allOn = selectable.length > 0 && selectable.every((c) => picked.includes(c.id))
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const toggleAll = () =>
    setPicked((p) =>
      allOn ? p.filter((id) => !selectable.some((c) => c.id === id)) : [...p, ...selectable.map((c) => c.id).filter((id) => !p.includes(id))],
    )

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog picker" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="search-box">
          <Icon name="search" size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, series, tags" autoFocus />
          {query && (
            <button className="icon-btn" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
        <div className="picker-bar">
          <span className="muted small">
            {shown.length} comic{shown.length === 1 ? '' : 's'}
            {picked.length > 0 && ` · ${picked.length} selected`}
          </span>
          {selectable.length > 0 && (
            <button className="btn ghost" onClick={toggleAll}>
              {allOn ? 'Unselect all' : 'Select all'}
            </button>
          )}
        </div>
        <div className="picker-list">
          {shown.map((c) => {
            const locked = have.has(c.id)
            const on = locked || picked.includes(c.id)
            return (
              <button key={c.id} className={`picker-row${on ? ' on' : ''}`} disabled={locked} onClick={() => toggle(c.id)}>
                <span className="thumb">
                  <img src={api.coverUrl(c)} alt="" loading="lazy" />
                </span>
                <span className="info">
                  <span className="t">{c.title}</span>
                  <span className="muted small">{locked ? 'Already in this collection' : c.series}</span>
                </span>
                <span className="tick">{on && <Icon name="check" size={16} />}</span>
              </button>
            )
          })}
          {shown.length === 0 && <p className="muted small" style={{ textAlign: 'center' }}>No comics match.</p>}
        </div>
        <div className="dialog-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => onConfirm(picked)}>
            {confirmLabel}
            {picked.length > 0 && ` (${picked.length})`}
          </button>
        </div>
      </div>
    </div>
  )
}
