import { useRef, useState } from 'react'
import type { Card, CardTransform, NoteTypes, Tree } from '../core/model'
import { FIELD_LABELS } from '../core/model'
import { sortedNodes } from '../core/filter'
import RichTextEditor from './RichTextEditor'

interface Props {
  card: Card
  tree: Tree
  noteTypes: NoteTypes
  assetUrls: Record<string, string>
  onSave: (card: Card) => void
  onCancel: () => void
  onUploadImage: (file: File) => Promise<string>
}

export default function CardEditor({ card, tree, noteTypes, assetUrls, onSave, onCancel, onUploadImage }: Props) {
  const [draft, setDraft] = useState<Card>({ ...card, tags: card.tags ?? [] })
  const [activeField, setActiveField] = useState<string>('front')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [sourceMode, setSourceMode] = useState<string | null>(null)
  const [tagText, setTagText] = useState((card.tags ?? []).join(' '))
  const [showAdvanced, setShowAdvanced] = useState(Boolean(card.transform))
  const [lightbox, setLightbox] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const noteType = noteTypes.types.find((t) => t.id === draft.type) ?? noteTypes.types[0]
  const fields: string[] = noteType?.fields ?? ['front', 'back', 'remark']

  const setField = (key: string, html: string) => setDraft((d) => ({ ...d, [key]: html }))

  const appendImageToField = (path: string) => {
    setDraft((d) => {
      const key = activeField as 'front' | 'back' | 'remark'
      const current = (d[key] as string) || ''
      return { ...d, [key]: `${current}<p><img src="${path}" style="max-width:100%;height:auto"></p>`, images: [...d.images, path] }
    })
  }

  const removeImage = (path: string) => {
    setDraft((d) => {
      const next = { ...d, images: d.images.filter((p) => p !== path) }
      for (const key of ['front', 'back', 'remark'] as const) {
        next[key] = (next[key] as string).replace(new RegExp(`<p><img src="${path}"[^>]*></p>`, 'g'), '')
      }
      return next
    })
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const path = await onUploadImage(file)
      appendImageToField(path)
    } catch (e) {
      setError(`图片导入失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const save = () => {
    if (!(draft.front || '').replace(/<[^>]*>/g, '').trim() && draft.images.length === 0) {
      setError('正面内容不能为空')
      return
    }
    const tags = [...new Set(tagText.split(/[\s,，]+/).map((t) => t.trim()).filter(Boolean))]
    const next: Card = { ...draft, tags }
    if (!next.transform || Object.values(next.transform).every((v) => !v)) delete next.transform
    onSave(next)
  }

  const updateTransform = (patch: Partial<CardTransform>) => {
    setDraft((d) => ({ ...d, transform: { ...d.transform, ...patch } }))
  }

  return (
    <div className="editor">
      <div className="editor-grid">
        <label>牌组格式
          <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            {noteTypes.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>所属分区
          <select value={draft.partition ?? ''} onChange={(e) => setDraft({ ...draft, partition: e.target.value || null })}>
            <option value="">未分区</option>
            {sortedNodes(tree).map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </label>
        <label>标签（空格或逗号分隔，可多个）
          <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="如：数学 易错 分数" style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6, minWidth: 220 }} />
        </label>
      </div>

      {fields.map((field) => (
        <div className="field" key={`${card.id}-${field}`}>
          <div className="field-label">
            {FIELD_LABELS[field] ?? field}
            <button className="btn sm ghost" title="查看/编辑 HTML 源码，便于高级格式微调" onClick={() => setSourceMode(sourceMode === field ? null : field)}>
              {sourceMode === field ? '返回可视化' : '</> 源码'}
            </button>
          </div>
          {sourceMode === field ? (
            <textarea
              value={(draft[field as keyof Card] as string) || ''}
              onChange={(e) => setField(field, e.target.value)}
              spellCheck={false}
              style={{ width: '100%', minHeight: 120, fontFamily: 'monospace', fontSize: 12, padding: 10, border: '1px solid var(--border)', borderRadius: 6 }}
            />
          ) : (
            <RichTextEditor
              value={(draft[field as keyof Card] as string) || ''}
              onChange={(html) => setField(field, html)}
              onFocusField={() => setActiveField(field)}
              placeholder={field === 'front' ? '在这里输入题目…' : ''}
              onInsertImage={() => fileRef.current?.click()}
            />
          )}
        </div>
      ))}

      {draft.images.length > 0 && (
        <div className="field">
          <div className="field-label">已附图片（{draft.images.length}，点图看大图）</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {draft.images.map((p) => (
              <div key={p} style={{ position: 'relative' }}>
                {assetUrls[p]
                  ? <img src={assetUrls[p]} onClick={() => setLightbox(assetUrls[p])} style={{ width: 86, height: 86, objectFit: 'cover', border: '1px solid var(--border)', borderRadius: 6, cursor: 'zoom-in' }} alt="" />
                  : <span className="hint">{p}</span>}
                <button className="icon-btn" style={{ position: 'absolute', top: -6, right: -6, background: '#fff', border: '1px solid var(--border)', borderRadius: 4 }} title="移除" onClick={() => removeImage(p)}>✕</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="field">
        <button className="btn sm ghost" onClick={() => setShowAdvanced(!showAdvanced)}>
          {showAdvanced ? '▾' : '▸'} 复习显示变形（高级：单词/古诗词/图片题）
        </button>
        {showAdvanced && (
          <div style={{ padding: '10px 0', display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <label className="checkbox"><input type="checkbox" checked={Boolean(draft.transform?.swap)} onChange={(e) => updateTransform({ swap: e.target.checked })} /> 复习时交换正反面</label>
            <label className="checkbox"><input type="checkbox" checked={Boolean(draft.transform?.imageQuiz)} onChange={(e) => updateTransform({ imageQuiz: e.target.checked })} /> 复习时正面只显示图片</label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              挖空文字
              <input value={draft.transform?.maskText ?? ''} onChange={(e) => updateTransform({ maskText: e.target.value })} placeholder="复习时用下划线占位" style={{ padding: 5, border: '1px solid var(--border)', borderRadius: 5 }} />
            </label>
            <p className="hint" style={{ width: '100%', margin: 0 }}>变形只在复习时生效：新学正常显示，点「显示背面」后恢复完整内容。</p>
          </div>
        )}
      </div>

      <div className="editor-footer">
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          files.forEach((f) => handleFile(f))
          e.target.value = ''
        }} />
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? '处理中…' : '🖼 导入图片（可多张）'}</button>
        <label className="checkbox"><input type="checkbox" checked={draft.favorite} onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })} /> 加入收藏</label>
        <label className="checkbox"><input type="checkbox" checked={draft.inReview} onChange={(e) => setDraft({ ...draft, inReview: e.target.checked })} /> 加入背诵牌组</label>
        <div className="spacer" />
        {error && <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span>}
        <button className="btn" onClick={onCancel}>取消</button>
        <button className="btn primary" onClick={save}>保存</button>
      </div>

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="大图预览" />
          <div className="hint" style={{ color: '#fff' }}>点击任意处关闭</div>
        </div>
      )}
    </div>
  )
}
