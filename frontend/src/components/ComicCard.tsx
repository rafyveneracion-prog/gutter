import { Link } from 'react-router-dom'
import { api, type Comic } from '../api'
import { useOffline } from '../offline'
import { useReachable } from '../useConnection'
import Icon from './Icon'

export function progressFraction(c: Comic): number {
  if (!c.progress || c.page_count <= 1) return 0
  return c.progress.finished ? 1 : c.progress.page / (c.page_count - 1)
}

export function analyzingLabel(c: Comic): string | null {
  if (c.bubble_status === 'processing') return `Analyzing ${c.bubble_done_pages}/${c.page_count}`
  if (c.bubble_status === 'pending') return 'Queued'
  return null
}

export default function ComicCard({ comic, onMore }: { comic: Comic; onMore: (c: Comic) => void }) {
  const frac = progressFraction(comic)
  const badge = comic.progress?.finished ? 'Finished' : analyzingLabel(comic)
  const { records, jobs } = useOffline()
  const reachable = useReachable()
  const saved = !!records[String(comic.id)]
  const job = jobs.get(comic.id)
  const unavailable = !reachable && !saved // away from home and not downloaded
  return (
    <div className={`card${unavailable ? ' unavailable' : ''}`}>
      <Link
        to={`/read/${comic.id}`}
        className="cover"
        title={unavailable ? 'Not downloaded to this device' : comic.filename}
        onClick={(e) => unavailable && e.preventDefault()}
      >
        <img src={api.coverUrl(comic)} alt="" loading="lazy" />
        {badge && <span className="badge">{badge}</span>}
        {(saved || job) && (
          <span className={`saved-badge${job ? ' busy' : ''}`} title={saved ? 'Downloaded to this device' : 'Downloading'}>
            {job ? `${Math.round((job.done / Math.max(job.total, 1)) * 100)}%` : <Icon name="download" size={14} />}
          </span>
        )}
        {frac > 0 && (
          <div className="bar">
            <span style={{ width: `${frac * 100}%` }} />
          </div>
        )}
      </Link>
      <button className="icon-btn card-more" aria-label="More options" onClick={() => onMore(comic)}>
        <Icon name="more" size={18} />
      </button>
      <Link to={`/read/${comic.id}`} className="card-title">
        {comic.title}
      </Link>
      <div className="card-sub">
        {comic.page_count} pages{comic.direction === 'rtl' ? ' · Manga' : ''}
      </div>
    </div>
  )
}
