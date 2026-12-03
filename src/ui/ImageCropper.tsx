import { useRef, useState } from 'react'

interface Props {
  src: string
  onCrop: (dataUrl: string) => void
  onCancel: () => void
}

interface Box { x: number; y: number; w: number; h: number }
type Dir = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const HANDLES: { dir: Dir; label: string }[] = [
  { dir: 'nw', label: '↖' }, { dir: 'n', label: '↑' }, { dir: 'ne', label: '↗' },
  { dir: 'w', label: '←' }, { dir: 'e', label: '→' },
  { dir: 'sw', label: '↙' }, { dir: 's', label: '↓' }, { dir: 'se', label: '↘' },
]

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** 八方向拖拽裁剪：四边四角可自由拉伸，框内可整体移动 */
function drag(b: Box, dir: Dir, dx: number, dy: number): Box {
  const MIN = 8
  if (dir === 'move') {
    return { ...b, x: clamp(b.x + dx, 0, 100 - b.w), y: clamp(b.y + dy, 0, 100 - b.h) }
  }
  let { x, y, w, h } = b
  if (dir.includes('w')) { const nx = clamp(b.x + dx, 0, b.x + b.w - MIN); w = b.x + b.w - nx; x = nx }
  if (dir.includes('e')) w = clamp(b.w + dx, MIN, 100 - b.x)
  if (dir.includes('n')) { const ny = clamp(b.y + dy, 0, b.y + b.h - MIN); h = b.y + b.h - ny; y = ny }
  if (dir.includes('s')) h = clamp(b.h + dy, MIN, 100 - b.y)
  return { x, y, w, h }
}

export default function ImageCropper({ src, onCrop, onCancel }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const dragRef = useRef<{ dir: Dir; sx: number; sy: number; box: Box } | null>(null)
  const [box, setBox] = useState<Box>({ x: 8, y: 8, w: 84, h: 84 })

  const down = (e: React.PointerEvent) => {
    const dir = (e.target as HTMLElement).dataset.dir as Dir | undefined ?? 'move'
    dragRef.current = { dir, sx: e.clientX, sy: e.clientY, box: { ...box } }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    e.stopPropagation()
  }

  const move = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const dx = (e.clientX - d.sx) / rect.width * 100
    const dy = (e.clientY - d.sy) / rect.height * 100
    setBox(drag(d.box, d.dir, dx, dy))
  }

  const up = () => { dragRef.current = null }

  const crop = () => {
    const img = imgRef.current
    if (!img) return
    const sx = img.naturalWidth * box.x / 100
    const sy = img.naturalHeight * box.y / 100
    const sw = img.naturalWidth * box.w / 100
    const sh = img.naturalHeight * box.h / 100
    const scale = Math.min(1, 1600 / Math.max(sw, sh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(sw * scale))
    canvas.height = Math.max(1, Math.round(sh * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    onCrop(canvas.toDataURL('image/webp', 0.85))
  }

  return (
    <div className="overlay">
      <div className="modal" style={{ width: 560 }}>
        <div className="modal-head">裁剪图片<div className="spacer" /><button className="icon-btn" onClick={onCancel}>✕</button></div>
        <div className="modal-body">
          <div className="crop-stage" ref={stageRef}>
            <img ref={imgRef} src={src} alt="待裁剪" draggable={false} />
            <div
              className="crop-box"
              style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              {HANDLES.map((h) => (
                <div key={h.dir} className={`crop-handle ch-${h.dir}`} data-dir={h.dir} title={h.label} />
              ))}
            </div>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>拖动框内移动，拖动四边或四角自由拉伸；手机上直接用手指拖动即可。</p>
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn primary" onClick={crop}>裁剪并添加</button>
        </div>
      </div>
    </div>
  )
}
