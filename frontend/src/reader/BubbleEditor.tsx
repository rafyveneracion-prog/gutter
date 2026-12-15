import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { api, type Box, type Direction, type PageBubbles } from '../api'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'
import { bubbleAt } from './findBubble'
import { iou, orderBubbles, toBoxes } from './geometry'

interface Props {
  comicId: number
  page: number
  direction: Direction
  initial: Box[]
  panels?: number[][]
  candidates?: Box[] // every AI guess, surest first (phone-only version)
  edited: boolean
  onCancel: () => void
  onSaved: (data: PageBubbles) => void
  onReset: (data: PageBubbles) => void
}

type Mode = 'select' | 'add' | 'order'

type Drag =
  | { kind: 'move' | 'resize'; i: number; sx: number; sy: number; orig: Box; moved: boolean }
  | { kind: 'draw'; sx: number; sy: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const contains = (b: Box, p: { x: number; y: number }) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h

const HINTS: Record<Mode, string> = {
  select: 'Tap a bubble to delete it or read it earlier or later. Drag a box to move it, or its yellow dot to resize it.',
  add: 'Tap a bubble the AI missed to add it. If it isn’t found, drag to draw a box around it.',
  order: 'Tap the bubbles in the order they should be read.',
}

export default function BubbleEditor({ comicId, page, direction, initial, panels, candidates, edited, onCancel, onSaved, onReset }: Props) {
  const toast = useToast()
  const [boxes, setBoxes] = useState<Box[]>(initial)
  const [sel, setSel] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>('select')
  const [tapped, setTapped] = useState<number[]>([])
  const [draft, setDraft] = useState<Box | null>(null)
  const [busy, setBusy] = useState(false)
  const pageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const drag = useRef<Drag | null>(null)

  const toNorm = (e: { clientX: number; clientY: number }) => {
    const r = pageRef.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }
  }

  const switchMode = (m: Mode) => {
    setMode(m)
    setTapped([])
    setSel(null)
  }

  const applyOrder = (order: number[]) => {
    const rest = boxes.map((_, i) => i).filter((i) => !order.includes(i))
    setBoxes([...order, ...rest].map((i) => boxes[i]))
    setTapped([])
    setMode('select')
  }

  /** Add a bubble where the reading-order rules would put it among the others. */
  const insert = (nb: Box) => {
    const auto = orderBubbles([...boxes, nb], toBoxes(panels), direction)
    let at = 0
    for (let j = auto.indexOf(nb) - 1; j >= 0; j--) {
      const q = boxes.indexOf(auto[j])
      if (q >= 0) {
        at = q + 1
        break
      }
    }
    setBoxes([...boxes.slice(0, at), nb, ...boxes.slice(at)])
    setSel(at)
  }

  /** Tap-to-add: the AI's own less-sure guesses first, then the bubble's outline in the picture. */
  const addAt = (p: { x: number; y: number }) => {
    const free = (b: Box) => !boxes.some((o) => iou(o, b) > 0.3)
    const guess = candidates?.find((c) => contains(c, p) && c.w * c.h < 0.25 && free(c))
    const found = guess ?? (imgRef.current ? bubbleAt(imgRef.current, p) : null)
    if (!found) {
      toast.show({ text: 'Couldn’t find a bubble there. Drag to draw a box around it instead.' }, 3500)
      return
    }
    const same = boxes.findIndex((o) => iou(o, found) > 0.6)
    if (same >= 0) {
      setSel(same)
      toast.show({ text: `That’s already bubble ${same + 1}.` }, 2000)
      return
    }
    insert({ x: found.x, y: found.y, w: found.w, h: found.h })
  }

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.closest('.ebox-menu')) return
    const p = toNorm(e)
    const boxEl = target.closest<HTMLElement>('[data-i]')
    const i = boxEl ? Number(boxEl.dataset.i) : null

    if (mode === 'order') {
      if (i !== null && !tapped.includes(i)) {
        const order = [...tapped, i]
        if (order.length === boxes.length) applyOrder(order)
        else setTapped(order)
      }
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (i === null) {
      if (mode === 'add') drag.current = { kind: 'draw', sx: p.x, sy: p.y }
      else setSel(null)
      return
    }
    setSel(i)
    drag.current = { kind: target.dataset.handle ? 'resize' : 'move', i, sx: p.x, sy: p.y, orig: boxes[i], moved: false }
  }

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const p = toNorm(e)
    if (d.kind === 'draw') {
      setDraft({ x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(p.x - d.sx), h: Math.abs(p.y - d.sy) })
      return
    }
    const dx = p.x - d.sx
    const dy = p.y - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 0.006) return // a tap, not a drag
    d.moved = true
    const o = d.orig
    const nb =
      d.kind === 'move'
        ? { ...o, x: clamp(o.x + dx, 0, 1 - o.w), y: clamp(o.y + dy, 0, 1 - o.h) }
        : { ...o, w: clamp(o.w + dx, 0.01, 1 - o.x), h: clamp(o.h + dy, 0.01, 1 - o.y) }
    setBoxes((bs) => bs.map((b, j) => (j === d.i ? nb : b)))
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.kind !== 'draw') return
    if (draft && draft.w > 0.015 && draft.h > 0.01) insert(draft)
    else addAt({ x: d.sx, y: d.sy }) // a tap
    setDraft(null)
  }

  const move = (delta: -1 | 1) => {
    if (sel === null) return
    const j = sel + delta
    if (j < 0 || j >= boxes.length) return
    const bs = [...boxes]
    ;[bs[sel], bs[j]] = [bs[j], bs[sel]]
    setBoxes(bs)
    setSel(j)
  }

  const remove = () => {
    if (sel === null) return
    setBoxes(boxes.filter((_, i) => i !== sel))
    setSel(null)
  }

  const save = async () => {
    setBusy(true)
    try {
      onSaved(await api.saveBubbles(comicId, page, boxes))
      toast.show({ text: 'Bubbles saved for this page' }, 2000)
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    if (!confirm('Throw away your fixes on this page and use the AI result again?')) return
    setBusy(true)
    try {
      onReset(await api.resetBubbles(comicId, page))
    } catch (e) {
      toast.show({ text: (e as Error).message, error: true })
    } finally {
      setBusy(false)
    }
  }

  const numberFor = (i: number) => (mode === 'order' ? tapped.indexOf(i) + 1 || '' : i + 1)
  const selBox = sel !== null && mode !== 'order' ? boxes[sel] : null
  // keep the bubble's menu (about 300px wide) on the page
  const pageW = pageRef.current?.clientWidth ?? 0
  const menuX = (b: Box) => {
    const cx = (b.x + b.w / 2) * pageW
    const half = Math.min(150, pageW / 2)
    return `${pageW ? clamp(cx, half, pageW - half) : cx}px`
  }

  return (
    <div className="editor">
      <div className="editor-top">
        <button className="btn" onClick={onCancel}>
          <Icon name="close" size={18} /> Cancel
        </button>
        <div className="title">Fix bubbles · page {page + 1}</div>
        {edited && (
          <button className="btn" onClick={reset} disabled={busy} title="Use the AI result again">
            <Icon name="refresh" size={18} /> Reset
          </button>
        )}
        <button className="btn primary" onClick={save} disabled={busy}>
          <Icon name="check" size={18} /> Save
        </button>
      </div>

      <div className="editor-canvas">
        <div
          ref={pageRef}
          className="editor-page"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{ cursor: mode === 'add' ? 'crosshair' : undefined }}
        >
          <img ref={imgRef} src={api.pageUrl(comicId, page)} alt="" draggable={false} />
          {boxes.map((b, i) => (
            <div
              key={i}
              data-i={i}
              className={['ebox', sel === i && 'sel', mode === 'order' && (tapped.includes(i) ? 'tapped' : 'dim')].filter(Boolean).join(' ')}
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
            >
              <span className="num">{numberFor(i)}</span>
              {sel === i && mode !== 'order' && <span className="handle" data-i={i} data-handle="1" />}
            </div>
          ))}
          {draft && (
            <div
              className="draft"
              style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }}
            />
          )}
          {selBox && sel !== null && (
            <div
              className={`ebox-menu${selBox.y < 0.12 ? ' below' : ''}`}
              style={{
                left: menuX(selBox),
                top: `${(selBox.y < 0.12 ? selBox.y + selBox.h : selBox.y) * 100}%`,
              }}
            >
              <button onClick={() => move(-1)} disabled={sel === 0} aria-label="Read earlier">
                <Icon name="left" size={18} />
                <span>Earlier</span>
              </button>
              <span className="pos">
                {sel + 1} of {boxes.length}
              </span>
              <button onClick={() => move(1)} disabled={sel === boxes.length - 1} aria-label="Read later">
                <span>Later</span>
                <Icon name="right" size={18} />
              </button>
              <button className="del" onClick={remove} aria-label="Delete bubble">
                <Icon name="trash" size={18} />
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="editor-tools">
        <div className="editor-hint">
          {HINTS[mode]} {boxes.length === 0 && mode === 'select' && 'No bubbles yet. Choose “Add bubble” and tap them.'}
        </div>
        <button className={`btn${mode === 'select' ? ' on' : ''}`} onClick={() => switchMode('select')}>
          <Icon name="cursor" size={18} /> Select
        </button>
        <button className={`btn${mode === 'add' ? ' on' : ''}`} onClick={() => switchMode('add')}>
          <Icon name="plus" size={18} /> Add bubble
        </button>
        <button className={`btn${mode === 'order' ? ' on' : ''}`} onClick={() => switchMode('order')} disabled={boxes.length < 2}>
          <Icon name="tap" size={18} /> Tap order
        </button>
        {mode === 'order' && tapped.length > 0 && (
          <button className="btn" onClick={() => applyOrder(tapped)}>
            Apply order
          </button>
        )}
        <button
          className="btn"
          onClick={() => {
            setBoxes(orderBubbles(boxes, toBoxes(panels), direction))
            setSel(null)
          }}
          disabled={boxes.length < 2}
          title={`Re-sort ${direction === 'rtl' ? 'right to left' : 'left to right'}`}
        >
          <Icon name="sort" size={18} /> Auto-sort
        </button>
      </div>
    </div>
  )
}
