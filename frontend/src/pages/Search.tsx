import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Comic } from '../api'
import { progressFraction } from '../components/ComicCard'
import Icon from '../components/Icon'
import { useComics } from '../useComics'

type Filter = 'all' | 'unread' | 'reading' | 'finished' | 'manga'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'reading', label: 'In progress' },
  { value: 'finished', label: 'Finished' },
  { value: 'manga', label: 'Manga' },
]

function matchesFilter(c: Comic, f: Filter): boolean {
  switch (f) {
    case 'unread':
      return !c.progress
    case 'reading':
      return !!c.progress && !c.progress.finished
    case 'finished':
      return !!c.progress?.finished
    case 'manga':
      return c.direction === 'rtl'
    default:
      return true
  }
}

export default function Search() {
  const { comics } = useComics()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return (comics ?? []).filter((c) => {
      if (!matchesFilter(c, filter)) return false
      const hay = `${c.title} ${c.series} ${c.number} ${c.tags} ${c.filename}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [comics, q, filter])

  return (
    <div className="page">
      <div className="search-box">
        <Icon name="search" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, series, tags…" />
        {q && (
          <button className="icon-btn" onClick={() => setQ('')} aria-label="Clear">
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <div className="chips">
        {FILTERS.map((f) => (
          <button key={f.value} className={`chip${filter === f.value ? ' on' : ''}`} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      {comics && results.length === 0 && <p className="empty">No comics match.</p>}
      <div className="rows">
        {results.map((c) => (
          <Link key={c.id} to={`/read/${c.id}`} className="row">
            <div className="thumb">
              <img src={api.coverUrl(c)} alt="" loading="lazy" />
            </div>
            <div className="info">
              <div className="t">{c.title}</div>
              <div className="muted small">
                {[c.series !== c.title && c.series, c.tags, `${c.page_count} pages`].filter(Boolean).join(' · ')}
              </div>
              {c.progress && (
                <div className="progress-line">
                  <span style={{ width: `${progressFraction(c) * 100}%` }} />
                </div>
              )}
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
