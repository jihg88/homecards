import { useEffect, useRef, useState } from 'react'

interface Props {
  src: string
  onClose: () => void
}

interface Point { x: number; y: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** 大图预览：双指捏合/滚轮缩放，拖动平移，双击复位 */
export default function Lightbox({ src, onClose }: Props) {
  const [scale, setScale] = useState(1)
  const [pos, setPos] = useState<Point>({ x: 0, y: 0 })
  const pointers = useRef<Map<number, Point>>(new Map())
  const gesture = useRef<{ startDist: number; startScale: number; center: Point; startPos: Point } | null>(null)
  const drag = useRef<{ start: Point; startPos: Point } | null>(null)
  const lastTap = useRef(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const reset = () => { setScale(1); setPos({ x: 0, y: 0 }) }

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const next = clamp(scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 1, 8)
    setScale(next)
    if (next === 1) setPos({ x: 0, y: 0 })
  }

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = {
        startDist: dist(a, b),
        startScale: scale,
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        startPos: pos,
      }
      drag.current = null
    } else if (pointers.current.size === 1) {
      drag.current = { start: { x: e.clientX, y: e.clientY }, startPos: pos }
    }
  }

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      const next = clamp(gesture.current.startScale * (dist(a, b) / gesture.current.startDist), 1, 8)
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      setScale(next)
      setPos({
        x: gesture.current.startPos.x + (center.x - gesture.current.center.x),
        y: gesture.current.startPos.y + (center.y - gesture.current.center.y),
      })
    } else if (drag.current && scale > 1) {
      setPos({
        x: drag.current.startPos.x + (e.clientX - drag.current.start.x),
        y: drag.current.startPos.y + (e.clientY - drag.current.start.y),
      })
    }
  }

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) gesture.current = null
    if (pointers.current.size === 0) drag.current = null
  }

  const onDoubleClick = () => {
    const now = Date.now()
    if (now - lastTap.current < 300) reset()
    lastTap.current = now
  }

  return (
    <div className="lb-stage" onWheel={onWheel}>
      <img
        className="lb-img"
        src={src}
        alt="大图预览"
        draggable={false}
        style={{ transform: `translate(-50%, -50%) translate(${pos.x}px, ${pos.y}px) scale(${scale})` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDoubleClick}
      />
      <div className="lb-tools">
        <button title="放大" onClick={() => setScale((s) => clamp(s * 1.3, 1, 8))}>＋</button>
        <button title="缩小" onClick={() => setScale((s) => clamp(s / 1.3, 1, 8))}>－</button>
        <button title="复位" onClick={reset}>⟲</button>
        <button title="关闭" onClick={onClose}>✕</button>
      </div>
      <div className="lb-hint">双指捏合 / 滚轮缩放 · 放大后拖动查看局部 · 双击复位 · Esc 关闭</div>
    </div>
  )
}
