import { api } from '../api'
import Icon from '../components/Icon'

interface Props {
  comicId: number
  pages: number[]
  current: number
  onClose: () => void
  onGo: (page: number) => void
  onRemove: (page: number) => void
  onAddCurrent: () => void
}

/** The comic's bookmarked pages, as small page pictures: tap one to jump there. */
export default function BookmarkSheet({ comicId, pages, current, onClose, onGo, onRemove, onAddCurrent }: Props) {
  const hasCurrent = pages.includes(current)
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Bookmarks">
        <div className="sheet-head">
          <h2>Bookmarks</h2>
          {!hasCurrent && (
            <button className="btn" onClick={onAddCurrent}>
              <Icon name="bookmark" size={16} /> Bookmark page {current + 1}
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Close bookmarks">
            <Icon name="close" />
          </button>
        </div>
        {pages.length === 0 ? (
          <p className="muted sheet-empty">
            No bookmarks yet. Tap <Icon name="bookmark" size={14} /> at the top of the reader to mark a page you want to come back to.
          </p>
        ) : (
          <div className="mark-grid">
            {pages.map((p) => (
              <div key={p} className={`mark${p === current ? ' here' : ''}`}>
                <button className="mark-page" onClick={() => onGo(p)} aria-label={`Go to page ${p + 1}`}>
                  <img src={api.pageUrl(comicId, p)} alt="" loading="lazy" />
                </button>
                <div className="mark-foot">
                  <span>Page {p + 1}</span>
                  <button className="icon-btn" onClick={() => onRemove(p)} aria-label={`Remove bookmark on page ${p + 1}`}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
