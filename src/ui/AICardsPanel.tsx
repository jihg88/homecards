// AI 制卡台（0.5.5，仅桌面端）：粘贴材料 → 拆成草稿 → 逐张校对 → 入库。
// 关键原则：模型只出"候选"，任何一张都必须能在入库前改、能删、能看到它是不是重复。
// 规则切分模式不连模型（粘贴「问题 ||| 答案」也能用），保证没装 Ollama 时不至于什么都干不了。
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AISetting, Card, NoteType, Tree } from '../core/model'
import { sortedNodes } from '../core/filter'
import {
  AI_SYSTEM_PROMPT, buildUserPrompt, splitChunks, parseAiCards, ruleParse, toDrafts,
  markDuplicates, summarize, textToHtml, plainOf, type CardDraft,
} from '../core/ai'
import { chatOnce, listModels, testConnection, friendlyError } from '../core/llm'

interface Props {
  tree: Tree
  cards: Card[]
  noteTypes: NoteType[]
  aiSetting: AISetting
  /** 进来时默认落到哪个分区（一般是当前选中的分区） */
  defaultNode?: string | null
  onSaveSetting: (s: AISetting) => void
  onImport: (drafts: CardDraft[], nodeId: string | null, typeId: string, extraTags: string[]) => Promise<number>
  onOpenSettings: () => void
  onClose: () => void
}

type LogLine = { text: string; bad?: boolean }
type LocalEdit = { front?: string; back?: string; tags?: string }

export default function AICardsPanel({
  tree, cards, noteTypes, aiSetting, defaultNode, onSaveSetting, onImport, onOpenSettings, onClose,
}: Props) {
  const [text, setText] = useState('')
  const [mode, setMode] = useState<'ai' | 'rule'>('ai')
  const [subject, setSubject] = useState('')
  const [maxCards, setMaxCards] = useState(0)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [logs, setLogs] = useState<LogLine[]>([])
  const [drafts, setDrafts] = useState<CardDraft[]>([])
  const [localText, setLocalText] = useState<Record<string, LocalEdit>>({})
  const [nodeId, setNodeId] = useState<string | null>(defaultNode ?? null)
  const [typeId, setTypeId] = useState('standard')
  const [extraTags, setExtraTags] = useState('')
  const [importing, setImporting] = useState(false)
  const [modelBusy, setModelBusy] = useState(false)
  const stopRef = useRef(false)

  const chunks = useMemo(() => splitChunks(text, aiSetting.chunkChars || 1600), [text, aiSetting.chunkChars])
  const nodeOptions = useMemo(() => flattenTree(tree), [tree])
  const stat = useMemo(() => summarize(drafts), [drafts])

  const addLog = (t: string, bad = false) =>
    setLogs((prev) => [...prev.slice(-199), { text: `${stamp()} ${t}`, bad }])

  const loadFile = async () => {
    const api = window.homeCardsAPI
    if (!api?.pickTextFile) { addLog('当前环境不支持选择文件，直接粘贴文本即可', true); return }
    try {
      const r = await api.pickTextFile()
      if (!r) return
      setText(r.text)
      addLog(`已读入 ${r.name}（${r.text.length} 字）`)
    } catch (e) {
      addLog(`读取失败：${e instanceof Error ? e.message : String(e)}`, true)
    }
  }

  const pickModel = async () => {
    setModelBusy(true)
    try {
      const r = await testConnection(aiSetting)
      if (!r.ok) { addLog(r.message, true); return }
      const picked = aiSetting.model && r.models.includes(aiSetting.model) ? aiSetting.model : r.models[0]
      onSaveSetting({ ...aiSetting, model: picked })
      addLog(`${r.message} 已选用 ${picked}`)
    } catch (e) {
      addLog(friendlyError(e, aiSetting), true)
    } finally {
      setModelBusy(false)
    }
  }

  const run = async () => {
    if (running || !text.trim()) return
    let setting = aiSetting
    if (mode === 'ai' && !setting.model) {
      try {
        const ms = await listModels(setting)
        if (!ms.length) throw new Error('没有任何可用模型')
        setting = { ...setting, model: ms[0].name }
        onSaveSetting(setting)
        addLog(`自动选用模型 ${ms[0].name}`)
      } catch (e) {
        addLog(friendlyError(e, setting), true)
        return
      }
    }

    setRunning(true)
    stopRef.current = false
    setLogs([])
    setProgress({ done: 0, total: chunks.length })
    const collected: CardDraft[] = []
    let key = 0

    for (let i = 0; i < chunks.length; i++) {
      if (stopRef.current) { addLog('已中止，保留已生成的草稿'); break }
      setProgress({ done: i, total: chunks.length })
      try {
        let parsed: { cards: { front: string; back: string; tags: string[]; note: string; confidence?: number }[]; rejected: number }
        if (mode === 'rule') {
          const cs = ruleParse(chunks[i])
          parsed = { cards: cs, rejected: 0 }
        } else {
          const raw = await chatOnce(setting, [
            { role: 'system', content: AI_SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(chunks[i], { subject: subject.trim() || undefined, maxCards: maxCards || undefined }) },
          ])
          parsed = parseAiCards(raw)
        }
        const ds = toDrafts(parsed.cards, `第 ${i + 1} 块`, key)
        key += ds.length
        collected.push(...ds)
        addLog(`第 ${i + 1}/${chunks.length} 块：${ds.length} 张${parsed.rejected ? `（丢弃 ${parsed.rejected} 条不完整）` : ''}`)
      } catch (e) {
        addLog(`第 ${i + 1}/${chunks.length} 块失败：${friendlyError(e, setting)}`, true)
      }
      setProgress({ done: i + 1, total: chunks.length })
    }

    const marked = markDuplicates(collected, cards.map((c) => ({ id: c.id, front: c.front, back: c.back })))
    setDrafts(marked)
    setLocalText({})
    setRunning(false)
    const s = summarize(marked)
    addLog(`完成：${s.total} 张，默认勾选 ${s.selected} 张，重复 ${s.dup} 张，低置信 ${s.low} 张`, s.total === 0)
  }

  const patch = (k: string, p: Partial<CardDraft>) =>
    setDrafts((prev) => prev.map((d) => (d.key === k ? { ...d, ...p } : d)))
  const editLocal = (k: string, p: LocalEdit) =>
    setLocalText((prev) => ({ ...prev, [k]: { ...prev[k], ...p } }))

  const setAll = (on: boolean) => setDrafts((prev) => prev.map((d) => ({ ...d, selected: on })))

  const doImport = async () => {
    const picked = drafts.filter((d) => d.selected)
    if (!picked.length || importing) return
    setImporting(true)
    try {
      const final = picked
        .map((d) => {
          const e = localText[d.key]
          return {
            ...d,
            front: e?.front !== undefined ? textToHtml(e.front) : d.front,
            back: e?.back !== undefined ? textToHtml(e.back) : d.back,
            tags: e?.tags !== undefined ? splitTags(e.tags) : d.tags,
          }
        })
        .filter((d) => plainOf(d.front))
      if (!final.length) { addLog('勾选的卡片正面都是空的，没有导入', true); return }
      const n = await onImport(final, nodeId, typeId, splitTags(extraTags))
      addLog(`已导入 ${n} 张到「${nodeOptions.find((o) => o.id === nodeId)?.label.trim() || '未分区'}」`)
      setDrafts([])
      setLocalText({})
    } catch (e) {
      addLog(`导入失败：${e instanceof Error ? e.message : String(e)}`, true)
    } finally {
      setImporting(false)
    }
  }

  const runningLabel = running
    ? `正在生成 ${progress.done}/${progress.total} 块…`
    : drafts.length ? `已生成 ${stat.total} 张` : ''

  return (
    <div className="ai-panel">
      <div className="ai-head">
        <div>
          <h2>AI 制卡台 <small>把材料拆成卡片，逐张校对再入库</small></h2>
          <p className="desc">
            模型只提供草稿。重复的会被标出来默认不勾选，缺答案的会提示；入库前每一张都能改。
          </p>
        </div>
        <div className="ai-head-right">
          <span className="ai-model">
            模型：{aiSetting.provider === 'ollama' ? 'Ollama' : 'OpenAI 兼容'} · {aiSetting.model || '未选择'}
          </span>
          <button className="btn sm" disabled={modelBusy || running} onClick={() => void pickModel()}>
            {modelBusy ? '测试中…' : '测试连接 / 选模型'}
          </button>
          <button className="btn sm ghost" onClick={onOpenSettings}>模型设置</button>
          <button className="btn sm ghost" onClick={onClose}>关闭</button>
        </div>
      </div>

      <section className="ai-step">
        <div className="ai-step-title"><b>1</b> 材料</div>
        <textarea
          className="ai-source"
          placeholder={'把教材/笔记片段粘进来。也可以按「问题 ||| 答案」一行一条，用 --- 分卡（规则模式）。'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="ai-row">
          <button className="btn sm" onClick={() => void loadFile()}>读取文本文件</button>
          <button className="btn sm ghost" disabled={!text} onClick={() => { setText(''); setDrafts([]); setLocalText({}); setLogs([]) }}>清空</button>
          <span className="desc">
            {text.length} 字 · {chunks.length} 块
            {chunks.length > 0 && ` · 预计每块约 ${Math.round(text.length / chunks.length)} 字`}
          </span>
          <div className="spacer" />
          <label className="desc" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            方式
            <select value={mode} onChange={(e) => setMode(e.target.value as 'ai' | 'rule')}>
              <option value="ai">模型拆卡</option>
              <option value="rule">规则切分（不连模型）</option>
            </select>
          </label>
          {mode === 'ai' && (
            <>
              <input className="ai-mini" placeholder="学科（可选）" value={subject} onChange={(e) => setSubject(e.target.value)} />
              <input
                className="ai-mini" type="number" min={0} max={50} placeholder="每块最多几张"
                value={maxCards || ''} onChange={(e) => setMaxCards(Math.max(0, Number(e.target.value) || 0))}
              />
            </>
          )}
          <button className="btn primary" disabled={running || !chunks.length} onClick={() => void run()}>
            {running ? '生成中…' : '开始生成'}
          </button>
          {running && <button className="btn sm" onClick={() => { stopRef.current = true }}>中止</button>}
        </div>
        {(running || logs.length > 0) && (
          <>
            {running && (
              <div className="ai-progress">
                <div className="ai-progress-bar" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
            )}
            <div className="ai-logs">
              {logs.map((l, i) => (
                <div key={i} className={l.bad ? 'bad' : ''}>{l.text}</div>
              ))}
            </div>
          </>
        )}
        {!running && runningLabel && <p className="hint">{runningLabel}</p>}
      </section>

      {drafts.length > 0 && (
        <section className="ai-step">
          <div className="ai-step-title"><b>2</b> 校对</div>
          <div className="ai-row ai-summary">
            <span>共 <b>{stat.total}</b> 张</span>
            <span>勾选 <b>{stat.selected}</b></span>
            {stat.dup > 0 && <span className="warn">重复 <b>{stat.dup}</b></span>}
            {stat.low > 0 && <span className="warn">低置信 <b>{stat.low}</b></span>}
            <span className="desc">存疑的可以先不勾，改好了再勾</span>
            <div className="spacer" />
            <button className="btn sm" onClick={() => setAll(true)}>全选</button>
            <button className="btn sm" onClick={() => setAll(false)}>全不选</button>
            <button
              className="btn sm ghost"
              onClick={() => { setDrafts((prev) => prev.filter((d) => !d.selected)); setLocalText({}) }}
            >删掉未勾选</button>
          </div>

          <div className="ai-list">
            {drafts.map((d, i) => {
              const e = localText[d.key] ?? {}
              const frontText = e.front ?? plainOf(d.front)
              const backText = e.back ?? plainOf(d.back)
              const tagText = e.tags ?? d.tags.join('，')
              return (
                <div key={d.key} className={`ai-card ${d.selected ? '' : 'off'}`}>
                  <div className="ai-card-head">
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={d.selected}
                        onChange={(ev) => patch(d.key, { selected: ev.target.checked })}
                      />
                      #{i + 1}
                    </label>
                    {typeof d.confidence === 'number' && (
                      <span className={`ai-conf ${d.confidence < 0.6 ? 'low' : ''}`}>置信 {(d.confidence * 100).toFixed(0)}%</span>
                    )}
                    {d.dupOf && <span className="ai-tag warn">疑似重复</span>}
                    {!backText.trim() && <span className="ai-tag warn">缺答案</span>}
                    {d.chunk && <span className="ai-tag ghost">{d.chunk}</span>}
                    <div className="spacer" />
                    <button className="btn sm ghost" onClick={() => setDrafts((prev) => prev.filter((x) => x.key !== d.key))}>删除</button>
                  </div>
                  {d.dupOf && (
                    <div className="ai-dup-note">
                      与「{d.dupOf}」重复 —— 默认不导入；确认是新卡就手动勾上。
                    </div>
                  )}
                  <div className="ai-field">
                    <span className="ai-field-label">正面</span>
                    <AutoTextarea value={frontText} onChange={(v) => { editLocal(d.key, { front: v }); if (!d.selected && v.trim()) patch(d.key, { selected: true }) }} />
                  </div>
                  <div className="ai-field">
                    <span className="ai-field-label">背面</span>
                    <AutoTextarea value={backText} placeholder="（空 = 只有正面）" onChange={(v) => editLocal(d.key, { back: v })} />
                  </div>
                  <div className="ai-field">
                    <span className="ai-field-label">标签</span>
                    <input className="ai-input" value={tagText} placeholder="用逗号分隔" onChange={(ev) => editLocal(d.key, { tags: ev.target.value })} />
                  </div>
                  {d.note && <div className="desc ai-note">依据：{d.note}</div>}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {drafts.length > 0 && (
        <section className="ai-step ai-foot">
          <div className="ai-step-title"><b>3</b> 入库</div>
          <div className="ai-row">
            <label className="desc" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              分区
              <select value={nodeId ?? ''} onChange={(e) => setNodeId(e.target.value || null)}>
                <option value="">（未分区）</option>
                {nodeOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </label>
            <label className="desc" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              牌型
              <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {noteTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <input className="ai-mini" placeholder="附加标签（可选）" value={extraTags} onChange={(e) => setExtraTags(e.target.value)} />
            <div className="spacer" />
            <button className="btn primary" disabled={!stat.selected || importing} onClick={() => void doImport()}>
              {importing ? '写入中…' : `导入 ${stat.selected} 张`}
            </button>
          </div>
          <p className="hint">
            导入的卡片按「未学习」入库，不进背诵队列；要背的话在卡片列表里勾选加入即可。
          </p>
        </section>
      )}
    </div>
  )
}

function AutoTextarea({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 320)}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      className="ai-input"
      rows={2}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

function splitTags(s: string): string[] {
  return s.split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean)
}

function stamp(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

/** 分区前序（与侧边栏一致），带缩进，方便在下拉里认出层级 */
function flattenTree(tree: Tree): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const n of sortedNodes(tree)) {
      if ((n.parent ?? null) !== parent) continue
      out.push({ id: n.id, label: `${'　'.repeat(depth)}${depth ? '└ ' : ''}${n.name}` })
      walk(n.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}
