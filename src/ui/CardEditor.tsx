import { useRef, useState } from 'react'
import type { Card, CardTransform, NoteTypes, Tree } from '../core/model'
import { FIELD_LABELS } from '../core/model'
import { htmlToMd, mdToHtml } from '../core/markdown'
import RichTextEditor from './RichTextEditor'
import DoodlePad from './DoodlePad'
import Lightbox from './Lightbox'
import PartitionPicker from './PartitionPicker'

interface Props {
  card: Card
  tree: Tree
  noteTypes: NoteTypes
  assetUrls: Record<string, string>
  onSave: (card: Card) => void
  onCancel: () => void
  onUploadImage: (file: File) => Promise<string>
  onAddChild?: (parentId: string | null) => Promise<void>
  onSaveAndContinue?: (card: Card) => Promise<void>  // 连续制卡：保存后清空正文、保留分区，停留页面
  onLookupWord?: (word: string) => Promise<{ phonetic: string; audioPath: string | null } | null>
  orderInfo?: { index: number; total: number }
  onMoveToPosition?: (pos: number) => Promise<void> | void
}

type Syntax = 'html' | 'md'
interface SourceMode { field: string; syntax: Syntax }

export default function CardEditor({ card, tree, noteTypes, assetUrls, onSave, onCancel, onUploadImage, onAddChild, onSaveAndContinue, onLookupWord, orderInfo, onMoveToPosition }: Props) {
  const [draft, setDraft] = useState<Card>({ ...card, tags: card.tags ?? [] })
  const [activeField, setActiveField] = useState<string>('front')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [sourceMode, setSourceMode] = useState<SourceMode | null>(null)
  const [tagText, setTagText] = useState((card.tags ?? []).join(' '))
  const [showAdvanced, setShowAdvanced] = useState(Boolean(card.transform))
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [doodleTarget, setDoodleTarget] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [movePos, setMovePos] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const noteType = noteTypes.types.find((t) => t.id === draft.type) ?? noteTypes.types[0]
  const fields: string[] = noteType?.fields ?? ['front', 'back', 'remark']

  const setField = (key: string, text: string) => setDraft((d) => ({ ...d, [key]: text }))

  /** 查词典：取音标与发音，写入备注与 transform.audio */
  const lookupAndAttach = async () => {
    if (!onLookupWord) return
    const plain = (draft.front || '').replace(/<[^>]+>/g, ' ').trim()
    const m = plain.match(/[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*){0,3}/)
    if (!m) { setError('正面没有识别到英文单词'); return }
    setUploading(true); setError(''); setInfo('')
    try {
      const r = await onLookupWord(m[0])
      if (!r) { setError(`没查到「${m[0]}」的词典结果`); return }
      setDraft((d) => {
        const phoneticHtml = r.phonetic ? `<p class="phonetic">/${r.phonetic.replace(/^\/|\/$/g, '')}/</p>` : ''
        // 单词牌型：音标放在正面（英文下方）；其他类型放备注
        if (noteType?.id === 'word') {
          const front = /class="phonetic"/.test(d.front || '') ? d.front : `${d.front || ''}${phoneticHtml}`
          return { ...d, front, transform: { ...(d.transform || {}), ...(r.audioPath ? { audio: r.audioPath } : {}) } }
        }
        const hasPhon = /phonetic/.test(d.remark || '')
        return {
          ...d,
          remark: hasPhon ? d.remark : phoneticHtml + (d.remark || ''),
          transform: { ...(d.transform || {}), ...(r.audioPath ? { audio: r.audioPath } : {}) },
        }
      })
      setInfo(r.phonetic ? `已获取音标 ${r.phonetic.startsWith('/') ? r.phonetic : '/' + r.phonetic + '/'}，发音已保存到本地` : '发音已保存到本地（该词未取到音标）')
      setError('')
    } catch (e) {
      setError(`查询失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setUploading(false)
    }
  }

  const openSource = (field: string, syntax: Syntax) => setSourceMode({ field, syntax })

  const switchSyntax = (next: Syntax) => {
    if (!sourceMode) return
    const current = (draft[sourceMode.field as keyof Card] as string) || ''
    const converted = next === 'md' ? htmlToMd(current) : mdToHtml(current)
    setField(sourceMode.field, converted)
    setSourceMode({ ...sourceMode, syntax: next })
  }

  const appendImageToField = (path: string) => {
    setDraft((d) => {
      const key = activeField as 'front' | 'back' | 'remark'
      const current = (d[key] as string) || ''
      const content = sourceMode?.syntax === 'md' && sourceMode.field === key
        ? `![](${path})\n`
        : `<p><img src="${path}" style="max-width:100%;height:auto"></p>`
      return { ...d, [key]: `${current}${content}`, images: [...d.images, path] }
    })
  }

  const removeImage = (path: string) => {
    setDraft((d) => {
      const next = { ...d, images: d.images.filter((p) => p !== path) }
      for (const key of ['front', 'back', 'remark'] as const) {
        next[key] = (next[key] as string)
          .replace(new RegExp(`<p><img src="${path}"[^>]*></p>`, 'g'), '')
          .replace(new RegExp(`!\\[[^\\]]*\\]\\(${path}\\)`, 'g'), '')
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

  const buildCard = (): Card | null => {
    const tags = [...new Set(tagText.split(/[\s,，]+/).map((t) => t.trim()).filter(Boolean))]
    const next: Card = { ...draft, tags }
    // 源码模式停留在 MD 时，保存前转成 HTML，保证阅读/复习端正常渲染
    if (sourceMode?.syntax === 'md') {
      next[sourceMode.field as 'front' | 'back' | 'remark'] = mdToHtml((next[sourceMode.field as keyof Card] as string) || '')
    }
    if (!(next.front || '').replace(/<[^>]*>/g, '').trim() && next.images.length === 0) {
      setError('正面内容不能为空')
      return null
    }
    if (!next.transform || Object.values(next.transform).every((v) => !v)) delete next.transform
    return next
  }

  const save = () => { const next = buildCard(); if (next) onSave(next) }

  const saveAndContinue = async () => {
    const next = buildCard()
    if (!next) return
    await onSaveAndContinue?.(next)
    // 清空正文与图片，保留分区/牌组类型/收藏状态
    setDraft({ ...draft, id: `c-${Math.random().toString(36).slice(2, 8)}`, front: '', back: '', remark: '', images: [], doodleMasks: {}, transform: undefined })
    setTagText('')
    setSourceMode(null)
    setError('')
  }

  const updateTransform = (patch: Partial<CardTransform>) => {
    setDraft((d) => ({ ...d, transform: { ...d.transform, ...patch } }))
  }

  const saveDoodle = (maskDataUrl: string) => {
    if (!doodleTarget) return
    setDraft((d) => ({
      ...d,
      doodleMasks: { ...(d.doodleMasks ?? {}), [doodleTarget]: maskDataUrl },
    }))
    setDoodleTarget(null)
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
          <button className="btn" style={{ textAlign: 'left', minHeight: 38 }} onClick={() => setPickerOpen(true)}>
            📁 {draft.partition ? (tree.nodes.find((n) => n.id === draft.partition)?.name ?? draft.partition) : '未分区'} ▾
            {orderInfo && <span className="order-tag">本分区第 {orderInfo.index} / {orderInfo.total} 张</span>}
          </button>
        </label>
        <label>标签（空格或逗号分隔，可多个）
          <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="如：数学 易错 分数" style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6, minWidth: 220 }} />
        </label>
      </div>

      {noteType?.word && (
        <p className="hint" style={{ margin: '4px 0 0' }}>
          单词牌型：正面填英文（可含音标），背面填中文释义。点下方「获取音标与发音」会自动联网查询音标并下载发音存到本地，离线也能听。
        </p>
      )}
      {fields.map((field) => (
        <div className="field" key={`${card.id}-${field}`}>
          <div className="field-label">
            {FIELD_LABELS[field] ?? field}
            {sourceMode?.field !== field ? (
              <span className="source-switch">
                <button className="btn sm ghost" title="查看/编辑 HTML 源码" onClick={() => openSource(field, 'html')}>HTML</button>
                <button className="btn sm ghost" title="粘贴 Markdown 文本（方便 OCR 结果导入）" onClick={() => openSource(field, 'md')}>MD</button>
              </span>
            ) : (
              <span className="source-switch">
                <button className={`btn sm ${sourceMode.syntax === 'html' ? 'primary' : 'ghost'}`} onClick={() => switchSyntax('html')}>HTML</button>
                <button className={`btn sm ${sourceMode.syntax === 'md' ? 'primary' : 'ghost'}`} onClick={() => switchSyntax('md')}>MD</button>
                <button className="btn sm ghost" onClick={() => setSourceMode(null)}>返回可视化</button>
              </span>
            )}
          </div>
          {sourceMode?.field === field ? (
            <>
              <textarea
                value={(draft[sourceMode.field as keyof Card] as string) || ''}
                onChange={(e) => setField(sourceMode.field, e.target.value)}
                spellCheck={false}
                placeholder={sourceMode.syntax === 'md' ? '可直接粘贴 OCR 识别的 Markdown 文本…' : 'HTML 源码'}
                style={{ width: '100%', minHeight: 150, fontFamily: 'monospace', fontSize: 12, padding: 10, border: '1px solid var(--border)', borderRadius: 6 }}
              />
              <p className="hint" style={{ margin: '4px 0 0' }}>
                {sourceMode.syntax === 'md'
                  ? '支持 # 标题、- 列表、**粗体**、*斜体*、`代码`、![图](assets/xxx.webp)，保存时自动转 HTML。'
                  : '直接编辑 HTML；切换到 MD 可自动转换。'}
              </p>
            </>
          ) : (
            <RichTextEditor
              value={(draft[field as keyof Card] as string) || ''}
              onChange={(html) => setField(field, html)}
              onFocusField={() => setActiveField(field)}
              placeholder={
                noteType?.id === 'cloze' ? '输入文字，选中关键词后点工具栏「｛｛挖空｝｝」插入遮挡标记…'
                : noteType?.id === 'recite' ? '输入全文（古诗词/段落），复习时自动随机遮挡部分句子。首行写标题（如「静夜思 · 李白」）会被认出来，片段练习时显示为篇名…'
                : field === 'front' ? '在这里输入题目…' : ''
              }
              onInsertImage={() => fileRef.current?.click()}
              onUploadImage={onUploadImage}
              clozeMode={noteType?.id === 'cloze' || noteType?.id === 'recite'}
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
                {noteType?.doodle && (
                  <button
                    className="btn sm doodle-btn"
                    style={{ position: 'absolute', bottom: -6, left: -6 }}
                    title="在这张图片上涂鸦遮挡（复习正面显示遮挡，背面恢复原图）"
                    onClick={() => setDoodleTarget(p)}
                  >
                    ✏️ {draft.doodleMasks?.[p] ? '重涂' : '涂鸦'}
                  </button>
                )}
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
        {onLookupWord && (
          <button className="btn" onClick={lookupAndAttach} disabled={uploading} title="联网查询音标并下载发音音频保存到本地">
            {uploading ? '查询中…' : noteType?.word ? '🔊 获取音标与发音' : '🔍 查词典加发音'}
          </button>
        )}
        <label className="checkbox"><input type="checkbox" checked={draft.favorite} onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })} /> 加入收藏</label>
        <label className="checkbox"><input type="checkbox" checked={draft.inReview} onChange={(e) => setDraft({ ...draft, inReview: e.target.checked })} /> 加入背诵牌组</label>
        {onMoveToPosition && orderInfo && (
          <span className="move-pos">
            <input
              type="number"
              min={1}
              max={orderInfo.total}
              placeholder="序号"
              value={movePos}
              onChange={(e) => setMovePos(e.target.value)}
              style={{ width: 70, padding: '5px 7px', border: '1px solid var(--border)', borderRadius: 6 }}
            />
            <button
              className="btn sm"
              disabled={!movePos}
              onClick={async () => {
                const n = Number(movePos)
                if (!Number.isFinite(n)) return
                await onMoveToPosition(Math.max(1, Math.min(orderInfo.total, Math.round(n))))
                setMovePos('')
              }}
            >插入到此序号</button>
          </span>
        )}
        <div className="spacer" />
        {error && <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span>}
        {!error && info && <span style={{ color: 'var(--primary)', fontSize: 12 }}>{info}</span>}
        <button className="btn" onClick={onCancel}>取消</button>
        {onSaveAndContinue && <button className="btn" onClick={saveAndContinue}>保存并继续制卡</button>}
        <button className="btn primary" onClick={save}>保存</button>
      </div>

      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}

      {pickerOpen && (
        <PartitionPicker
          tree={tree}
          value={draft.partition ?? null}
          onConfirm={(id) => { setDraft((d) => ({ ...d, partition: id })); setPickerOpen(false) }}
          onClose={() => setPickerOpen(false)}
          onAddChild={onAddChild}
        />
      )}

      {doodleTarget && assetUrls[doodleTarget] && (
        <DoodlePad
          src={assetUrls[doodleTarget]}
          initialMask={draft.doodleMasks?.[doodleTarget] ? (assetUrls[draft.doodleMasks[doodleTarget]] || draft.doodleMasks[doodleTarget]) : undefined}
          onSave={saveDoodle}
          onCancel={() => setDoodleTarget(null)}
        />
      )}
    </div>
  )
}
