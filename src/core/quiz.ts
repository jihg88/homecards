// 单词短语类快测：限时四选一 / 拼写。调度完全复用 applyRating，不引入新状态。
import type { Card, QuizSetting, QuickMode } from './model'
import { DEFAULT_QUIZ } from './model'
import { shuffle } from './shuffle'

/** 临时学习是否有单词/短语类专属的玩法覆盖（闪卡默认档也算，用于覆盖全局 autoSwap） */
export function isWordCard(card: Card): boolean {
  return card.type === 'word' || card.type === 'phrase'
}

/**
 * 把临时学习的模式选项落到具体题型。
 * random 用卡牌 id + 本次展示序号做稳定散列，同一张卡每次出现都可能换题型，但重渲染不跳。
 * 返回 null 表示这一档走闪卡（不快测）。
 */
export function quickModeKind(mode: QuickMode | undefined, card: Card, instance: number | string): QuizKind | null {
  if (!mode) return null
  if (mode === 'flashcard' || mode === 'flashcard-swap') return null
  if (mode === 'quiz-en2cn') return 'en2cn'
  if (mode === 'quiz-cn2en') return 'cn2en'
  if (mode === 'quiz-spell') return 'spell'
  // random：五种里挑（含两种闪卡，用 null 表示）
  const opts: (QuizKind | null)[] = [null, null, 'en2cn', 'cn2en', 'spell']
  const n = hashSeed(`${card.id}:${instance}`) % opts.length
  return opts[n]
}

/** 该模式是否要求闪卡强制交换正反（快测不受此项影响，题型自带方向） */
export function quickModeSwap(mode: QuickMode | undefined): boolean {
  return mode === 'flashcard-swap'
}

export type QuizKind = 'en2cn' | 'cn2en' | 'spell'
export type QuizOutcome = 'correct' | 'wrong'

export interface QuizQuestion {
  kind: QuizKind
  prompt: string        // 题面（纯文本，已去 HTML 标签）
  ipa?: string          // 音标，展示在题面下
  choices?: string[]    // 四选一选项（已打乱）
  answerIndex?: number  // 正确选项下标
  answer: string        // 正确答案（拼写判定 / 解析展示）
  example?: string      // 例句（答错时展示）
}

function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return Math.abs(h)
}

/** 去 HTML 标签、实体与多余空白；卡片字段是富文本 */
export function plainText(html: string | undefined): string {
  if (!html) return ''
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ').trim()
}

/** 提取音标：卡面上 /…/ 形式，或已解析到 transform 里的字段 */
export function ipaOf(card: Card): string | undefined {
  const fromField = (card as Card & { ipa?: string }).ipa
  if (fromField) return fromField
  const all = `${plainText(card.front)} ${plainText(card.back)}`
  const m = all.match(/\/[^/\n]{1,32}\//)
  return m ? m[0] : undefined
}

/** 该卡是否走快测：只认 word/phrase 类，且按模式 + 学习阶段判断 */
export function useQuiz(card: Card, quiz: QuizSetting | undefined, inReview: boolean): boolean {
  const q = quiz ?? DEFAULT_QUIZ
  if (q.mode === 'flashcard') return false
  if (card.type !== 'word' && card.type !== 'phrase') return false
  if (q.mode === 'quiz') return true
  // mixed：新学 / 学习中（含复习答错降级）走快测，毕业后的到期复习回闪卡
  return !inReview
}

/**
 * 新学快测的固定 4 轮：英→中两次，再中→英两次。
 * 0.5.2 起常规记忆的新学用卡片自己的 learningStep 对齐，不再按本轮作答次数或 sched.reps 轮转。
 * 若用户只开启了一个方向，就四次都用那个方向；拼写仍只在旧路径/临时复习里用。
 */
export const NEW_QUIZ_SEQUENCE: QuizKind[] = ['en2cn', 'en2cn', 'cn2en', 'cn2en']

/**
 * 新学快测题型：按卡片自身的「学习步骤」对齐，而不是本轮作答次数。
 * 这样答错回退到第 0 步时，题型也一起回到「英→中」，不会出现"第 3 步却在考中→英"的错位。
 * 只开一个方向时全程用那个方向。
 */
export function pickNewKind(card: Card, q: QuizSetting | undefined): QuizKind {
  const cfg = q ?? DEFAULT_QUIZ
  const enabled = NEW_QUIZ_SEQUENCE.filter((k) => (k === 'en2cn' ? cfg.enToCn : cfg.cnToEn))
  if (!enabled.length) return 'en2cn'
  if (enabled.length === 1) return enabled[0]
  const step = typeof card.sched.learningStep === 'number' ? card.sched.learningStep : 0
  return enabled[Math.min(Math.max(0, step), enabled.length - 1)]
}

/** 到期复习（闪卡）/临时复习用：按复习次数稳定轮转，避免刷新就变 */
export function pickKind(card: Card, q: QuizSetting | undefined): QuizKind {
  const cfg = q ?? DEFAULT_QUIZ
  const kinds: QuizKind[] = []
  if (cfg.enToCn) kinds.push('en2cn')
  if (cfg.cnToEn) kinds.push('cn2en')
  if (cfg.spelling) kinds.push('spell')
  if (!kinds.length) return 'en2cn'
  const n = card.sched.reps + Math.floor(hashSeed(card.id) % 1000)
  return kinds[n % kinds.length]
}

/**
 * 生成一道题。
 * @param pool 候选项来源（同分区词库优先，调用方已筛好）
 * @param kind 题型
 */
export function makeQuestion(card: Card, pool: Card[], kind: QuizKind): QuizQuestion | null {
  const front = plainText(card.front)
  const back = plainText(card.back)
  const ipa = ipaOf(card)
  if (kind === 'spell') {
    if (!front) return null
    return { kind, prompt: front, ipa, answer: front, example: back }
  }
  const askEn = kind === 'en2cn'
  const prompt = askEn ? front : back
  const answer = askEn ? back : front
  if (!prompt || !answer) return null

  // 干扰项：同题型下其他卡的答案，去掉空值/与正确答案重复/彼此重复
  const seen = new Set([answer])
  const wrong: string[] = []
  const candidates = shuffle(pool.filter((c) => c.id !== card.id))
  for (const c of candidates) {
    const v = plainText(askEn ? c.back : c.front)
    if (!v || seen.has(v)) continue
    seen.add(v)
    wrong.push(v)
    if (wrong.length >= 3) break
  }
  // 候选不足时用"同库其他卡的 face"补齐；仍不足则少几个选项（不影响判定）
  if (wrong.length < 3) {
    for (const c of shuffle(pool.filter((x) => x.id !== card.id))) {
      const v = plainText(askEn ? c.front : c.back)
      if (!v || seen.has(v)) continue
      seen.add(v)
      wrong.push(v)
      if (wrong.length >= 3) break
    }
  }
  const choices = shuffle([answer, ...wrong])
  return { kind, prompt, ipa: askEn ? ipa : undefined, choices, answerIndex: choices.indexOf(answer), answer, example: askEn ? back : front }
}

/** 拼写判定：忽略大小写、空白与首尾标点 */
export function spellCorrect(input: string, answer: string): boolean {
  const norm = (s: string) => plainText(s).toLowerCase().replace(/[\s'’-]/g, '')
  const a = norm(input)
  return a.length > 0 && a === norm(answer)
}
