import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Tree } from '../core/model'
import { sortedNodes } from '../core/filter'
import { parseWordSpans, unmatchedLineCount, type WordRow, type WordSpan } from '../core/wordtext'

export type { WordRow }
export { parseWordList } from '../core/wordtext'

export interface ImportItem {
  word: string
  meaning: string
  status: 'ok' | 'skip' | 'fail'
  reason?: string
}

interface Props {
  tree: Tree
  defaultPartition: string | null
  onClose: () => void
  onImport: (
    rows: WordRow[],
    partitionId: string | null,
    opts: { audio: boolean },
    progress: (done: number, total: number, msg: string) => void,
    shouldStop: () => boolean,
  ) => Promise<{ ok: number; skip: number; fail: number; items: ImportItem[] }>
}

/** 原文高亮：黄=单词，绿=释义，灰=没识别到的内容 */
function HighlightedText({ text, spans }: { text: string; spans: WordSpan[] }) {
  const nodes: ReactNode[] = []
  let cursor = 0
  const sorted = [...spans].sort((a, b) => Math.min(a.ws, a.ms) - Math.min(b.ws, b.ms))
  sorted.forEach((sp, i) => {
    if (sp.ws < cursor) return
    if (sp.ws > cursor) nodes.push(<span className="hl-plain" key={`p${i}`}>{text.slice(cursor, sp.ws)}</span>)
    nodes.push(<mark className="hl-word" key={`w${i}`} title={sp.meaning}>{text.slice(sp.ws, sp.we)}</mark>)
    if (sp.ms > sp.we) nodes.push(<span className="hl-plain" key={`g${i}`}>{text.slice(sp.we, sp.ms)}</span>)
    if (sp.me > sp.ms) nodes.push(<mark className="hl-mean" key={`m${i}`}>{text.slice(sp.ms, sp.me)}</mark>)
    cursor = Math.max(sp.we, sp.me)
  })
  if (cursor < text.length) nodes.push(<span className="hl-plain" key="tail">{text.slice(cursor)}</span>)
  return <>{nodes}</>
}

export default function WordImportPanel({ tree, defaultPartition, onClose, onImport }: Props) {
  const [text, setText] = useState('')
  const [partition, setPartition] = useState<string>(defaultPartition ?? '')
  const [audio, setAudio] = useState(true)
  const [allowNoChinese, setAllowNoChinese] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0, msg: '' })
  const [result, setResult] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [items, setItems] = useState<ImportItem[] | null>(null)
  const [filter, setFilter] = useState<'all' | 'fail' | 'skip'>('all')
  let stopFlag = false

  const spans = useMemo(() => parseWordSpans(text, allowNoChinese), [text, allowNoChinese])
  const rows = useMemo<WordRow[]>(() => spans.map(({ word, meaning }) => ({ word, meaning })), [spans])
  const missedLines = useMemo(() => unmatchedLineCount(text, spans), [text, spans])
  const chips = showAll ? rows : rows.slice(0, 30)

  const start = async () => {
    if (rows.length === 0) return
    setRunning(true); setResult(''); setItems(null); stopFlag = false
    setProgress({ done: 0, total: rows.length, msg: '准备中…' })
    try {
      const r = await onImport(rows, partition || null, { audio },
        (done, total, msg) => setProgress({ done, total, msg }),
        () => stopFlag,
      )
      setItems(r.items ?? [])
      setResult(`完成：新增 ${r.ok} 张，跳过重复 ${r.skip} 张，失败 ${r.fail} 张`)
    } catch (e) {
      setResult(`导入出错：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setRunning(false)
    }
  }

  const copyFailed = async () => {
    const fails = (items ?? []).filter((i) => i.status === 'fail')
    const lines = fails.map((i) => `${i.word}\t${i.meaning}\t${i.reason ?? ''}`).join('\n')
    try {
      await navigator.clipboard.writeText(lines)
      setResult(`已复制 ${fails.length} 条失败清单，可直接粘回文本框重试`)
    } catch {
      setResult(`复制失败，失败清单：\n${lines}`)
    }
  }

  const nodes = sortedNodes(tree)
  const depthOf = (id: string) => {
    let d = 0, cur = nodes.find((n) => n.id === id)?.parent ?? null
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) { guard.add(cur); d += 1; cur = nodes.find((n) => n.id === cur)?.parent ?? null }
    return d
  }

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0
  const list = (items ?? []).filter((i) => filter === 'all' || i.status === filter)

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !running) onClose() }}>
      <div className="modal" style={{ width: 940, maxWidth: '97vw' }}>
        <div className="modal-head">
          <span>📥 批量导入英语单词</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} disabled={running}>✕</button>
        </div>
        <div className="modal-body">
          <p className="hint" style={{ marginTop: 0 }}>
            把单词表粘到左边（每行：<code>english 中文释义</code>，可带 Unit 标题和页码，会自动忽略）。
            右边实时标出会被导入的内容：<b className="hl-legend word">黄色是单词</b>、<b className="hl-legend mean">绿色是释义</b>，
            灰色是你改完但没被识别到的部分。导入时会自动查询音标与发音音频并保存。
          </p>

          <div className="import-split">
            <div className="import-pane">
              <div className="field-label" style={{ margin: 0 }}>粘贴 / 编辑原文</div>
              <textarea
                className="import-area"
                placeholder={'north 北方；北方的\nnortheast 东北方\n*last 最近的'}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={running}
              />
            </div>
            <div className="import-pane">
              <div className="field-label" style={{ margin: 0 }}>
                原文高亮（核对哪一行生效了）
                <span className="hint" style={{ marginLeft: 8 }}>
                  识别 {rows.length} 条{missedLines > 0 ? ` · ${missedLines} 行整行没识别` : ''}
                </span>
              </div>
              <div className="hl-view">
                {text.trim()
                  ? <HighlightedText text={text} spans={spans} />
                  : <span className="hl-plain">（左边粘贴文本后这里会显示高亮）</span>}
              </div>
            </div>
          </div>

          <div className="import-row">
            <label className="field-label" style={{ margin: 0 }}>导入到分区</label>
            <select value={partition} onChange={(e) => setPartition(e.target.value)} disabled={running}>
              <option value="">（未分区）</option>
              {nodes.map((n) => <option key={n.id} value={n.id}>{'　'.repeat(depthOf(n.id))}{n.name}</option>)}
            </select>
            <label className="checkbox"><input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} disabled={running} /> 下载发音音频</label>
            <label className="checkbox"><input type="checkbox" checked={allowNoChinese} onChange={(e) => setAllowNoChinese(e.target.checked)} disabled={running} /> 允许无中文释义</label>
          </div>

          <p className="hint">
            识别到 <b>{rows.length}</b> 个单词。
            {rows.length > 0 && <span>示例：{rows.slice(0, 6).map((r) => r.word).join('、')}</span>}
          </p>
          {rows.length > 0 && (
            <>
              <div className={`import-preview ${showAll ? 'expanded' : ''}`}>
                {chips.map((r, i) => (
                  <span className="import-chip" key={`${r.word}-${i}`} title={r.meaning}>
                    <b>{r.word}</b>{r.meaning ? ` ${r.meaning.slice(0, 10)}` : ''}
                  </span>
                ))}
              </div>
              <button className="btn sm" style={{ marginTop: 6 }} onClick={() => setShowAll((v) => !v)}>
                {showAll ? '收起，只看前 30 个' : `展开全部 ${rows.length} 个`}
              </button>
            </>
          )}

          {(running || progress.total > 0) && (
            <>
              <div className="progress" style={{ margin: '8px 0' }}><div style={{ width: `${pct}%` }} /></div>
              <p className="hint">{progress.done}/{progress.total} · {progress.msg}</p>
            </>
          )}
          {result && <p className="hint" style={{ color: 'var(--primary)', whiteSpace: 'pre-wrap' }}>{result}</p>}

          {/* 逐条结果：批量导入最怕"以为都成功了"，所以把每一条的结局都列出来 */}
          {items && items.length > 0 && (
            <div className="import-result">
              <div className="content-head" style={{ padding: '8px 0 4px' }}>
                <span className="substat">
                  新增 {items.filter((i) => i.status === 'ok').length} ·
                  重复 {items.filter((i) => i.status === 'skip').length} ·
                  失败 {items.filter((i) => i.status === 'fail').length}
                </span>
                <div className="spacer" />
                <button className={`btn sm ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')}>全部</button>
                <button className={`btn sm ${filter === 'fail' ? 'primary' : ''}`} onClick={() => setFilter('fail')}>只看失败</button>
                <button className={`btn sm ${filter === 'skip' ? 'primary' : ''}`} onClick={() => setFilter('skip')}>只看重复</button>
                <button className="btn sm" onClick={() => void copyFailed()}>复制失败清单</button>
              </div>
              <div className="import-result-list">
                {list.length === 0 ? <p className="hint">这个筛选下没有条目。</p> : list.map((it, i) => (
                  <div className={`import-result-row ${it.status}`} key={`${it.word}-${i}`}>
                    <span className="ir-word">{it.word}</span>
                    <span className="ir-meaning">{it.meaning}</span>
                    <span className="ir-status">
                      {it.status === 'ok' ? '已新增' : it.status === 'skip' ? '重复，已跳过' : `失败${it.reason ? `：${it.reason}` : ''}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="hint">数量多时可分批导入；导入过程会逐条查询词典。</span>
          <div className="spacer" />
          {running
            ? <button className="btn" onClick={() => { stopFlag = true }}>停止</button>
            : <>
                <button className="btn" onClick={onClose}>关闭</button>
                <button className="btn primary" disabled={rows.length === 0} onClick={start}>开始导入</button>
              </>}
        </div>
      </div>
    </div>
  )
}
