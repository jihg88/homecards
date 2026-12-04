import { useRef, useState } from 'react'
import type { Card, NoteTypes, Tree } from '../core/model'
import ImageCropper from './ImageCropper'
import Lightbox from './Lightbox'
import PartitionPicker from './PartitionPicker'
import DoodlePad from './DoodlePad'

interface Props {
  tree: Tree
  noteTypes: NoteTypes
  lastPartition: string | null
  onSave: (draft: {
    type: string
    frontHtml: string; backHtml: string; partition: string | null
    favorite: boolean; inReview: boolean
    images: { dataUrl: string; side: 'front' | 'back' }[]
    doodleMasks?: Record<string, string>   // 图片占位符 __IMG0__ -> 涂鸦遮罩 dataUrl
  }) => Promise<number>
  onAddChild?: (parentId: string | null) => Promise<void>
  onSwitchEditor: (draft: {
    type: string; frontHtml: string; backHtml: string; partition: string | null
    images: { dataUrl: string; side: 'front' | 'back' }[]
    doodleMasks?: Record<string, string>
  }) => void
  onCancel: () => void
}

type Side = 'front' | 'back'

export default function MobileCapture({ tree, noteTypes, lastPartition, onSave, onAddChild, onSwitchEditor, onCancel }: Props) {
  const [type, setType] = useState('standard')
  const [partition, setPartition] = useState<string>(lastPartition ?? '')
  const [frontText, setFrontText] = useState('')
  const [backText, setBackText] = useState('')
  const [frontImg, setFrontImg] = useState<string | null>(null)
  const [backImg, setBackImg] = useState<string | null>(null)
  const [cropping, setCropping] = useState<{ side: Side; src: string } | null>(null)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [doodleTarget, setDoodleTarget] = useState<string | null>(null)  // __IMG0__ / __IMG1__
  const [doodleMasks, setDoodleMasks] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inputs = useRef<Record<Side, HTMLInputElement | null>>({ front: null, back: null })

  const changePartition = (id: string) => {
    setPartition(id)
    localStorage.setItem('hc:lastPartition', id)
  }

  const pickFile = (file: File | undefined, side: Side) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setCropping({ side, src: String(reader.result) })
    reader.readAsDataURL(file)
    if (inputs.current[side]) inputs.current[side]!.value = ''
  }

  const applyCrop = (dataUrl: string) => {
    if (!cropping) return
    if (cropping.side === 'front') setFrontImg(dataUrl)
    else setBackImg(dataUrl)
    setCropping(null)
  }

  const placeholderFor = (side: Side) => (side === 'front' ? '__IMG0__' : '__IMG1__')
  const noteType = noteTypes.types.find((t) => t.id === type)
  const isDoodle = Boolean(noteType?.doodle)
  // 按牌组类型决定显示哪些字段：仅正面/挖空/背诵只显示正面
  const fieldsOf = noteType?.fields ?? ['front', 'back', 'remark']
  const visibleFields: Side[] = (['front', 'back'] as Side[]).filter((f) => fieldsOf.includes(f))
  const fieldLabel = (side: Side) => (side === 'front' ? '正面（题目）' : '背面（答案）')
  const areaRef = useRef<Record<Side, HTMLTextAreaElement | null>>({ front: null, back: null })

  /** 用选中的文字包裹 {{ }}；没选中就插入一个占位 */
  const wrapCloze = (side: Side) => {
    const el = areaRef.current[side]
    const text = side === 'front' ? frontText : backText
    const setter = side === 'front' ? setFrontText : setBackText
    if (!el) { setter(`${text}{{关键词}}`); return }
    const start = el.selectionStart ?? text.length
    const end = el.selectionEnd ?? text.length
    const selected = text.slice(start, end) || '关键词'
    const next = `${text.slice(0, start)}{{${selected}}}${text.slice(end)}`
    setter(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + selected.length + 4
      el.setSelectionRange(caret, caret)
    })
  }

  const buildDraft = () => {
    const images: { dataUrl: string; side: Side }[] = []
    let frontHtml = frontText.trim() ? `<p>${escapeHtml(frontText.trim())}</p>` : ''
    let backHtml = backText.trim() ? `<p>${escapeHtml(backText.trim())}</p>` : ''
    if (frontImg) {
      frontHtml += `<p><img src="__IMG0__" style="max-width:100%"></p>`
      images.push({ dataUrl: frontImg, side: 'front' })
    }
    if (backImg) {
      backHtml += `<p><img src="__IMG${images.length}__" style="max-width:100%"></p>`
      images.push({ dataUrl: backImg, side: 'back' })
    }
    return { type, frontHtml, backHtml, partition: partition || null, images, doodleMasks }
  }

  const save = async () => {
    if (!frontText.trim() && !frontImg) {
      setError('正面至少要有文字或图片')
      return
    }
    setSaving(true)
    setError('')
    try {
      const { type, frontHtml, backHtml, partition, images, doodleMasks } = buildDraft()
      await onSave({
        type, frontHtml, backHtml, partition,
        favorite: false, inReview: false, images, doodleMasks,
      })
      // 连续制卡：清空正文与图片，保留分区和牌组类型，停留在当前页
      setFrontText('')
      setBackText('')
      setFrontImg(null)
      setBackImg(null)
      setDoodleMasks({})
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mobile-capture">
      <div className="content-head">
        <span className="crumb">＋ 制卡</span>
        <span className="substat">拍照 → 裁剪 → 预览 → 保存，可连续录入</span>
        <div className="spacer" />
        <button className="btn sm" onClick={() => onSwitchEditor(buildDraft())}>完整编辑</button>
        <button className="btn" onClick={onCancel}>返回</button>
      </div>

      <div className="capture-form">
        <div className="capture-row">
          <div>
            <label className="field-label">牌组类型</label>
            <select value={type} onChange={(e) => {
              const next = e.target.value
              setType(next)
              const nt = noteTypes.types.find((t) => t.id === next)
              if (nt && !nt.fields.includes('back')) { setBackText(''); setBackImg(null) }
            }} style={{ padding: 9, width: '100%' }}>
              {noteTypes.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">所属分区（自动记住上次位置）</label>
            <button className="btn" style={{ width: '100%', textAlign: 'left', minHeight: 42 }} onClick={() => setPickerOpen(true)}>
              📁 {partition ? partitionName(tree, partition) : '未分区'} ▾
            </button>
          </div>
        </div>

        {type === 'cloze' && (
          <p className="hint" style={{ marginBottom: 12 }}>
            文字挖空：输入正文后，<b>用鼠标/手指选中要遮挡的文字</b>，点「挖空选中」按钮自动加上标记（如 {'{{《静夜思》}}'}）。复习时留白、显示背面后以填空题下划线样式显示答案。
          </p>
        )}
        {type === 'recite' && (
          <p className="hint" style={{ marginBottom: 12 }}>全文背诵：输入古诗词或段落，复习时自动按句随机遮挡（无需手动标记）。</p>
        )}
        {visibleFields.map((side) => (
          <div className="field" key={side}>
            <div className="field-label">
              {fieldLabel(side)}
              <button className="btn sm" onClick={() => inputs.current[side]?.click()}>📷 拍照 / 上传</button>
              {type === 'cloze' && side === 'front' && <button className="btn sm" onClick={() => wrapCloze(side)}>挖空选中</button>}
              <input
                ref={(el) => { inputs.current[side] = el }}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => pickFile(e.target.files?.[0], side)}
              />
            </div>
            <textarea
              ref={(el) => { areaRef.current[side] = el }}
              value={side === 'front' ? frontText : backText}
              onChange={(e) => side === 'front' ? setFrontText(e.target.value) : setBackText(e.target.value)}
              placeholder={side === 'front' ? '题目文字（可选）' : '答案文字（可选）'}
              style={{ width: '100%', minHeight: 70, padding: 10, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 8 }}
            />
            {(side === 'front' ? frontImg : backImg) ? (
              <div>
                <img src={side === 'front' ? frontImg! : backImg!} alt="预览" className="capture-preview" style={{ cursor: 'zoom-in' }} onClick={() => setLightbox(side === 'front' ? frontImg! : backImg!)} />
                <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <button className="btn sm" onClick={() => inputs.current[side]?.click()}>重新拍照 / 换图</button>
                  {isDoodle && (
                    <button className="btn sm doodle-btn" onClick={() => setDoodleTarget(placeholderFor(side))}>
                      ✏️ {doodleMasks[placeholderFor(side)] ? '重涂遮挡' : '涂鸦遮挡'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="capture-empty">暂无图片，可点上方按钮拍照或上传</div>
            )}
          </div>
        ))}

        <div className="editor-footer">
          <span className="hint">连续录多张错题时，分区会保持上次选择，不用重复选。</span>
          <div className="spacer" />
          {error && <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span>}
          <button className="btn primary" onClick={save} disabled={saving}>{saving ? '保存中…' : '保存卡片'}</button>
        </div>
      </div>

      {cropping && <ImageCropper src={cropping.src} onCrop={applyCrop} onCancel={() => setCropping(null)} />}
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
      {doodleTarget && (doodleTarget === '__IMG0__' ? frontImg : backImg) && (
        <DoodlePad
          src={doodleTarget === '__IMG0__' ? frontImg! : backImg!}
          initialMask={doodleMasks[doodleTarget]}
          onSave={(mask) => { setDoodleMasks((m) => ({ ...m, [doodleTarget]: mask })); setDoodleTarget(null) }}
          onCancel={() => setDoodleTarget(null)}
        />
      )}
      {pickerOpen && (
        <PartitionPicker
          tree={tree}
          value={partition || null}
          onConfirm={(id) => { changePartition(id ?? ''); setPickerOpen(false) }}
          onClose={() => setPickerOpen(false)}
          onAddChild={onAddChild}
        />
      )}
    </div>
  )
}

function partitionName(tree: { nodes: { id: string; name: string }[] }, id: string): string {
  return tree.nodes.find((n) => n.id === id)?.name ?? id
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
