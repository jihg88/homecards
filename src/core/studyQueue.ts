// 记忆模式：按分区/共用池的每日上限统计与抽取学习队列
import type { Card, DeckOption, Tree } from './model'
import { addDays, todayStr } from './model'
import { shuffle } from './shuffle'
import { dailyCountOf, effectiveLimits, effectiveOption, isDeckPaused, shareRoot, type DeckDefaults, type DeckStateFile } from '../storage/decks'

export interface DeckStats { newCount: number; learningCount: number; reviewCount: number; total: number; paused: boolean }

interface QueueOpts {
  today?: string
  shared?: DeckDefaults
  /** 不受每日上限（「加练一轮」用）：新卡与到期复习全部取出，但学习中的卡照常带上 */
  unlimited?: boolean
}

const isNew = (c: Card) => c.sched.reps === 0
const isLearning = (c: Card) => c.sched.reps > 0 && c.sched.interval === 0
const isReviewDue = (c: Card, today: string) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today

/** 分区（含子孙）统计：同属一个"共用池"的子分区合并计算剩余额度 */
export function deckStats(
  cards: Card[], tree: Tree, state: DeckStateFile, nodeId: string, opts: QueueOpts = {},
): DeckStats {
  const today = opts.today ?? todayStr()
  const shared = opts.shared
  const decks = descendantsInOrder(tree, nodeId)
  const byDeck = groupByDeck(cards, decks)
  let learningCount = 0, total = 0, paused = false
  const groups = new Map<string, { newAvail: number; reviewAvail: number }>()
  for (const deckId of decks) {
    const deckCards = byDeck.get(deckId) ?? []
    total += deckCards.length
    if (deckCards.length === 0) continue
    if (isDeckPaused(state, deckId)) { paused = true; continue }
    const root = shareRoot(state, tree, deckId, shared)
    const g = groups.get(root) ?? { newAvail: 0, reviewAvail: 0 }
    g.newAvail += deckCards.filter(isNew).length
    g.reviewAvail += deckCards.filter((c) => isReviewDue(c, today)).length
    groups.set(root, g)
    learningCount += deckCards.filter(isLearning).length
  }
  let newCount = 0, reviewCount = 0
  for (const [root, g] of groups) {
    const lim = effectiveLimits(state, tree, root, today, shared)
    const cnt = dailyCountOf(state, root)
    newCount += Math.min(g.newAvail, Math.max(0, lim.dailyNew - cnt.new))
    reviewCount += Math.min(g.reviewAvail, Math.max(0, lim.dailyReview - cnt.review))
  }
  return { newCount, learningCount, reviewCount, total, paused }
}

/** 全局统计（不按上限） */
export function overallStats(cards: Card[], today = todayStr()): Omit<DeckStats, 'paused'> {
  const pool = cards.filter((c) => c.inReview)
  return {
    newCount: pool.filter(isNew).length,
    learningCount: pool.filter(isLearning).length,
    reviewCount: pool.filter((c) => isReviewDue(c, today)).length,
    total: pool.length,
  }
}

interface Opt { new: number; review: number }

/** 学习队列：分区按名称排序，池内共用额度；分区内按手动顺序/随机 */
export function buildQueue(
  cards: Card[], tree: Tree, state: DeckStateFile, nodeId: string | null, opts: QueueOpts = {},
): { queue: Card[]; optionFor: (c: Card) => DeckOption } {
  const today = opts.today ?? todayStr()
  const shared = opts.shared
  const decks = nodeId ? descendantsInOrder(tree, nodeId) : allDecksInOrder(tree)
  const byDeck = groupByDeck(cards, decks)
  const taken = new Map<string, Opt>()
  const learning: Card[] = []
  const review: Card[] = []
  const fresh: Card[] = []

  for (const deckId of decks) {
    const deckCards = byDeck.get(deckId) ?? []
    if (deckCards.length === 0) continue
    if (isDeckPaused(state, deckId)) continue
    const root = shareRoot(state, tree, deckId, shared)
    const lim = effectiveLimits(state, tree, root, today, shared)
    const cnt = dailyCountOf(state, root)
    const t = taken.get(root) ?? { new: 0, review: 0 }
    const remNew = opts.unlimited ? Number.MAX_SAFE_INTEGER : Math.max(0, lim.dailyNew - cnt.new - t.new)
    const remReview = opts.unlimited ? Number.MAX_SAFE_INTEGER : Math.max(0, lim.dailyReview - cnt.review - t.review)
    const opt = effectiveOption(state, tree, deckId, shared)

    const lrn = deckCards.filter(isLearning).sort(byManual)
    const rev = deckCards.filter((c) => isReviewDue(c, today))
    if (opt.reviewOrder === 'random') shuffleInPlace(rev); else rev.sort((a, b) => a.sched.due.localeCompare(b.sched.due))
    const nw = deckCards.filter(isNew)
    if (opt.newCardOrder === 'random') shuffleInPlace(nw); else nw.sort(byManual)

    const takeRev = rev.slice(0, remReview)
    const takeNew = nw.slice(0, remNew)
    t.review += takeRev.length
    t.new += takeNew.length
    taken.set(root, t)

    learning.push(...lrn)
    review.push(...takeRev)
    fresh.push(...takeNew)
  }

  const mix = nodeId
    ? effectiveOption(state, tree, nodeId, shared).newReviewMix
    : (state.presets['opt-default']?.newReviewMix ?? 'mixed')
  let body: Card[]
  if (mix === 'newFirst') body = [...fresh, ...review]
  else if (mix === 'reviewFirst') body = [...review, ...fresh]
  else body = interleave(fresh, review)

  /**
   * 0.5.2：学习中不再整段前置。
   * - 逾期超过 1 天的学习中卡是"欠账"，仍排最前先补；
   * - 其余学习中的卡与新学/复习交错，避免两次学习间隔很短时把新学一直压在后面。
   */
  const staleBefore = addDays(today, -1)
  const overdue = learning.filter((c) => c.sched.due < staleBefore)
  const recent = learning.filter((c) => c.sched.due >= staleBefore)
  return {
    queue: [...overdue, ...interleave(recent, body)],
    optionFor: (c: Card) => (c.partition ? effectiveOption(state, tree, c.partition, shared) : (state.presets['opt-default'] ?? effectiveOption(state, tree, '', shared))) as DeckOption,
  }
}

/** 卡片手动顺序：order 优先，其次创建时间/更新时间 */
function byManual(a: Card, b: Card): number {
  const oa = a.order ?? Number.MAX_SAFE_INTEGER
  const ob = b.order ?? Number.MAX_SAFE_INTEGER
  if (oa !== ob) return oa - ob
  const ta = a.created ?? a.updated ?? ''
  const tb = b.created ?? b.updated ?? ''
  if (ta !== tb) return ta.localeCompare(tb)
  return a.id.localeCompare(b.id)
}

function groupByDeck(cards: Card[], decks: string[]): Map<string, Card[]> {
  const set = new Set(decks)
  const m = new Map<string, Card[]>()
  for (const c of cards) {
    if (!c.inReview || !c.partition || !set.has(c.partition)) continue
    const arr = m.get(c.partition) ?? []
    arr.push(c)
    m.set(c.partition, arr)
  }
  return m
}

/** 名称字符串排序 DFS（父在子前），用于分区先后与顺序抽卡 */
export function descendantsInOrder(tree: Tree, nodeId: string): string[] {
  const out: string[] = []
  const sorted = (parent: string | null) => tree.nodes
    .filter((n) => (n.parent ?? null) === parent)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  // 先放自身，再按名称顺序递归子分区
  out.push(nodeId)
  const walk = (parent: string) => {
    for (const n of sorted(parent)) { out.push(n.id); walk(n.id) }
  }
  walk(nodeId)
  return out
}

function allDecksInOrder(tree: Tree): string[] {
  const out: string[] = []
  const sorted = (parent: string | null) => tree.nodes
    .filter((n) => (n.parent ?? null) === parent)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  const walk = (parent: string | null) => {
    for (const n of sorted(parent)) { out.push(n.id); walk(n.id) }
  }
  walk(null)
  return out
}

function interleave(a: Card[], b: Card[]): Card[] {
  const out: Card[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i])
    if (i < b.length) out.push(b[i])
  }
  return out
}

function shuffleInPlace<T>(arr: T[]): void {
  const s = shuffle(arr)
  for (let i = 0; i < arr.length; i++) arr[i] = s[i]
}
