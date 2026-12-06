// 粘贴文本 → 单词/释义解析。
// 规则解析（不依赖 AI），同时返回每条结果在原文里的位置，供界面做"原文高亮"核对。
//
// 高亮的难点是：解析前会把换行压成空格、删掉音标/页码，位置就丢了。
// 这里在每一步替换时都维护一张"规范化后的下标 → 原文下标"映射表，
// 所以高亮范围永远和真正会被导入的条目一致，不会出现"高亮了但没导入"。

export interface WordRow { word: string; meaning: string }

export interface WordSpan extends WordRow {
  /** 原文中单词/短语的起止（UTF-16 下标，左闭右开） */
  ws: number
  we: number
  /** 原文中释义的起止 */
  ms: number
  me: number
}

interface Norm {
  s: string
  /** 规范化串每个字符在原文里的下标 */
  idx: number[]
}

/** 用 repl 替换匹配到的片段，同时把位置映射一起搬过去 */
function applyRe(n: Norm, re: RegExp, repl = ' '): Norm {
  const s = n.s
  const out: string[] = []
  const idx: number[] = []
  const push = (from: number, to: number) => {
    for (let k = from; k < to; k++) { out.push(s[k]); idx.push(n.idx[k]) }
  }
  let last = 0
  if (!re.global) {
    re.lastIndex = 0
    const m = re.exec(s)
    if (!m || m[0].length === 0) return n
    push(0, m.index)
    for (const ch of repl) { out.push(ch); idx.push(n.idx[m.index] ?? 0) }
    push(m.index + m[0].length, s.length)
    return { s: out.join(''), idx }
  }
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    if (m[0].length === 0) { re.lastIndex++; continue }
    push(last, m.index)
    for (const ch of repl) { out.push(ch); idx.push(n.idx[m.index] ?? 0) }
    last = m.index + m[0].length
  }
  push(last, s.length)
  return { s: out.join(''), idx }
}

/**
 * 规范化：换行/全角空格压成空格、删音标与页码、清 Unit 标题、合并多余空格。
 * 顺序与旧版解析完全一致（OCR 结果就是靠这些规则救回来的）。
 */
function normalize(text: string): Norm {
  let n: Norm = { s: text, idx: text.split('').map((_c, i) => i) }
  n = applyRe(n, /\r?\n/g, ' ')
  n = applyRe(n, /\u3000/g, ' ')
  // /nem/ 这类音标。必须非贪婪：一行里常有 run/rAn/(过去式ran/ren/) 这种相邻音标，
  // 贪婪匹配会从第一个 / 一路吃到最后一个 /，把中间的 (过去式ran 一起删掉，整条词就没了。
  n = applyRe(n, /[/∕／][^/∕／\n]{0,32}?[/∕／]/g, ' ')
  n = applyRe(n, /[/∕／]\s*/g, ' ')                     // 孤立斜杠
  n = applyRe(n, /p\s*\.\s*\d+/gi, ' ')                 // 页码 p.4
  n = applyRe(n, /\d+\s*$/g, ' ')                       // 行尾孤立页码
  n = applyRe(n, /\bunit[l1]?\s*\d*/gi, ' ')            // Unit1 / Unit l
  n = applyRe(n, /\s{2,}/g, ' ')
  return n
}

// 括号与中文之间允许留空格：OCR 文本里「(过去式ran ) 跑」这种被页码/音标隔开的情况很常见，
// 不留 \s* 的话整条词都会匹配失败（run / read / sing / win 就是这么丢的）。
const WORD_RE = /([*]?\s*[A-Za-z][A-Za-z'’.\-]*(?:\s+(?:[A-Za-z][A-Za-z'’.\-]*|\.{2,}|…))*)\s*((?:[（(][^（）()]{0,24}[）)])?\s*[\u4e00-\u9fa5][^A-Za-z]*)/g

/** 去掉片段两端的空白与星号，返回相对偏移 */
function trimRange(base: number, str: string): [number, number] {
  let a = 0
  let b = str.length
  while (a < b && /[\s*]/.test(str[a])) a++
  while (b > a && /\s/.test(str[b - 1])) b--
  return [base + a, base + b]
}

function cleanMeaning(raw: string): string {
  return raw.trim()
    .replace(/\s*p?\.?\s*\d+\s*$/i, '')
    // 换行压成空格后，分号/括号两侧常残留空格：「不快乐的; 难过的」→「不快乐的;难过的」
    .replace(/\s*([;；,，、。！？!?）)])\s*/g, '$1')
    .replace(/\s*([（(])\s*/g, '$1')
    .replace(/\s{2,}/g, ' ')
    // 尾部标点（OCR 文本常以句号收尾）
    .replace(/[\s，,;；:：*·•。.、!！?？]+$/g, '')
}

function cleanWord(raw: string): string {
  return raw.replace(/^\*+\s*/, '').trim()
    .replace(/[\s.\-’']+$/g, '')
    .replace(/\s+/g, ' ')
}

export function parseWordSpans(text: string, allowNoChinese: boolean): WordSpan[] {
  const n = normalize(text)
  const s = n.s
  const spans: WordSpan[] = []
  const seen = new Set<string>()
  const re = new RegExp(WORD_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const g1 = m[1] ?? ''
    const g2 = m[2] ?? ''
    if (!g1 || !g2) continue
    const word = cleanWord(g1)
    const meaning = cleanMeaning(g2)
    if (!/[A-Za-z]/.test(word)) continue
    if (/^unit/i.test(word)) continue
    if (word.length > 40) continue
    if (!meaning) continue
    const key = word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const wLocal = m[0].indexOf(g1)
    const mLocal = m[0].indexOf(g2, wLocal + g1.length)
    const [wa, wb] = trimRange(m.index + (wLocal < 0 ? 0 : wLocal), g1)
    const [ma, mb] = trimRange(m.index + (mLocal < 0 ? wLocal + g1.length : mLocal), g2)
    // 词不可能是某个更长 token 的中间片段：OCR 的 "s0on/su:n/很快" 压成 "s0on 很快" 后，
    // 正则会把 "on" 当成单词（前面紧邻数字 0）。这类一律丢掉，别往库里塞垃圾词。
    if (wa > 0 && /[A-Za-z0-9_]/.test(s[wa - 1])) continue
    const at = (k: number) => n.idx[Math.min(Math.max(k, 0), n.idx.length - 1)] ?? 0
    spans.push({ word, meaning, ws: at(wa), we: at(Math.max(wa, wb - 1)) + 1, ms: at(ma), me: at(Math.max(ma, mb - 1)) + 1 })
  }

  // 兜底：允许无中文时，按行/分号抓纯英文词（仅在一条都没解析出时启用）
  if (spans.length === 0 && allowNoChinese) {
    let cursor = 0
    for (const raw of text.split(/\r?\n|[;；,，]/)) {
      const w = cleanWord(raw.replace(/p\s*\.\s*\d+/gi, ''))
      const hit = w && /^[A-Za-z][A-Za-z'’.\- ]{0,38}$/.test(w) && !/^unit/i.test(w) ? w : ''
      if (hit) {
        const key = hit.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          const from = s.indexOf(hit, 0)
          const ws = from >= 0 ? (n.idx[from] ?? cursor) : cursor
          spans.push({ word: hit, meaning: '', ws, we: ws + hit.length, ms: ws + hit.length, me: ws + hit.length })
        }
      }
      cursor += raw.length + 1
    }
  }
  return spans
}

/** 只要条目（导入用），与高亮共用同一套规则 */
export function parseWordList(text: string, allowNoChinese: boolean): WordRow[] {
  return parseWordSpans(text, allowNoChinese).map(({ word, meaning }) => ({ word, meaning }))
}

/** 统计"完全没被识别到"的行（给用户定位漏在哪里）；纯页码/单元标题行不算漏 */
export function unmatchedLineCount(text: string, spans: WordSpan[]): number {
  if (!text.trim()) return 0
  const ranges = spans.map((s) => [Math.min(s.ws, s.ms), Math.max(s.we, s.me)] as const)
  let offset = 0
  let miss = 0
  for (const line of text.split(/\r?\n/)) {
    const start = offset
    const end = offset + line.length
    offset = end + 1
    if (!line.trim()) continue
    if (/^[\s.]*(?:p\s*\.?\s*\d+|unit\s*\d+|[\d\s.。、]+)$/i.test(line)) continue
    const touched = ranges.some(([a, b]) => a < end && b > start)
    if (!touched) miss++
  }
  return miss
}
