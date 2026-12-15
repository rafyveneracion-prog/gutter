import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { api, type Box, type Direction, type PageBubbles } from '../api'
import Icon from '../components/Icon'
import { useToast } from '../components/Toasts'
import { orderBubbles, toBoxes } from './geometry'

interface Props {
  comicId: number
  page: number
  direction: Direction
  initial: Box[]
  panels?: number[][]
  edited: boolean
  onCancel: () => void
  onSaved: (data: PageBubbles) => void
  onReset: (data: PageBubbles) => void
}

type Mode = 'select' | 'draw' | 'order'

type Drag =
  | { kind: 'move' | 'resize'; i: number; sx: number; sy: number; orig: Box }
  | { kind: 'draw'; sx: number; sy: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

const HINTS: Record<Mode, string> = {
  select: 'Tap a box to select it. Drag to move it, or drag the yellow dot to resize. Use ◀ ▶ to change its number.',
  draw: 'Drag on the page to draw a box around a missing bubble.',
  order: 'Tap the bubbles in the order they should be read.',
}

export default function BubbleEditor({ comicId, page, direction, initial, panels, edited, onCancel, onSaved, onReset }: Props) {
  const toast = useToast()
  const [boxes, setBoxes] = useState<Box[]>(initial)
  const [sel, setSel] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>('select')
  const [tapped, setTapped] = useState<number[]>([])
  const [draft, setDraft] = useState<Box | null>(null)
  const [busy, setBusy] = useState(false)
  const pageRef = useRef<HTMLDivElement>(null)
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

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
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
    if (mode === 'draw') {
      drag.current = { kind: 'draw', sx: p.x, sy: p.y }
      setDraft({ x: p.x, y: p.y, w: 0, h: 0 })
      return
    }
    if (i === null) return setSel(null)
    setSel(i)
    drag.current = { kind: target.dataset.handle ? 'resize' : 'move', i, sx: p.x, sy: p.y, orig: boxes[i] }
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
    if (d?.kind === 'draw' && draft) {
      if (draft.w > 0.01 && draft.h > 0.01) {
        setBoxes((bs) => [...bs, draft])
        setSel(boxes.length)
      }
      setDraft(null)
    }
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
          style={{ cursor: mode === 'draw' ? 'crosshair' : undefined }}
        >
          <img src={api.pageUrl(comicId, page)} alt="" draggable={false} />
          {boxes.map((b, i) => (
            <div
              key={i}
              data-i={i}
              className={[
                'ebox',
                sel === i && 'sel',
                mode === 'order' && (tapped.includes(i) ? 'tapped' : 'dim'),
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
            >
              <span className="num">{numberFor(i)}</span>
              {sel === i && mode === 'select' && <span className="handle" data-i={i} data-handle="1" />}
            </div>
          ))}
          {draft && (
            <div
              className="draft"
              style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }}
            />
          )}
        </div>
      </div>

      <div className="editor-tools">
        <div className="editor-hint">
          {HINTS[mode]} {boxes.length === 0 && mode !== 'draw' && 'No bubbles yet. Choose “Add box” to draw some.'}
        </div>
        <button className={`btn${mode === 'select' ? ' on' : ''}`} onClick={() => switchMode('select')}>
          <Icon name="cursor" size={18} /> Select
        </button>
        <button className={`btn${mode === 'draw' ? ' on' : ''}`} onClick={() => switchMode('draw')}>
          <Icon name="draw" size={18} /> Add box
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
        {sel !== null && mode === 'select' && (
          <>
            <button className="btn" onClick={() => move(-1)} disabled={sel === 0} title="Read earlier">
              <Icon name="left" size={18} /> Earlier
            </button>
            <button className="btn" onClick={() => move(1)} disabled={sel === boxes.length - 1} title="Read later">
              Later <Icon name="right" size={18} />
            </button>
            <button className="btn danger" onClick={remove}>
              <Icon name="trash" size={18} /> Delete
            </button>
          </>
        )}
      </div>
    </div>
  )
}
