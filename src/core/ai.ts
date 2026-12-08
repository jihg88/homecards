// AI 制卡台的核心：全部是纯函数，模型只负责"从这段材料里读出卡片"，
// 切块、解析、兜底、去重都在这里做，出错也能在界面上改好再入库。
//
// 设计取舍：
// - 不信任模型输出。围栏、前后废话、尾逗号、字段别名都要吸收掉，解析失败的块单独报错而不是整批丢弃。
// - 规则模式（不连模型）必须永远可用：粘贴「问题|||答案」也能出卡，这样没装 Ollama 时功能不至于废掉。

export interface AiCard {
  front: string          // 纯文本（入 draft 时再转 HTML）
  back: string
  tags: string[]
  note: string           // 来源/置信度说明，落到卡片备注
  confidence?: number    // 0~1，模型自评；仅用于排序展示
}

export interface CardDraft extends AiCard {
  key: string            // 草稿内的稳定标识（渲染用）
  selected: boolean      // 是否入库
  dupOf?: string        // 撞上的已有卡 id，或 "本条第 N 张（同批重复）"
  edited?: boolean       // 人工动过（改过就不再被模型重跑覆盖）
  chunk?: string         // 来自第几块，便于回头核对原文
}

/* -------------------------------------------------- 切块 */

/** 按行切块：优先在空行断开，超长单行按句末标点切。块太大模型容易漏题，太小又割裂上下文。 */
export function splitChunks(text: string, maxChars = 1600): string[] {
  const src = text.replace(/\r\n?/g, '\n')
  if (!src.trim()) return []
  const lines = src.split('\n')
  const chunks: string[] = []
  let buf: string[] = []
  let len = 0
  const flush = () => {
    const s = buf.join('\n').trim()
    if (s) chunks.push(s)
    buf = []
    len = 0
  }
  for (const line of lines) {
    if (line.length > maxChars) {
      flush()
      for (const piece of cutLongLine(line, maxChars)) chunks.push(piece)
      continue
    }
    const blank = line.trim() === ''
    // 空行且已经攒了过半：这里断，尽量让每块是完整的段落群
    if (blank && len >= maxChars * 0.55) { flush(); continue }
    buf.push(line)
    len += line.length + 1
    if (len >= maxChars) flush()
  }
  flush()
  // 碎块并回前一块（否则最后几行单独成块，模型只看到半道题）
  const out: string[] = []
  for (const c of chunks) {
    if (out.length && c.length < 120) out[out.length - 1] += '\n' + c
    else if (c.trim()) out.push(c)
  }
  return out
}

/** 单行超长（比如整段复制过来的无换行文本）：按中文句末标点尽量切，切不动就硬切 */
export function cutLongLine(line: string, maxChars: number): string[] {
  const out: string[] = []
  let rest = line
  while (rest.length > maxChars) {
    const win = rest.slice(0, maxChars)
    const m = Math.max(
      win.lastIndexOf('。'), win.lastIndexOf('！'), win.lastIndexOf('？'),
      win.lastIndexOf('；'), win.lastIndexOf('. '), win.lastIndexOf('; '),
    )
    const cut = m > maxChars * 0.5 ? m + 1 : maxChars
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut)
  }
  if (rest.trim()) out.push(rest.trim())
  return out
}

/* -------------------------------------------------- 提示词 */

export const AI_SYSTEM_PROMPT = [
  '你是一名严谨的闪卡制作者，负责把学习材料拆成"一卡一事实"的卡片。',
  '',
  '硬性要求：',
  '1. 一张卡只考一个知识点。不要出现"下列说法正确的是"这种一次考四个选项的卡，宁可拆成多张。',
  '2. 正面是问题或提示（问得出、答得上），背面是简洁答案（1~3 句）。',
  '3. 只使用材料里明确出现的内容，不要补充材料外的知识。材料里没有的答案就留空，不要编。',
  '4. 公式用纯文本或 LaTeX（行内用 \\(...\\)），不要用 Markdown 表格。',
  '5. 不要输出解释、标题、序列号以外的任何文字。',
  '',
  '输出格式：严格 JSON，形如',
  '{"cards":[{"front":"问题","back":"答案","tags":["标签"],"note":"依据原文哪一句","confidence":0.9}]}',
  '没有可做的卡就输出 {"cards":[]}。',
].join('\n')

export interface PromptOptions {
  subject?: string        // 学科提示，能明显提升术语准确度
  maxCards?: number       // 单块最多出几张
  tags?: string[]         // 固定附加标签
}

export function buildUserPrompt(chunk: string, opt: PromptOptions = {}): string {
  const lines: string[] = []
  if (opt.subject) lines.push(`学科：${opt.subject}`)
  if (opt.maxCards && opt.maxCards > 0) lines.push(`这一段最多输出 ${opt.maxCards} 张卡，宁少勿滥。`)
  if (opt.tags?.length) lines.push(`每张卡都附上这些标签：${opt.tags.join('、')}`)
  lines.push('材料开始 >>>')
  lines.push(chunk)
  lines.push('<<< 材料结束')
  return lines.join('\n')
}

/* -------------------------------------------------- 解析 */

/** 从模型输出里挖出 JSON：先剥 ``` 围栏，再按括号配对截取第一段完整结构 */
export function extractJsonText(raw: string): string {
  let s = raw.trim()
  const fence = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/)
  if (fence) s = fence[1].trim()
  const start = s.search(/[[{]/)
  if (start < 0) throw new Error('模型没有返回 JSON')
  const sliced = balancedSlice(s, start)
  if (!sliced) throw new Error('模型返回的 JSON 不完整（括号没闭合）')
  return sliced
}

function balancedSlice(s: string, start: number): string | null {
  const open = s[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < s.length; i++) {
    const ch = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return s.slice(start, i + 1)
    }
  }
  return null
}

/**
 * 容忍常见的模型手滑。注意要分级：中文引号替换是"最后手段"——
 * 答案正文里经常出现「所谓“分数”」，把它换成 ASCII 引号会把字符串提前截断，
 * 所以只在原样和去尾逗号都解析不了时，才动引号。
 */
function repairJson(s: string): string {
  return s.replace(/,\s*([\]}])/g, '$1')
}

function parseWithFallbacks(text: string): unknown {
  const attempts = [
    text,
    repairJson(text),
    repairJson(text).replace(/[“”]/g, '"'),
  ]
  let lastErr: unknown = null
  for (const a of attempts) {
    try {
      return JSON.parse(a)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('JSON 解析失败')
}

function pickStr(o: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = o[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

function pickTags(o: Record<string, unknown>): string[] {
  const v = o.tags ?? o.tag ?? o.labels
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean)
  if (typeof v === 'string') return v.split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean)
  return []
}

/**
 * 解析模型返回 → 卡片。任何一条缺 front 或 back 都丢掉（半张卡入库只会让人困惑），
 * 但会把它记进 rejected 里，界面上能看见"模型这轮丢了什么"。
 */
export function parseAiCards(raw: string): { cards: AiCard[]; rejected: number } {
  const json = extractJsonText(raw)
  let data: unknown
  try {
    data = parseWithFallbacks(json)
  } catch (e) {
    throw new Error(`JSON 解析失败（模型输出不合法，可重试这一块或把「单块字数」调小）：${e instanceof Error ? e.message : String(e)}`)
  }
  const list: unknown[] = Array.isArray(data)
    ? data
    : (data && typeof data === 'object' && Array.isArray((data as { cards?: unknown[] }).cards))
      ? (data as { cards: unknown[] }).cards
      : []
  const cards: AiCard[] = []
  let rejected = 0
  for (const item of list) {
    if (!item || typeof item !== 'object') { rejected++; continue }
    const o = item as Record<string, unknown>
    const front = pickStr(o, ['front', 'question', 'q', 'prompt', '正面', '问题'])
    const back = pickStr(o, ['back', 'answer', 'a', 'response', '背面', '答案'])
    if (!front || !back) { rejected++; continue }
    const conf = typeof o.confidence === 'number' ? Math.max(0, Math.min(1, o.confidence)) : undefined
    cards.push({
      front,
      back,
      tags: pickTags(o),
      note: pickStr(o, ['note', 'remark', 'source', 'explain', 'explanation', '备注', '解析']),
      confidence: conf,
    })
  }
  return { cards, rejected }
}

/* -------------------------------------------------- 规则模式（不连模型） */

const ANSWER_MARK = /^\s*(?:a|ans|answer|答|答案)\s*[:：]\s*/i
const QUESTION_MARK = /^\s*(?:q|que|question|问|问题)\s*[:：]\s*/i
const INLINE_SEP = /\s*(?:\|\|\||\|==\||==>|=>|\t|\s\|\s)\s*/

/**
 * 不依赖模型的解析，认这几种写法（混用也行）：
 *   Q: 问题 / A: 答案
 *   问题 ||| 答案
 *   问题<Tab>答案
 * 分隔卡片：一行 --- 或连续空行。末尾 #标签 会被抽成标签。
 */
export function ruleParse(text: string): AiCard[] {
  const src = text.replace(/\r\n?/g, '\n')
  const blocks = src.split(/^\s*-{3,}\s*$/m).flatMap((seg) => seg.split(/\n\s*\n/))
  const cards: AiCard[] = []
  for (const rawBlock of blocks) {
    const block = rawBlock.trim()
    if (!block) continue
    const tags: string[] = []
    // 抽行内 #标签（字母数字中文，不含标点）
    const cleaned = block.replace(/(^|\s)#([^\s#，。、,]{1,12})/g, (_m, p: string, t: string) => {
      if (!tags.includes(t)) tags.push(t)
      return p
    })
    const lines = cleaned.split('\n')
    const answerIdx = lines.findIndex((l) => ANSWER_MARK.test(l))
    let front = ''
    let back = ''
    if (answerIdx >= 0) {
      front = lines.slice(0, answerIdx).map((l) => l.replace(QUESTION_MARK, '')).join('\n').trim()
      back = lines.slice(answerIdx).map((l) => l.replace(ANSWER_MARK, '')).join('\n').trim()
    } else if (INLINE_SEP.test(cleaned)) {
      const parts = cleaned.split(INLINE_SEP)
      front = (parts[0] ?? '').replace(QUESTION_MARK, '').trim()
      back = parts.slice(1).join('\n').trim()
    } else {
      // 没分隔符：整块当正面，背面留空 —— 这类"只剩题干"的块正好交给模型补答案
      front = cleaned.replace(QUESTION_MARK, '').trim()
    }
    if (!front) continue
    cards.push({ front, back, tags, note: '规则切分' })
  }
  return cards
}

/* -------------------------------------------------- 文本 → HTML */

export function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 纯文本转卡片正文用的 HTML：保留段落与换行，粗体与行内代码给一点基本支持。
 * 公式原样留着（当前版本不渲染 LaTeX，将来接 KaTeX 时不用再改数据结构）。
 */
export function textToHtml(text: string): string {
  const t = text.replace(/\r\n?/g, '\n').trim()
  if (!t) return ''
  const paras = t.split(/\n{2,}/)
  return paras
    .map((p) => {
      const body = p.split('\n').map((line) => inline(line)).join('<br>')
      return `<p>${body}</p>`
    })
    .join('')
}

function inline(line: string): string {
  let s = escHtml(line)
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
  return s
}

/** 去标签 + 压空白 + 小写：判重与判空都靠它 */
export function plainOf(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function dupKey(front: string, back: string): string {
  const norm = (s: string) => plainOf(s).toLowerCase().replace(/[\s\u3000]/g, '')
  return `${norm(front)}|${norm(back)}`
}

/**
 * 标出重复：先跟库里已有的比（撞上就是真重复，默认不勾选），
 * 再比同批（模型在同一块里常常前后重复出同一张卡）。
 */
export function markDuplicates(
  drafts: CardDraft[],
  existing: { id: string; front: string; back: string }[],
): CardDraft[] {
  const byKey = new Map<string, string>()
  for (const c of existing) {
    const k = dupKey(c.front, c.back)
    if (!byKey.has(k)) byKey.set(k, c.id)
  }
  // 只按正面判重也很重要：同一道题换个说法答案不同，仍然算重复
  const frontOnly = new Map<string, string>()
  for (const c of existing) {
    const k = plainOf(c.front).toLowerCase().replace(/[\s\u3000]/g, '')
    if (k && !frontOnly.has(k)) frontOnly.set(k, c.id)
  }
  const batch = new Map<string, number>()
  return drafts.map((d, i) => {
    const k = dupKey(d.front, d.back)
    const fk = plainOf(d.front).toLowerCase().replace(/[\s\u3000]/g, '')
    const hit = byKey.get(k) ?? frontOnly.get(fk)
    const prev = batch.get(k)
    if (!batch.has(k)) batch.set(k, i + 1)
    if (hit) return { ...d, dupOf: hit, selected: false }
    if (prev !== undefined) return { ...d, dupOf: `同批第 ${prev} 张`, selected: false }
    return { ...d, dupOf: undefined, selected: d.selected }
  })
}

/** 生成草稿：把模型结果统一转成带 HTML 正文、默认勾选的 draft */
export function toDrafts(cards: AiCard[], chunkLabel?: string, startKey = 0): CardDraft[] {
  return cards.map((c, i) => ({
    key: `d${startKey + i}`,
    front: textToHtml(c.front),
    back: textToHtml(c.back),
    tags: c.tags,
    note: c.note,
    confidence: c.confidence,
    selected: Boolean(plainOf(c.front)),
    chunk: chunkLabel,
  }))
}

/** 界面上给用户看的摘要：几张卡、平均置信度、几处疑似重复 */
export function summarize(drafts: CardDraft[]): { total: number; selected: number; dup: number; low: number } {
  return {
    total: drafts.length,
    selected: drafts.filter((d) => d.selected).length,
    dup: drafts.filter((d) => d.dupOf).length,
    low: drafts.filter((d) => typeof d.confidence === 'number' && d.confidence < 0.6).length,
  }
}
