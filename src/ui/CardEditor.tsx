import { useRef, useState } from 'react'
import type { Card, NoteTypes, Tree } from '../core/model'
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
  const [draft, setDraft] = useState<Card>({ ...card })
  const [activeField, setActiveField] = useState<string>('front')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const noteType = noteTypes.types.find((t) => t.id === draft.type) ?? noteTypes.types[0]
  const fields: string[] = noteType?.fields ?? ['front', 'back', 'remark']

  const setField = (key: string, html: string) => setDraft((d) => ({ ...d, [key]: html }))

  const appendImageToField = (path: string) => {
    setDraft((d) => {
      const key = activeField as 'front' | 'back' | 'remark'
      const current = (d[key] as string) || ''
      return { ...d, [key]: `${current}<p><img src="${path}" style="max-width:100%"></p>`, images: [...d.images, path] }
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
    if (!(draft.front || '').replace(/<[^>]*>/g, '').trim()) {
      setError('正面内容不能为空')
      return
    }
    onSave(draft)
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
      </div>

      {fields.map((field) => (
        <div className="field" key={`${card.id}-${field}`}>
          <div className="field-label">{FIELD_LABELS[field] ?? field}</div>
          <RichTextEditor
            value={(draft[field as keyof Card] as string) || ''}
            onChange={(html) => setField(field, html)}
            onFocusField={() => setActiveField(field)}
            placeholder={field === 'front' ? '在这里输入题目…' : ''}
            onInsertImage={() => fileRef.current?.click()}
          />
        </div>
      ))}

      {draft.images.length > 0 && (
        <div className="field">
          <div className="field-label">已附图片（{draft.images.length}）</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {draft.images.map((p) => (
              <div key={p} style={{ position: 'relative' }}>
                {assetUrls[p] ? <img src={assetUrls[p]} style={{ width: 86, height: 86, objectFit: 'cover', border: '1px solid var(--border)', borderRadius: 6 }} alt="" /> : <span className="hint">{p}</span>}
                <button className="icon-btn" style={{ position: 'absolute', top: -6, right: -6, background: '#fff', border: '1px solid var(--border)', borderRadius: 4 }} title="移除" onClick={() => removeImage(p)}>✕</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="editor-footer">
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => handleFile(e.target.files?.[0])} />
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? '处理中…' : '🖼 截图/图片导入'}</button>
        <label className="checkbox"><input type="checkbox" checked={draft.favorite} onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })} /> 加入收藏</label>
        <label className="checkbox"><input type="checkbox" checked={draft.inReview} onChange={(e) => setDraft({ ...draft, inReview: e.target.checked })} /> 加入背诵牌组</label>
        <span className="hint">图片自动压缩为 WebP，最长边 720</span>
        <div className="spacer" />
        {error && <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span>}
        <button className="btn" onClick={onCancel}>取消</button>
        <button className="btn primary" onClick={save}>保存</button>
      </div>
    </div>
  )
}
