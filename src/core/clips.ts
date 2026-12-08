// 古诗词 / 全文卡的「片段题」（0.6.1）
//
// 全文背诵卡（recite）按句切成若干片段，出「给上句补下句 / 给下句补上句」的选择题。
// 统计键 = 原卡 id + 片段序号（`c-abc#2`）：同一张卡的多句各自有自己的学习曲线，
// 也就是「一卡多用」。片段进度只存在 users/<uid>/clips/ 下，绝不写回卡片本身 ——
// 原卡的 sched 一动都不动。
import type { Card, Sched } from './model'
import { todayStr } from './model'
import { shuffle } from './shuffle'

export type ClipKind = 'next' | 'prev'

export interface ClipSet {
  /** 检测到的标题行，如「静夜思 · 李白」；没有就是 undefined */
  title?: string
  /** 片段：纯文本，保留句末标点 */
  clips: string[]
}

export type ClipProgress = Record<string, Sched>

const BREAK_TAGS = /<\/p\s*>|<\/div\s*>|<\/li\s*>|<br\s*\/?>/gi
/** 句末（含分句逗号）：中文诗一行就是一句，所以逗号也算切点 */
const SENT_SPLIT = /(?<=[，。！？；：,.!?;:…])/
/** 只由标点/空白组成的片段没有意义 */
const PUNCT_ONLY = /^[，。！？；：、,.!?;:…—·\s"'“”‘’()（）]+$/

function unescapeHtml(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
}

/** 富文本 → 按行纯文本：<p>/<div>/<br>/<li> 都算换行，其余标签剥掉 */
export function textLines(html: string | undefined): string[] {
  if (!html) return []
  const plain = unescapeHtml(String(html).replace(BREAK_TAGS, '\n').replace(/<[^>]*>/g, ''))
  return plain.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** 有效字数：不算标点与空白 */
function coreLen(s: string): number {
  return s.replace(/[，。！？；：、,.!?;:…—·\s"'“”‘’()（）]/g, '').length
}

export interface SplitOpts {
  /** 少于这个有效字数的片段并回前一段（默认 2：「蝶，」这种半句太碎） */
  minChars?: number
}

/**
 * 全文卡按句切片段。
 * 切分顺序：先按显式换行分段（诗一行一句），每段再按标点断句；纯标点与过短片段并回前一句。
 * 首行若像标题（短、不带句末标点、后面还有正文）就单独拎出来，不当片段。
 */
export function splitClips(html: string | undefined, opts: SplitOpts = {}): ClipSet {
  const minChars = opts.minChars ?? 2
  const lines = textLines(html)
  let title: string | undefined
  if (
    lines.length >= 2
    && lines[0].length <= 20
    // 标题里不该出现任何句读：否则「春眠不觉晓，」这种首句会被误当成标题吃掉
    && !/[，。！？；：、,.!?;:]/.test(lines[0])
    && coreLen(lines.slice(1).join('')) >= 6
  ) {
    title = lines[0]
    lines.shift()
  }

  const raw: string[] = []
  for (const line of lines) {
    for (const seg of line.split(SENT_SPLIT)) {
      const s = seg.trim()
      if (s) raw.push(s)
    }
  }

  const clips: string[] = []
  for (const s of raw) {
    if (PUNCT_ONLY.test(s)) {
      if (clips.length) clips[clips.length - 1] += s
      continue
    }
    if (clips.length && coreLen(s) < minChars) {
      clips[clips.length - 1] += s
      continue
    }
    clips.push(s)
  }
  return { title, clips }
}

/** 只有「全文背诵」牌型走片段题：正反面卡的正面是问题，切句没有意义 */
export function isClipCard(card: Card): boolean {
  return card.type === 'recite'
}

/** 片段统计键：原卡 id + 序号 */
export function clipId(cardId: string, index: number): string {
  return `${cardId}#${index}`
}

export function parseClipId(key: string): { cardId: string; index: number } | null {
  const at = key.lastIndexOf('#')
  if (at <= 0) return null
  const n = Number(key.slice(at + 1))
  if (!Number.isInteger(n) || n < 0) return null
  return { cardId: key.slice(0, at), index: n }
}

function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return Math.abs(h)
}

/** 练习方向：两种交替 / 只补下句 / 只补上句。指定方向够不着时退回另一种，不会漏掉首末句 */
export type ClipDirection = 'both' | 'next' | 'prev'

/** 这一句能怎么问：首句只能补下句，末句只能补上句，中间两句按复习次数轮换 */
export function pickClipKind(
  index: number, total: number, seed: number, direction: ClipDirection = 'both',
): ClipKind | null {
  const canPrev = index > 0
  const canNext = index < total - 1
  if (!canPrev && !canNext) return null
  if (direction === 'next' && canNext) return 'next'
  if (direction === 'prev' && canPrev) return 'prev'
  if (!canPrev) return 'next'
  if (!canNext) return 'prev'
  return seed % 2 === 0 ? 'next' : 'prev'
}

export function clipKindLabel(kind: ClipKind): string {
  return kind === 'next' ? '补下句' : '补上句'
}

export interface ClipQuestion {
  kind: ClipKind
  /** 题面：给出的那一句 */
  prompt: string
  choices: string[]
  answerIndex: number
  answer: string
  /** 答错时的提示：前后文（含标题），够看出上下文而不至于把全篇摊开 */
  context: string
  title?: string
}

/**
 * 出一道片段题。
 * 干扰项优先用同一首诗的其它句子（最考验"真记得住顺序"），不够再借别的诗，
 * 这样短诗（只有 2~3 句）也凑得齐选项。
 */
export function makeClipQuestion(
  set: ClipSet, index: number, kind: ClipKind, others: ClipSet[] = [],
): ClipQuestion | null {
  const clips = set.clips
  if (index < 0 || index >= clips.length) return null
  const ai = kind === 'next' ? index + 1 : index - 1
  if (ai < 0 || ai >= clips.length) return null
  const prompt = clips[index]
  const answer = clips[ai]

  const seen = new Set([answer, prompt])
  const wrong: string[] = []
  const push = (v: string): boolean => {
    if (!v || seen.has(v)) return false
    seen.add(v)
    wrong.push(v)
    return wrong.length >= 3
  }
  for (const s of shuffle(clips.filter((_, i) => i !== index && i !== ai))) if (push(s)) break
  if (wrong.length < 3) {
    outer: for (const o of others) {
      for (const s of o.clips) if (push(s)) break outer
    }
  }

  const choices = shuffle([answer, ...wrong])
  const from = Math.max(0, Math.min(index, ai) - 1)
  const to = Math.min(clips.length - 1, Math.max(index, ai) + 1)
  const window = clips.slice(from, to + 1).join('')
  return {
    kind,
    prompt,
    choices,
    answerIndex: choices.indexOf(answer),
    answer,
    context: set.title ? `${set.title}：${window}` : window,
    title: set.title,
  }
}

/** 一首诗（= 一张全文卡）的片段概览，给练习起始页用 */
export interface ClipDeck {
  cardId: string
  /** 显示名：标题 → 首句 → 卡片 id 兜底 */
  label: string
  title?: string
  total: number
  /** 已经练熟（间隔 ≥1 天）的片段数 */
  learned: number
  /** 今天该练的片段数（新片段 + 到期的） */
  due: number
  partition: string | null
  card: Card
  set: ClipSet
}

export function clipDecks(cards: Card[], progress: ClipProgress, today = todayStr()): ClipDeck[] {
  const out: ClipDeck[] = []
  for (const card of cards) {
    if (!isClipCard(card)) continue
    const set = splitClips(card.front)
    if (set.clips.length < 2) continue
    let learned = 0
    let due = 0
    for (let i = 0; i < set.clips.length; i++) {
      const s = progress[clipId(card.id, i)]
      if (!s || s.reps === 0) { due++; continue }
      if (s.interval >= 1) learned++
      if (s.due <= today) due++
    }
    out.push({
      cardId: card.id,
      label: set.title || set.clips[0].replace(/[，。！？；：,.!?;:…]$/, '') || card.id,
      title: set.title,
      total: set.clips.length,
      learned,
      due,
      partition: card.partition,
      card,
      set,
    })
  }
  return out
}

/** 队列里的一道题（问题在建队时就定好，避免重渲染时选项乱跳） */
export interface ClipItem {
  key: string
  cardId: string
  /** 原卡（评分时要拿它的牌型/分区/变形；但调度只写片段自己的键） */
  card: Card
  partition: string | null
  title?: string
  /** 该卡显示名（起始页同款），答错时告诉孩子这是哪一篇 */
  deckLabel: string
  index: number
  total: number
  question: ClipQuestion
  /** 该片段已作答次数 */
  reps: number
  isNew: boolean
}

export interface ClipQueueOpts {
  today?: string
  /** 本轮总量上限 */
  limit?: number
  /** 同一首诗最多进多少句，避免一篇长文吃掉整轮 */
  perDeck?: number
  /** 只练这一首（起始页点某一首时用） */
  onlyCardId?: string
  direction?: ClipDirection
}

export function buildClipQueue(decks: ClipDeck[], progress: ClipProgress, opts: ClipQueueOpts = {}): ClipItem[] {
  const today = opts.today ?? todayStr()
  const limit = Math.max(1, opts.limit ?? 30)
  const perDeck = Math.max(1, opts.perDeck ?? 6)
  const direction = opts.direction ?? 'both'
  const learning: ClipItem[] = []
  const review: ClipItem[] = []
  const fresh: ClipItem[] = []

  for (const deck of decks) {
    if (opts.onlyCardId && deck.cardId !== opts.onlyCardId) continue
    let taken = 0
    for (let i = 0; i < deck.set.clips.length && taken < perDeck; i++) {
      const key = clipId(deck.cardId, i)
      const s = progress[key]
      const reps = s?.reps ?? 0
      const kind = pickClipKind(i, deck.set.clips.length, reps + hashSeed(`${deck.cardId}:${i}`), direction)
      if (!kind) continue
      const question = makeClipQuestion(deck.set, i, kind, decks.filter((d) => d.cardId !== deck.cardId).map((d) => d.set))
      if (!question) continue
      let bucket: ClipItem[] | null = null
      if (reps === 0) bucket = fresh
      else if (s && s.interval === 0) bucket = s.due <= today ? learning : null
      else if (s && s.due <= today) bucket = review
      if (!bucket) continue
      bucket.push({
        key, cardId: deck.cardId, card: deck.card, partition: deck.partition, title: deck.title,
        deckLabel: deck.label, index: i, total: deck.set.clips.length,
        question, reps, isNew: reps === 0,
      })
      taken++
    }
  }

  // 学习中的先补齐（马上就要到期），其余复习/新学交错
  const body = interleave(review, fresh)
  return [...learning, ...body].slice(0, limit)
}

function interleave(a: ClipItem[], b: ClipItem[]): ClipItem[] {
  const out: ClipItem[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i])
    if (i < b.length) out.push(b[i])
  }
  return out
}
