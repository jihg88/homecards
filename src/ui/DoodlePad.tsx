// 涂鸦挖空：在图片上自由绘制遮挡层，导出透明底 PNG 作为遮罩
import { useEffect, useRef, useState } from 'react'

interface Props {
  src: string            // 原图 dataUrl
  initialMask?: string   // 已有遮罩 dataUrl
  onSave: (maskDataUrl: string) => void
  onCancel: () => void
}

type Tool = 'brush' | 'eraser'

export default function DoodlePad({ src, initialMask, onSave, onCancel }: Props) {
  const baseRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const lastPt = useRef<{ x: number; y: number } | null>(null)
  const history = useRef<string[]>([])
  const [tool, setTool] = useState<Tool>('brush')
  const [color, setColor] = useState('#ffffff')
  const [size, setSize] = useState(40)
  const [ready, setReady] = useState(false)

  // 画布尺寸跟随底图实际显示尺寸
  useEffect(() => {
    const img = baseRef.current
    const canvas = canvasRef.current
    if (!img || !canvas) return
    const setup = () => {
      const w = img.clientWidth
      const h = img.clientHeight
      if (!w || !h) return
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      if (initialMask) {
        const mask = new Image()
        mask.onload = () => ctx.drawImage(mask, 0, 0, w, h)
        mask.src = initialMask
      }
      history.current = []
      setReady(true)
    }
    if (img.complete) setup()
    else img.onload = setup
  }, [initialMask])

  const snapshot = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    history.current.push(canvas.toDataURL())
    if (history.current.length > 20) history.current.shift()
  }

  const undo = () => {
    const prev = history.current.pop()
    const canvas = canvasRef.current
    if (!prev || !canvas) return
    const ctx = canvas.getContext('2d')!
    const img = new Image()
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    img.src = prev
  }

  const clear = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    snapshot()
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height)
  }

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    snapshot()
    drawing.current = true
    lastPt.current = point(e)
    draw(e)
  }

  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const p = point(e)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = size
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.strokeStyle = 'rgba(0,0,0,1)'
    } else {
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = color
      ctx.strokeStyle = color
    }
    const from = lastPt.current ?? p
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    // 单击也要留下圆点
    if (from.x === p.x && from.y === p.y) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    lastPt.current = p
  }

  const end = () => { drawing.current = false; lastPt.current = null }

  const save = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    onSave(canvas.toDataURL('image/webp', 0.85))
  }

  return (
    <div className="overlay doodle-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="doodle-modal">
        <div className="modal-head">
          <span>✏️ 涂鸦遮挡 · 在图片上涂抹要隐藏的内容</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onCancel}>✕</button>
        </div>
        <div className="doodle-toolbar">
          <button className={`btn sm ${tool === 'brush' ? 'primary' : ''}`} onClick={() => setTool('brush')}>🖌 画笔</button>
          <button className={`btn sm ${tool === 'eraser' ? 'primary' : ''}`} onClick={() => setTool('eraser')}>🧽 橡皮</button>
          <label style={{ fontSize: 12 }}>颜色
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: 34, height: 26, marginLeft: 5, verticalAlign: 'middle' }} />
          </label>
          <label style={{ fontSize: 12 }}>粗细
            <input type="range" min="8" max="160" value={size} onChange={(e) => setSize(Number(e.target.value))} style={{ width: 100, verticalAlign: 'middle' }} />
            <span className="hint">{size}px</span>
          </label>
          <button className="btn sm" onClick={undo}>↶ 撤销</button>
          <button className="btn sm" onClick={clear}>清空</button>
        </div>
        <div className="doodle-stage">
          <div className="doodle-canvas-wrap">
            <img ref={baseRef} src={src} alt="原图" />
            <canvas
              ref={canvasRef}
              onPointerDown={start}
              onPointerMove={draw}
              onPointerUp={end}
              onPointerCancel={end}
              style={{ touchAction: 'none', cursor: tool === 'eraser' ? 'cell' : 'crosshair', opacity: ready ? 1 : 0 }}
            />
          </div>
        </div>
        <div className="modal-foot">
          <span className="hint">涂鸦层只在复习正面显示；点「显示背面」后恢复原图。笔迹可撤销、可换色。</span>
          <div className="spacer" />
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn primary" onClick={save}>保存遮挡</button>
        </div>
      </div>
    </div>
  )
}
