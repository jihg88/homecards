import { useRef, useState } from 'react'

interface Props {
  src: string
  onCrop: (dataUrl: string) => void
  onCancel: () => void
}

interface Box { x: number; y: number; w: number; h: number }

/** 轻量裁剪框：拖动移动、右下角调整大小，输出最长边 720 的 WebP */
export default function ImageCropper({ src, onCrop, onCancel }: Props) {
  const imgRef = useRef<HTMLImageElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ mode: 'move' | 'resize'; x: number; y: number; box: Box } | null>(null)
  const [box, setBox] = useState<Box>({ x: 10, y: 10, w: 80, h: 80 })

  const down = (e: React.PointerEvent, mode: 'move' | 'resize') => {
    e.stopPropagation()
    dragRef.current = { mode, x: e.clientX, y: e.clientY, box: { ...box } }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const move = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d || !boxRef.current) return
    const rect = boxRef.current.parentElement!.getBoundingClientRect()
    const dx = (e.clientX - d.x) / rect.width * 100
    const dy = (e.clientY - d.y) / rect.height * 100
    if (d.mode === 'move') {
      setBox({
        ...d.box,
        x: Math.max(0, Math.min(100 - d.box.w, d.box.x + dx)),
        y: Math.max(0, Math.min(100 - d.box.h, d.box.y + dy)),
      })
    } else {
      setBox({
        ...d.box,
        w: Math.max(12, Math.min(100 - d.box.x, d.box.w + dx)),
        h: Math.max(12, Math.min(100 - d.box.y, d.box.h + dy)),
      })
    }
  }

  const up = () => { dragRef.current = null }

  const crop = () => {
    const img = imgRef.current
    if (!img) return
    const sx = img.naturalWidth * box.x / 100
    const sy = img.naturalHeight * box.y / 100
    const sw = img.naturalWidth * box.w / 100
    const sh = img.naturalHeight * box.h / 100
    const scale = Math.min(1, 720 / Math.max(sw, sh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(sw * scale))
    canvas.height = Math.max(1, Math.round(sh * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    onCrop(canvas.toDataURL('image/webp', 0.8))
  }

  return (
    <div className="overlay">
      <div className="modal" style={{ width: 520 }}>
        <div className="modal-head">裁剪图片<div className="spacer" /><button className="icon-btn" onClick={onCancel}>✕</button></div>
        <div className="modal-body">
          <div className="crop-stage" ref={boxRef}>
            <img ref={imgRef} src={src} alt="待裁剪" />
            <div
              className="crop-box"
              style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }}
              onPointerDown={(e) => down(e, 'move')}
              onPointerMove={move}
              onPointerUp={up}
            >
              <div className="crop-handle" onPointerDown={(e) => down(e, 'resize')} onPointerMove={move} onPointerUp={up} />
            </div>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>拖动框体移动，拖动右下角调整大小；裁剪后自动压到最长边 720。</p>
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
