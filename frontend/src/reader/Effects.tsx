import { useEffect, type CSSProperties } from 'react'
import { api } from '../api'
import { fitPage, type Fit, type Pop } from './geometry'

/** The focused bubble, popped out of the page (Play Books style). */
export function BubblePop({ pop, fit, pageUrl, cutout }: { pop: Pop; fit: Fit; pageUrl: string; cutout: string | null | undefined }) {
  const style = {
    left: pop.left,
    top: pop.top,
    width: pop.width,
    height: pop.height,
    // start from the bubble's own spot and size on the page
    '--from-x': `${pop.fromX - (pop.left + pop.width / 2)}px`,
    '--from-y': `${pop.fromY - (pop.top + pop.height / 2)}px`,
    '--from-s': String(pop.fromS),
  } as CSSProperties

  // the bubble, cropped from the full-resolution page
  const page = (
    <img
      src={pageUrl}
      alt=""
      draggable={false}
      style={{
        width: fit.w * pop.k,
        height: fit.h * pop.k,
        left: -pop.cx * fit.w * pop.k,
        top: -pop.cy * fit.h * pop.k,
      }}
    />
  )

  if (cutout) {
    // cut along the bubble's outline; the shadow (on the parent) follows the shape
    const mask = `url(${cutout})`
    return (
      <div className="bubble-pop shaped" style={style}>
        <div className="bubble-shape" style={{ maskImage: mask, WebkitMaskImage: mask }}>
          {page}
        </div>
      </div>
    )
  }

  // shape unknown (e.g. a caption box): a rounded card
  return (
    <div className="bubble-pop card" style={style}>
      {page}
    </div>
  )
}

export interface Flip {
  id: number
  from: number
  to: number
  dir: 1 | -1 // 1 = next page
}

/**
 * Page-turn animation drawn over the (already switched) page.
 * Forward: the old page lifts off its spine and turns away, revealing the new one.
 * Back: the previous page turns back in over the current one.
 */
export function PageFlip({
  flip,
  comicId,
  sizes,
  vp,
  rtl,
  onDone,
}: {
  flip: Flip
  comicId: number
  sizes: Record<number, { w: number; h: number }>
  vp: { w: number; h: number }
  rtl: boolean
  onDone: () => void
}) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 900) // safety net if animationend never fires
    return () => window.clearTimeout(t)
  }, [onDone])

  const fromSize = sizes[flip.from]
  const toSize = sizes[flip.to] ?? fromSize
  if (!fromSize) return null
  const rect = (f: Fit): CSSProperties => ({ left: f.offX, top: f.offY, width: f.w, height: f.h })
  const fromFit = fitPage(fromSize.w, fromSize.h, vp.w, vp.h)
  const toFit = fitPage(toSize.w, toSize.h, vp.w, vp.h)
  const forward = flip.dir === 1
  const leafVars = {
    transformOrigin: rtl ? 'right center' : 'left center',
    '--turn': rtl ? '95deg' : '-95deg',
    '--shade-dir': rtl ? 'to right' : 'to left',
  } as CSSProperties

  return (
    <div className="flip-layer">
      {forward ? (
        <>
          <div className="flip-under shade-out" style={rect(toFit)} />
          <div className="flip-leaf out" style={{ ...rect(fromFit), ...leafVars }} onAnimationEnd={onDone}>
            <img src={api.pageUrl(comicId, flip.from)} alt="" draggable={false} />
          </div>
        </>
      ) : (
        <>
          <div className="flip-under" style={rect(fromFit)}>
            <img src={api.pageUrl(comicId, flip.from)} alt="" draggable={false} />
            <div className="flip-under shade-in" style={{ inset: 0 }} />
          </div>
          <div className="flip-leaf in" style={{ ...rect(toFit), ...leafVars }} onAnimationEnd={onDone}>
            <img src={api.pageUrl(comicId, flip.to)} alt="" draggable={false} />
          </div>
        </>
      )}
    </div>
  )
}
