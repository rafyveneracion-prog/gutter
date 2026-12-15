import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, type Box, type BubbleData, type Comic, type PageBubbles } from '../api'
import { appHeight } from '../viewport'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'
import { useSettings } from '../settings'
import { latestProgress, loadBookmarks, saveProgress, setBookmark } from '../sync'
import { useReachable } from '../useConnection'
import BookmarkSheet from './BookmarkSheet'
import BubbleEditor from './BubbleEditor'
import { cachedCutout, makeCutout } from './cutout'
import { BubblePop, PageFlip, type Flip } from './Effects'
import { bounds, bubbleCrop, bubblePop, clampView, fitPage, fullPageView, groupBubbles, type View } from './geometry'

const DOUBLE_TAP_MS = 280

const LAST = 1_000_000 // "last step of the page", clamped when used

type Size = { w: number; h: number }

interface Gesture {
  startX: number
  startY: number
  t: number
  view0: View
  moved: boolean
  multi: boolean
  pinchDist?: number
  pinchMid?: { x: number; y: number }
  holdTimer?: number
  held?: boolean
  multiT?: number // when the second finger touched
  multiMoved?: boolean // fingers spread, pinched or slid (so not a two-finger tap)
}

const HOLD_MS = 500
const TWO_FINGER_TAP_MS = 350

export default function Reader() {
  const comicId = Number(useParams().id)
  const navigate = useNavigate()
  const toast = useToast()
  const { settings, loaded: settingsLoaded } = useSettings()

  const [comic, setComic] = useState<Comic | null>(null)
  const [bubbles, setBubbles] = useState<BubbleData | null>(null)
  const [page, setPage] = useState(0)
  const [step, setStep] = useState(0)
  const [bubbleMode, setBubbleMode] = useState(false)
  const [ui, setUi] = useState(true)
  const [editing, setEditing] = useState(false)
  const [atEnd, setAtEnd] = useState(false)
  const [sizes, setSizes] = useState<Record<number, Size>>({})
  const [vp, setVp] = useState({ w: window.innerWidth, h: appHeight() })
  const [manual, setManual] = useState<View | null>(null) // pinch/pan override
  const [gesturing, setGesturing] = useState(false)
  const [flip, setFlip] = useState<Flip | null>(null)
  const endFlip = useCallback(() => setFlip(null), [])
  const [, setCutoutsReady] = useState(0)
  const reachable = useReachable()
  const [marks, setMarks] = useState<number[]>([]) // bookmarked pages
  const [showMarks, setShowMarks] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadBookmarks(comicId).then((m) => !cancelled && setMarks(m))
    return () => {
      cancelled = true
    }
  }, [comicId])

  const surfaceRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<Gesture | null>(null)

  // ---------- loading (only when the comic changes) ----------
  const toastRef = useRef(toast)
  toastRef.current = toast
  useEffect(() => {
    let cancelled = false
    Promise.all([api.comic(comicId), api.bubbles(comicId)])
      .then(([c, b]) => {
        if (cancelled) return
        setComic(c)
        setBubbles(b)
        const p = latestProgress(c) // the newer of this device's and the server's
        if (p && !p.finished) {
          setPage(Math.min(p.page, c.page_count - 1))
          setStep(p.step)
        }
      })
      .catch((e) => toastRef.current.show({ text: `Could not open comic: ${(e as Error).message}`, error: true }))
    return () => {
      cancelled = true
    }
  }, [comicId])

  const startedBubbleMode = useRef(false)
  useEffect(() => {
    if (settingsLoaded && !startedBubbleMode.current) {
      startedBubbleMode.current = true
      setBubbleMode(settings.bubble_mode_default)
    }
  }, [settingsLoaded, settings.bubble_mode_default])

  const reloadBubbles = useCallback(() => api.bubbles(comicId).then(setBubbles).catch(() => {}), [comicId])

  // Keep pulling bubbles while the AI is still working through the comic.
  const analyzing = bubbles?.status === 'pending' || bubbles?.status === 'processing'
  useEffect(() => {
    if (!analyzing) return
    const t = window.setInterval(reloadBubbles, 4000)
    return () => window.clearInterval(t)
  }, [analyzing, reloadBubbles])

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: appHeight() })
    window.addEventListener('resize', onResize)
    // any space a phone leaves around the app is black while reading, like the reader
    document.documentElement.classList.add('in-reader')
    return () => {
      window.removeEventListener('resize', onResize)
      document.documentElement.classList.remove('in-reader')
    }
  }, [])

  // Preload neighbours and learn their sizes so page turns are instant.
  const total = comic?.page_count ?? 0
  useEffect(() => {
    if (!total) return
    for (const p of [page, page + 1, page + 2, page - 1]) {
      if (p < 0 || p >= total || sizes[p]) continue
      const img = new Image()
      img.onload = () => {
        setSizes((s) => ({ ...s, [p]: { w: img.naturalWidth, h: img.naturalHeight } }))
        // warm up decoding so the page (and its flip) doesn't stall when turned to
        img.decode?.().catch(() => {})
      }
      img.src = api.pageUrl(comicId, p)
    }
  }, [page, total, comicId, sizes])

  // ---------- steps (bubbles) ----------
  const direction = comic?.direction || settings.default_direction
  const rtl = direction === 'rtl'
  const pageData = bubbles?.pages[String(page)]
  const pageBoxes: Box[] = useMemo(() => pageData?.boxes ?? [], [pageData])
  // Each step pops out one group of joined/touching bubbles, read as one.
  const groups = useMemo(() => groupBubbles(pageBoxes), [pageBoxes])
  const steps: (Box[] | null)[] = !bubbleMode
    ? [null]
    : groups.length === 0
      ? [null]
      : settings.bubble_show_full_page
        ? [null, ...groups]
        : groups
  const stepIdx = Math.min(step, steps.length - 1)
  const focus = steps[stepIdx]

  // ---------- view ----------
  const size = sizes[page]
  const fit = size ? fitPage(size.w, size.h, vp.w, vp.h) : null
  const view: View | null = manual ?? (fit ? fullPageView(fit) : null)
  // The page stays put; the focused bubbles pop out on top of it, enlarged.
  // Pinch-zooming the page hides the pop-out until the next step.
  const focusBox = focus ? bounds(focus) : null
  const pop = fit && view && focusBox && !manual ? bubblePop(focusBox, fit, view, vp.w, vp.h, settings.bubble_max_zoom) : null
  const popCutout =
    focus && focusBox && size ? cachedCutout(api.pageUrl(comicId, page), bubbleCrop(focusBox, size.w / size.h), focus, pageBoxes) : undefined

  // Cut the bubble groups of this page (and the next) out along their outlines, ahead of time.
  // One shape per idle moment, never during a page flip, so turning pages
  // and stepping through bubbles stay smooth on phones.
  useEffect(() => {
    if (!bubbleMode || !bubbles || flip) return
    let cancelled = false
    const idle = () =>
      new Promise<void>((resolve) =>
        'requestIdleCallback' in window ? requestIdleCallback(() => resolve(), { timeout: 200 }) : setTimeout(resolve, 16),
      )
    ;(async () => {
      for (const p of [page, page + 1]) {
        const sz = sizes[p]
        const boxes = bubbles.pages[String(p)]?.boxes ?? []
        if (!sz) continue
        const url = api.pageUrl(comicId, p)
        const pageGroups = p === page ? groups : groupBubbles(boxes)
        // the group on screen first
        const ordered = p === page && focus ? [focus, ...pageGroups.filter((g) => g !== focus)] : pageGroups
        for (const g of ordered) {
          if (cancelled) return
          const crop = bubbleCrop(bounds(g), sz.w / sz.h)
          if (cachedCutout(url, crop, g, boxes) !== undefined) continue
          await idle()
          if (cancelled) return
          await makeCutout(url, crop, g, boxes)
          if (!cancelled && p === page) setCutoutsReady((n) => n + 1)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bubbleMode, bubbles, page, sizes, comicId, focus, groups, flip])

  // ---------- progress ----------
  useEffect(() => {
    if (!comic) return
    const t = window.setTimeout(() => saveProgress(comicId, page, stepIdx), 500)
    return () => window.clearTimeout(t)
  }, [comic, comicId, page, stepIdx])

  // ---------- navigation ----------
  const goPage = (p: number, st = 0) => {
    if (p < 0) return toast.show({ text: 'This is the first page' }, 1500)
    if (p >= total) {
      setAtEnd(true)
      return
    }
    // every turn to a neighbouring page flips, including after a page's last bubble
    if (settings.page_flip && Math.abs(p - page) === 1 && sizes[page])
      setFlip({ id: performance.now(), from: page, to: p, dir: p > page ? 1 : -1 })
    setPage(p)
    setStep(st)
    setManual(null)
  }

  const next = () => {
    setUi(false)
    if (atEnd) return
    if (bubbleMode && stepIdx < steps.length - 1) {
      setStep(stepIdx + 1)
      setManual(null)
    } else goPage(page + 1, 0)
  }

  const prev = () => {
    setUi(false)
    if (atEnd) return setAtEnd(false)
    if (bubbleMode && stepIdx > 0) {
      setStep(stepIdx - 1)
      setManual(null)
    } else goPage(page - 1, bubbleMode ? LAST : 0)
  }

  // Swipe up: starts bubble zoom at the page's first bubble when it's off;
  // in bubble zoom it moves on to the next bubble (or page).
  const swipeUp = () => {
    if (!bubbleMode && !atEnd && groups.length > 0) {
      setUi(false)
      setBubbleMode(true)
      setStep(settings.bubble_show_full_page ? 1 : 0)
      setManual(null)
      return
    }
    next()
  }

  const toggleBubbleMode = () => {
    const on = !bubbleMode
    setBubbleMode(on)
    setStep(0)
    setManual(null)
    if (on && bubbles) {
      if (bubbles.status === 'unavailable' || bubbles.status === 'off')
        toast.show({ text: 'Bubbles haven’t been detected for this comic. Use ✏️ to mark them by hand, or turn on the bubble AI in Settings.' }, 6000)
      else if (analyzing && pageBoxes.length === 0)
        toast.show({ text: `Still finding bubbles (${bubbles.done_pages}/${bubbles.page_count} pages)…` })
    }
  }

  const marked = marks.includes(page)
  const toggleBookmark = () => {
    setMarks(setBookmark(comicId, page, !marked, marks))
    toast.show({ text: marked ? `Bookmark removed from page ${page + 1}` : `Page ${page + 1} bookmarked` }, 1500)
  }

  const toggleDirection = async () => {
    if (!comic) return
    let updated: Comic
    try {
      updated = await api.updateComic(comic.id, { direction: rtl ? 'ltr' : 'rtl' })
    } catch (e) {
      return toast.show({ text: `Couldn’t change the direction: ${(e as Error).message}`, error: true })
    }
    setComic(updated)
    reloadBubbles()
    toast.show({ text: updated.direction === 'rtl' ? 'Reading right to left (manga)' : 'Reading left to right' }, 2000)
  }

  const tap = (clientX: number) => {
    const r = clientX / vp.w
    if (r < 0.3) (rtl ? next : prev)()
    else if (r > 0.7) (rtl ? prev : next)()
    else setUi((u) => !u)
  }

  /** Index of the bubble under a screen point on the current page, or -1. */
  const bubbleAt = (clientX: number, clientY: number) => {
    if (!fit || !view) return -1
    const nx = (clientX - view.x) / (view.s * fit.w)
    const ny = (clientY - view.y) / (view.s * fit.h)
    const m = 0.015
    let best = -1
    let area = Infinity
    pageBoxes.forEach((b, i) => {
      if (nx >= b.x - m && nx <= b.x + b.w + m && ny >= b.y - m && ny <= b.y + b.h + m && b.w * b.h < area) {
        best = i
        area = b.w * b.h
      }
    })
    return best
  }

  // Double-tap: on a bubble → bubble zoom starting at that bubble;
  // while a bubble is popped out (or nothing is hit) → leave bubble zoom;
  // on plain page → zoom in / back out.
  const doubleTap = (clientX: number, clientY: number) => {
    const hit = bubbleAt(clientX, clientY)
    setUi(false)
    if (bubbleMode && (focus || hit < 0)) {
      setBubbleMode(false)
      setStep(0)
      setManual(null)
      return
    }
    if (hit >= 0) {
      setBubbleMode(true)
      const group = Math.max(0, groups.findIndex((g) => g.includes(pageBoxes[hit])))
      setStep(group + (settings.bubble_show_full_page ? 1 : 0))
      setManual(null)
      return
    }
    if (manual && manual.s > 1.02) return setManual(null)
    if (!fit || !view) return
    const s = 2.5
    const px = (clientX - view.x) / view.s
    const py = (clientY - view.y) / view.s
    setManual(clampView({ s, x: clientX - px * s, y: clientY - py * s }, fit, vp.w, vp.h))
  }

  // Press and hold a bubble in bubble zoom: "read this one next". Saved as a
  // hand-fixed order for the page, so it sticks (and the AI won't undo it).
  const makeNext = async (clientX: number, clientY: number) => {
    const hit = bubbleAt(clientX, clientY)
    if (hit < 0) return
    const gi = groups.findIndex((g) => g.includes(pageBoxes[hit]))
    const cur = focus ? groups.indexOf(focus) : -1
    if (gi < 0) return
    if (gi === cur) return toast.show({ text: 'That’s the bubble you’re on' }, 1500)
    if (gi === cur + 1) return toast.show({ text: 'That bubble already comes next' }, 1500)
    navigator.vibrate?.(25)
    const order = groups.filter((_, i) => i !== gi)
    const curPos = cur < 0 ? -1 : order.indexOf(groups[cur])
    order.splice(curPos + 1, 0, groups[gi])
    try {
      const data = await api.saveBubbles(comicId, page, order.flat())
      setBubbles((b) => (b ? { ...b, pages: { ...b.pages, [String(page)]: { ...data, panels: b.pages[String(page)]?.panels } } } : b))
      if (cur >= 0) setStep(curPos + (settings.bubble_show_full_page ? 1 : 0))
      toast.show({ text: 'Got it — that bubble comes next' }, 1800)
    } catch (e) {
      toast.show({ text: `Couldn’t save the order: ${(e as Error).message}`, error: true })
    }
  }

  // Latest handlers for window-level listeners.
  const actions = useRef({ next, prev, tap, toggleBubbleMode, doubleTap, makeNext })
  actions.current = { next, prev, tap, toggleBubbleMode, doubleTap, makeNext }

  // A single tap waits a moment to see whether a second one follows.
  const lastTap = useRef<{ t: number; x: number; y: number; timer: number } | null>(null)
  useEffect(() => () => window.clearTimeout(lastTap.current?.timer), [])
  const handleTap = (x: number, y: number) => {
    const now = performance.now()
    const l = lastTap.current
    if (l && now - l.t < DOUBLE_TAP_MS + 60 && Math.hypot(x - l.x, y - l.y) < 40) {
      window.clearTimeout(l.timer)
      lastTap.current = null
      actions.current.doubleTap(x, y)
      return
    }
    const timer = window.setTimeout(() => {
      lastTap.current = null
      actions.current.tap(x)
    }, DOUBLE_TAP_MS)
    lastTap.current = { t: now, x, y, timer }
  }

  // ---------- keyboard ----------
  useEffect(() => {
    if (editing) return
    const onKey = (e: KeyboardEvent) => {
      const a = actions.current
      switch (e.key) {
        case 'ArrowRight':
          return rtl ? a.prev() : a.next()
        case 'ArrowLeft':
          return rtl ? a.next() : a.prev()
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
          e.preventDefault()
          return a.next()
        case 'ArrowUp':
        case 'PageUp':
          e.preventDefault()
          return a.prev()
        case 'b':
          return a.toggleBubbleMode()
        case 'Escape':
          return navigate('/')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [rtl, editing, navigate])

  // ---------- mouse wheel / trackpad ----------
  const viewRef = useRef<{ view: View | null; fit: typeof fit }>({ view, fit })
  viewRef.current = { view, fit }
  useEffect(() => {
    const el = surfaceRef.current
    if (!el) return
    let last = 0
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { view: v, fit: f } = viewRef.current
      if (e.ctrlKey && v && f) {
        // pinch-zoom on trackpads / ctrl+wheel: zoom around the cursor
        const s = Math.min(8, Math.max(1, v.s * Math.exp(-e.deltaY * 0.01)))
        const px = (e.clientX - v.x) / v.s
        const py = (e.clientY - v.y) / v.s
        setManual(clampView({ s, x: e.clientX - px * s, y: e.clientY - py * s }, f, window.innerWidth, appHeight()))
        return
      }
      const now = performance.now()
      const fresh = now - last > 200 // one step per scroll gesture
      last = now
      if (!fresh) return
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      if (Math.abs(d) < 2) return
      d > 0 ? actions.current.next() : actions.current.prev()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [comic])

  // ---------- touch / mouse gestures ----------
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // pointer already gone; nothing to capture
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 1) {
      const g: Gesture = { startX: e.clientX, startY: e.clientY, t: performance.now(), view0: view ?? { s: 1, x: 0, y: 0 }, moved: false, multi: false }
      gesture.current = g
      // press and hold a bubble (in bubble zoom): it comes next
      if (bubbleMode) {
        const x = e.clientX
        const y = e.clientY
        g.holdTimer = window.setTimeout(() => {
          if (gesture.current !== g || g.moved || g.multi) return
          g.held = true
          actions.current.makeNext(x, y)
        }, HOLD_MS)
      }
    } else if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      window.clearTimeout(gesture.current.holdTimer)
      gesture.current.multi = true
      gesture.current.multiT = performance.now()
      gesture.current.multiMoved = gesture.current.moved
      if (!view) return
      gesture.current.pinchDist = Math.hypot(a.x - b.x, a.y - b.y)
      gesture.current.pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      gesture.current.view0 = view
      setGesturing(true)
    }
  }

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g || !pointers.current.has(e.pointerId) || !fit) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2 && g.pinchDist && g.pinchMid) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      if (Math.abs(d - g.pinchDist) > 16 || Math.hypot(mid.x - g.pinchMid.x, mid.y - g.pinchMid.y) > 16) g.multiMoved = true
      if (!g.multiMoved) return // could still be a two-finger tap: don't nudge the zoom
      const s = Math.min(8, Math.max(1, (g.view0.s * d) / g.pinchDist))
      const px = (g.pinchMid.x - g.view0.x) / g.view0.s
      const py = (g.pinchMid.y - g.view0.y) / g.view0.s
      setManual(clampView({ s, x: mid.x - px * s, y: mid.y - py * s }, fit, vp.w, vp.h))
      return
    }
    if (g.multi) return
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    if (Math.hypot(dx, dy) > 8) {
      g.moved = true
      window.clearTimeout(g.holdTimer)
    }
    if (g.moved && manual && manual.s > 1.02) {
      setGesturing(true)
      setManual(clampView({ s: g.view0.s, x: g.view0.x + dx, y: g.view0.y + dy }, fit, vp.w, vp.h))
    }
  }

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    if (!g || pointers.current.size > 0) return
    gesture.current = null
    setGesturing(false)
    window.clearTimeout(g.holdTimer)
    if (g.held) return // the press-and-hold already did its thing
    if (g.multi) {
      // two-finger tap anywhere: show or hide the options
      if (!g.multiMoved && g.multiT && performance.now() - g.multiT < TWO_FINGER_TAP_MS) return setUi((u) => !u)
      if (manual && manual.s <= 1.02) setManual(null)
      return
    }
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    if (!g.moved) return handleTap(e.clientX, e.clientY)
    if (manual && manual.s > 1.02) return // that was a pan
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 40) return
    if (Math.abs(dy) > Math.abs(dx)) {
      if (dy < 0) swipeUp()
      else prev()
    } else {
      const forward = rtl ? dx > 0 : dx < 0
      if (forward) next()
      else prev()
    }
  }

  const onPointerCancel = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size === 0) {
      window.clearTimeout(gesture.current?.holdTimer)
      gesture.current = null
      setGesturing(false)
    }
  }

  // ---------- editor callbacks ----------
  const onEditorSaved = (data: PageBubbles) => {
    setBubbles((b) => (b ? { ...b, pages: { ...b.pages, [String(page)]: data } } : b))
    setStep(0)
    setEditing(false)
  }
  const onEditorReset = (data: PageBubbles) => {
    onEditorSaved(data)
    window.setTimeout(reloadBubbles, 4000) // the AI re-checks this page in the background
  }

  if (!comic) return <div className="reader" />

  const bubbleNumber = focus ? groups.indexOf(focus) + 1 : 0

  return (
    <div className="reader">
      <div
        ref={surfaceRef}
        className="reader-surface"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {fit && view ? (
          <div
            className={`stage${gesturing ? '' : ' animate'}`}
            style={{ width: fit.w, height: fit.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
          >
            <img src={api.pageUrl(comicId, page)} alt={`Page ${page + 1}`} draggable={false} />
          </div>
        ) : (
          <div className="reader-hint">Loading page…</div>
        )}
        {flip && <PageFlip key={flip.id} flip={flip} comicId={comicId} sizes={sizes} vp={vp} rtl={rtl} onDone={endFlip} />}
        {pop && fit && !flip && (
          <BubblePop key={`${page}-${stepIdx}`} pop={pop} fit={fit} pageUrl={api.pageUrl(comicId, page)} cutout={popCutout} />
        )}
        {marked && !flip && <span className="page-ribbon" aria-label="Bookmarked page" />}
      </div>

      <div className={`reader-bar top${ui ? '' : ' hidden'}`}>
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back">
          <Icon name="back" />
        </button>
        <div className="title">{comic.title}</div>
        {!reachable && <span className="status-chip">Offline</span>}
        {reachable && analyzing && bubbles && (
          <span className="status-chip">
            Finding bubbles {bubbles.done_pages}/{bubbles.page_count}
          </span>
        )}
        <button className="dir-btn" onClick={toggleDirection} title="Reading direction">
          {rtl ? '← RTL' : 'LTR →'}
        </button>
        <button
          className={`icon-btn${marked ? ' marked' : ''}`}
          onClick={toggleBookmark}
          title={marked ? 'Remove bookmark' : 'Bookmark this page'}
          aria-pressed={marked}
        >
          <Icon name="bookmark" filled={marked} />
        </button>
        <button className="icon-btn" onClick={() => setEditing(true)} title="Fix bubbles on this page">
          <Icon name="edit" />
        </button>
        <button className={`icon-btn${bubbleMode ? ' on' : ''}`} onClick={toggleBubbleMode} title="Bubble mode (B)">
          <Icon name="bubble" />
        </button>
      </div>

      <div className={`reader-bar bottom${ui ? '' : ' hidden'}`}>
        <button className="icon-btn" onClick={() => goPage(rtl ? page + 1 : page - 1)} aria-label="Page left">
          <Icon name="left" />
        </button>
        <input
          className="scrubber"
          type="range"
          min={0}
          max={Math.max(total - 1, 0)}
          value={page}
          dir={rtl ? 'rtl' : 'ltr'}
          onChange={(e) => goPage(Number(e.target.value))}
        />
        <button className="icon-btn" onClick={() => goPage(rtl ? page - 1 : page + 1)} aria-label="Page right">
          <Icon name="right" />
        </button>
        <span className="page-count">
          {page + 1} / {total}
        </span>
        <button className="icon-btn" onClick={() => setShowMarks(true)} title="Bookmarks" aria-label={`Bookmarks (${marks.length})`}>
          <Icon name="bookmarks" />
          {marks.length > 0 && <span className="count-dot">{marks.length}</span>}
        </button>
        {bubbleMode && (
          <div className="bubble-count">
            {focus ? `Bubble ${bubbleNumber} of ${groups.length}` : groups.length ? `Full page · ${groups.length} bubbles` : 'No bubbles on this page'}
          </div>
        )}
      </div>

      {atEnd && (
        <div className="end-card">
          <div>
            <h2>You finished {comic.title}</h2>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
              <button className="btn" onClick={() => (setAtEnd(false), goPage(0))}>
                Read again
              </button>
              <button className="btn primary" onClick={() => navigate('/')}>
                Back to library
              </button>
            </div>
          </div>
        </div>
      )}

      {showMarks && (
        <BookmarkSheet
          comicId={comicId}
          pages={marks}
          current={page}
          onClose={() => setShowMarks(false)}
          onGo={(p) => {
            setShowMarks(false)
            setAtEnd(false)
            goPage(p, 0)
          }}
          onRemove={(p) => setMarks(setBookmark(comicId, p, false, marks))}
          onAddCurrent={() => setMarks(setBookmark(comicId, page, true, marks))}
        />
      )}

      {editing && (
        <BubbleEditor
          comicId={comicId}
          page={page}
          direction={direction}
          initial={pageBoxes}
          panels={bubbles?.pages[String(page)]?.panels}
          candidates={bubbles?.pages[String(page)]?.candidates}
          edited={!!bubbles?.pages[String(page)]?.edited}
          onCancel={() => setEditing(false)}
          onSaved={onEditorSaved}
          onReset={onEditorReset}
        />
      )}
    </div>
  )
}
