import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Comic } from '../api'
import { progressFraction } from '../components/ComicCard'
import Icon from '../components/Icon'

function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export default function ReadingNow() {
  const [list, setList] = useState<Comic[] | null>(null)

  const load = () => api.readingNow().then(setList).catch(() => setList([]))
  useEffect(() => {
    load()
  }, [])

  const reading = (list ?? []).filter((c) => !c.progress?.finished)
  const finished = (list ?? []).filter((c) => c.progress?.finished)
  const [current, ...others] = reading

  const remove = async (c: Comic) => {
    await api.clearProgress(c.id)
    load()
  }

  const row = (c: Comic) => (
    <div key={c.id} className="row">
      <Link to={`/read/${c.id}`} className="thumb">
        <img src={api.coverUrl(c)} alt="" loading="lazy" />
      </Link>
      <Link to={`/read/${c.id}`} className="info">
        <div className="t">{c.title}</div>
        <div className="muted small">
          {c.progress!.finished ? 'Finished' : `Page ${c.progress!.page + 1} of ${c.page_count}`} · {timeAgo(c.progress!.updated_at)}
        </div>
        <div className="progress-line">
          <span style={{ width: `${progressFraction(c) * 100}%` }} />
        </div>
      </Link>
      <button className="icon-btn" title="Remove from Reading now" onClick={() => remove(c)}>
        <Icon name="close" size={18} />
      </button>
    </div>
  )

  return (
    <div className="page">
      <div className="page-header">
        <h1>Reading now</h1>
      </div>
      {list && list.length === 0 && (
        <div className="empty">
          <h2>Nothing in progress</h2>
          <p>Comics you open will show up here so you can pick up where you left off.</p>
        </div>
      )}
      {current && (
        <Link to={`/read/${current.id}`} className="continue-card">
          <div className="thumb">
            <img src={api.coverUrl(current)} alt="" />
          </div>
          <div className="info" style={{ flex: 1, minWidth: 0 }}>
            <div className="muted small">Continue reading</div>
            <h2 style={{ margin: '4px 0 6px' }}>{current.title}</h2>
            <div className="muted small">
              Page {current.progress!.page + 1} of {current.page_count} · {Math.round(progressFraction(current) * 100)}%
            </div>
            <div className="progress-line">
              <span style={{ width: `${progressFraction(current) * 100}%` }} />
            </div>
            <span className="btn primary" style={{ marginTop: 14 }}>
              <Icon name="book" size={18} /> Resume
            </span>
          </div>
        </Link>
      )}
      {others.length > 0 && (
        <>
          <div className="section-title">Also reading</div>
          <div className="rows">{others.map(row)}</div>
        </>
      )}
      {finished.length > 0 && (
        <>
          <div className="section-title">Finished</div>
          <div className="rows">{finished.map(row)}</div>
        </>
      )}
    </div>
  )
}
