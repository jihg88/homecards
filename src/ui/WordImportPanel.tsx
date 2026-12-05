import { useMemo, useState } from 'react'
import type { Tree } from '../core/model'
import { sortedNodes } from '../core/filter'

export interface WordRow { word: string; meaning: string }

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
  ) => Promise<{ ok: number; skip: number; fail: number }>
}

/** 解析粘贴的单词表：英文 + 中文释义（忽略 Unit 标题、页码） */
export function parseWordList(text: string, allowNoChinese: boolean): WordRow[] {
  const out: WordRow[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/^\s*\*+\s*/, '').trim()
    if (!line) continue
    // 去掉末尾页码 p. 8 / 8
    line = line.replace(/\s+p?\.?\s*\d+\s*$/i, '').trim()
    const cnIdx = line.search(/[\u4e00-\u9fa5]/)
    let word = '', meaning = ''
    if (cnIdx > 0) {
      word = line.slice(0, cnIdx).replace(/[\s.…·]+$/g, '').trim()
      meaning = line.slice(cnIdx).trim()
    } else if (cnIdx === 0) {
      continue // 纯中文行（如说明文字）
    } else if (allowNoChinese) {
      word = line
    } else {
      continue
    }
    // 英文合法性：至少一个字母，允许空格/连字符/撇号（短语）
    if (!/[A-Za-z]/.test(word)) continue
    if (/^unit\b/i.test(word)) continue
    if (word.length > 40) continue
    const key = word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ word, meaning })
  }
  return out
}

export default function WordImportPanel({ tree, defaultPartition, onClose, onImport }: Props) {
  const [text, setText] = useState('')
  const [partition, setPartition] = useState<string>(defaultPartition ?? '')
  const [audio, setAudio] = useState(true)
  const [allowNoChinese, setAllowNoChinese] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0, msg: '' })
  const [result, setResult] = useState('')
  let stopFlag = false

  const rows = useMemo(() => parseWordList(text, allowNoChinese), [text, allowNoChinese])

  const start = async () => {
    if (rows.length === 0) return
    setRunning(true); setResult(''); stopFlag = false
    setProgress({ done: 0, total: rows.length, msg: '准备中…' })
    try {
      const r = await onImport(rows, partition || null, { audio },
        (done, total, msg) => setProgress({ done, total, msg }),
        () => stopFlag,
      )
      setResult(`完成：新增 ${r.ok} 张，跳过重复 ${r.skip} 张，失败 ${r.fail} 张`)
    } catch (e) {
      setResult(`导入出错：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setRunning(false)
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

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !running) onClose() }}>
      <div className="modal" style={{ width: 640, maxWidth: '96vw' }}>
        <div className="modal-head">
          <span>📥 批量导入英语单词</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} disabled={running}>✕</button>
        </div>
        <div className="modal-body">
          <p className="hint" style={{ marginTop: 0 }}>
            把单词表粘贴到下面（每行：<code>english 中文释义</code>，可带 Unit 标题和页码，会自动忽略）。
            支持 OCR 后的文本；导入时会自动查询音标与发音音频并保存。
          </p>
          <textarea
            className="import-area"
            placeholder={'north 北方；北方的\nnortheast 东北方\n*last 最近的'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={running}
          />
          <div className="import-row">
            <label className="field-label" style={{ margin: 0 }}>导入到分区</label>
            <select value={partition} onChange={(e) => setPartition(e.target.value)} disabled={running}>
              <option value="">（未分区）</option>
              {nodes.map((n) => <option key={n.id} value={n.id}>{'　'.repeat(depthOf(n.id))}{n.name}</option>)}
            </select>
            <label className="checkbox"><input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} disabled={running} /> 下载发音音频</label>
            <label className="checkbox"><input type="checkbox" checked={allowNoChinese} onChange={(e) => setAllowNoChinese(e.target.checked)} disabled={running} /> 允许无中文释义</label>
          </div>
          <p className="hint">识别到 <b>{rows.length}</b> 个单词。{rows.length > 0 && <span>示例：{rows.slice(0, 3).map((r) => r.word).join('、')}</span>}</p>

          {(running || progress.total > 0) && (
            <>
              <div className="progress" style={{ margin: '8px 0' }}><div style={{ width: `${pct}%` }} /></div>
              <p className="hint">{progress.done}/{progress.total} · {progress.msg}</p>
            </>
          )}
          {result && <p className="hint" style={{ color: 'var(--primary)' }}>{result}</p>}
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
