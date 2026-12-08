import { useRef, useState } from 'react'
import type { Card, NoteTypes, Tree } from '../core/model'
import ImageCropper from './ImageCropper'
import Lightbox from './Lightbox'
import PartitionPicker from './PartitionPicker'
import DoodlePad from './DoodlePad'
import RichTextEditor from './RichTextEditor'
import { parseWordList } from './WordImportPanel'

interface Props {
  tree: Tree
  noteTypes: NoteTypes
  lastPartition: string | null
  onSave: (draft: {
    type: string
    frontHtml: string; backHtml: string; partition: string | null
    favorite: boolean; inReview: boolean
    images: { dataUrl: string; side: 'front' | 'back' }[]
    doodleMasks?: Record<string, string>
    audio?: string | null
  }) => Promise<number>
  onAddChild?: (parentId: string | null) => Promise<void>
  onUploadImage?: (file: File) => Promise<string>
  onOpenImport?: () => void
  onFetchAudio?: (word: string) => Promise<string | null>
  onSwitchEditor: (draft: {
    type: string; frontHtml: string; backHtml: string; partition: string | null
    images: { dataUrl: string; side: 'front' | 'back' }[]
    doodleMasks?: Record<string, string>
  }) => void
  onCancel: () => void
}

type Side = 'front' | 'back'

export default function MobileCapture({ tree, noteTypes, lastPartition, onSave, onAddChild, onSwitchEditor, onCancel, onUploadImage, onOpenImport, onFetchAudio }: Props) {
  const [type, setType] = useState('standard')
  const [partition, setPartition] = useState<string>(lastPartition ?? '')
  const [frontText, setFrontText] = useState('')
  const [backText, setBackText] = useState('')
  const [frontImg, setFrontImg] = useState<string | null>(null)
  const [backImg, setBackImg] = useState<string | null>(null)
  const [cropping, setCropping] = useState<{ side: Side; src: string } | null>(null)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [resetKey, setResetKey] = useState(0)
  const [saveAudio, setSaveAudio] = useState(true)
  const [extractInfo, setExtractInfo] = useState('')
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

  const buildDraft = () => {
    const images: { dataUrl: string; side: Side }[] = []
    let frontHtml = toHtml(frontText)
    let backHtml = toHtml(backText)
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

  const extractWordFromFront = () => {
    const plain = frontText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    const rows = parseWordList(plain, false)
    if (!rows.length) { setExtractInfo('没识别到单词：请把包含英文+中文的原文粘到正面'); return }
    const first = rows[0]
    setFrontText(`<p><b>${escapeHtml(first.word)}</b></p>`)
    setBackText(`<p>${escapeHtml(first.meaning)}</p>`)
    setExtractInfo(rows.length > 1 ? `识别到 ${rows.length} 个，已填第 1 个（其余请用批量导入）` : '已填入单词与释义')
    setResetKey((k) => k + 1)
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
      let audio: string | null = null
      if (type === 'word' && saveAudio && onFetchAudio) {
        const plain = frontText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        const m = plain.match(/[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*){0,3}/)
        if (m) audio = await onFetchAudio(m[0])
      }
      await onSave({
        type, frontHtml, backHtml, partition,
        favorite: false, inReview: false, images, doodleMasks, audio,
      })
      // 连续制卡：清空正文与图片，保留分区和牌组类型，停留在当前页
      setFrontText('')
      setBackText('')
      setFrontImg(null)
      setBackImg(null)
      setDoodleMasks({})
      setExtractInfo('')
      setResetKey((k) => k + 1)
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
        {onOpenImport && <button className="btn sm" onClick={onOpenImport}>📥 批量导入单词</button>}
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
          <p className="hint" style={{ marginBottom: 12 }}>
            全文背诵：输入古诗词或段落，复习时自动按句随机遮挡（无需手动标记）。
            <b>一行一句</b>（或直接按标点连着写）就行，首行写标题（如「静夜思 · 李白」）后，
            卡片列表里会出现「📜 片段练习」，可以把每句单独练「补下句 / 补上句」。
          </p>
        )}
        {type === 'word' && (
          <div className="word-tools">
            <span className="hint" style={{ margin: 0 }}>把整段 OCR 文本粘进正面，点「提取」自动拆出单词与释义。</span>
            <button className="btn sm" onClick={() => extractWordFromFront()}>✂ 提取单词/释义</button>
            <label className="checkbox"><input type="checkbox" checked={saveAudio} onChange={(e) => setSaveAudio(e.target.checked)} /> 保存发音</label>
            {extractInfo && <span className="hint" style={{ margin: 0, color: 'var(--primary)' }}>{extractInfo}</span>}
          </div>
        )}
        {visibleFields.map((side) => (
          <div className="field" key={side}>
            <div className="field-label">
              {fieldLabel(side)}
              <button className="btn sm" onClick={() => inputs.current[side]?.click()}>📷 拍照 / 上传</button>
              <input
                ref={(el) => { inputs.current[side] = el }}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => pickFile(e.target.files?.[0], side)}
              />
            </div>
            <RichTextEditor
              key={`${side}-${resetKey}`}
              value={side === 'front' ? frontText : backText}
              onChange={(html) => side === 'front' ? setFrontText(html) : setBackText(html)}
              placeholder={side === 'front' ? '题目文字（可选）' : '答案文字（可选）'}
              clozeMode={type === 'cloze' || type === 'recite'}
              toolbarOnFocus
              onUploadImage={onUploadImage}
              onInsertImage={() => inputs.current[side]?.click()}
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

/** 富文本编辑器输出本身就是 HTML；纯文本时包一层段落 */
function toHtml(s: string): string {
  const t = s.trim()
  if (!t) return ''
  return /<[a-z][^>]*>/i.test(t) ? t : `<p>${escapeHtml(t)}</p>`
}
