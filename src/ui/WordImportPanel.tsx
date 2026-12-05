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

/**
 * 解析粘贴的单词表（纯规则，不依赖 AI）。
 * 能处理 OCR 常见的"多词粘连、换行错乱、页码混入"：
 * 1) 先清掉页码 p.4、Unit/Unitl 标题；
 * 2) 把整段当成一个字符串，用"英文串 + 中文串"配对扫描，
 *    因此 "north北方;北方的northeast东北方;" 会被拆成两条；
 * 3) 英文串允许 空格/连字符/撇号/省略号（短语：look for、go to ... for help）。
 */
export function parseWordList(text: string, allowNoChinese: boolean): WordRow[] {
  const out: WordRow[] = []
  const seen = new Set<string>()

  let s = text.replace(/\r?\n/g, ' ').replace(/\u3000/g, ' ')
  // 去掉音标 /nem/ /naIs/ /'grenfa:da(r)/（含全角斜杠），这类内容 OCR 出来也不可靠
  s = s.replace(/[/∕／][^/∕／\n]{0,45}[/∕／]/g, ' ')
  s = s.replace(/[/∕／]\s*/g, ' ')              // 残留的孤立斜杠
  s = s.replace(/p\s*\.\s*\d+/gi, ' ')          // 页码 p.4
  s = s.replace(/\d+\s*$/, ' ')                 // 行尾孤立页码数字（在拼接后的尾部）
  s = s.replace(/\bunit[l1]?\s*\d*/gi, ' ')     // Unit1 / Unit l / Unitl
  s = s.replace(/\s{2,}/g, ' ')

  // 英文片段（可含多个单词，遇到中文即止） + 中文释义（到下一个英文前）
  const re = /([*]?\s*[A-Za-z][A-Za-z'’.\-]*(?:\s+(?:[A-Za-z][A-Za-z'’.\-]*|\.{2,}|…))*)\s*((?:[（(][^（）()]{0,24}[）)])?[\u4e00-\u9fa5][^A-Za-z]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    let word = m[1].replace(/^\*+\s*/, '').trim()
    let meaning = m[2].trim()
    // 清理尾部的空白/标点/残留数字
    meaning = meaning.replace(/\s*p?\.?\s*\d+\s*$/i, '').replace(/[\s，,;；:：*·•]+$/g, '')
    word = word.replace(/[\s.\-’']+$/g, '').replace(/\s+/g, ' ')
    if (!/[A-Za-z]/.test(word)) continue
    if (/^unit/i.test(word)) continue
    if (word.length > 40) continue
    if (!meaning) continue
    const key = word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ word, meaning })
  }

  // 兜底：允许无中文时，按行/空白抓纯英文词（仅在一条都没解析出时启用）
  if (out.length === 0 && allowNoChinese) {
    for (const raw of text.split(/\r?\n|[;；,，]/)) {
      const w = raw.replace(/^\s*\*+\s*/, '').replace(/p\s*\.\s*\d+/gi, '').trim()
      if (!/^[A-Za-z][A-Za-z'’.\- ]{0,38}$/.test(w)) continue
      if (/^unit/i.test(w)) continue
      const key = w.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ word: w, meaning: '' })
    }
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
          <p className="hint">识别到 <b>{rows.length}</b> 个单词。{rows.length > 0 && <span>示例：{rows.slice(0, 6).map((r) => r.word).join('、')}</span>}</p>
          {rows.length > 0 && (
            <div className="import-preview">
              {rows.slice(0, 30).map((r, i) => (
                <span className="import-chip" key={`${r.word}-${i}`} title={r.meaning}>
                  <b>{r.word}</b>{r.meaning ? ` ${r.meaning.slice(0, 10)}` : ''}
                </span>
              ))}
              {rows.length > 30 && <span className="import-chip more">…共 {rows.length} 个</span>}
            </div>
          )}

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
