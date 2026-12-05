// 记忆模式：按分区独立每日上限统计与抽取学习队列
import type { Card, DeckOption, Tree } from './model'
import { todayStr } from './model'
import { shuffle } from './shuffle'
import { dailyCountOf, effectiveLimits, effectiveOption, isDeckPaused, type DeckStateFile } from '../storage/decks'

export interface DeckStats { newCount: number; learningCount: number; reviewCount: number; total: number; paused: boolean }

/** 分区（含子孙）统计：各子分区按自己的每日上限与今日进度折算剩余 */
export function deckStats(
  cards: Card[], tree: Tree, state: DeckStateFile, nodeId: string, today = todayStr(),
): DeckStats {
  const nodeIds = descendantsInOrder(tree, nodeId)
  const byDeck = new Map<string, Card[]>()
  for (const c of cards) {
    if (!c.inReview || !c.partition) continue
    if (!nodeIds.includes(c.partition)) continue
    const arr = byDeck.get(c.partition) ?? []
    arr.push(c)
    byDeck.set(c.partition, arr)
  }
  let newCount = 0, learningCount = 0, reviewCount = 0, total = 0
  let paused = false
  for (const deckId of nodeIds) {
    const deckCards = byDeck.get(deckId) ?? []
    total += deckCards.length
    if (deckCards.length === 0) continue
    if (isDeckPaused(state, deckId)) { paused = true; continue }
    const lim = effectiveLimits(state, tree, deckId, today)
    const cnt = dailyCountOf(state, deckId)
    const newQuota = Math.max(0, lim.dailyNew - cnt.new)
    const reviewQuota = Math.max(0, lim.dailyReview - cnt.review)
    const isNew = (c: Card) => c.sched.reps === 0
    const isLearning = (c: Card) => c.sched.reps > 0 && c.sched.interval === 0
    const isReview = (c: Card) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today
    const newAvail = deckCards.filter(isNew).length
    const reviewAvail = deckCards.filter(isReview).length
    newCount += Math.min(newAvail, newQuota)
    reviewCount += Math.min(reviewAvail, reviewQuota)
    learningCount += deckCards.filter(isLearning).length
  }
  return { newCount, learningCount, reviewCount, total, paused }
}

/** 全局统计（不按分区上限，仅用于总览） */
export function overallStats(cards: Card[], today = todayStr()): Omit<DeckStats, 'paused'> {
  const pool = cards.filter((c) => c.inReview)
  const isNew = (c: Card) => c.sched.reps === 0
  const isLearning = (c: Card) => c.sched.reps > 0 && c.sched.interval === 0
  const isReview = (c: Card) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today
  return {
    newCount: pool.filter(isNew).length,
    learningCount: pool.filter(isLearning).length,
    reviewCount: pool.filter(isReview).length,
    total: pool.length,
  }
}

/** 学习队列：按分区逐个抽取（各用各的上限），合并后按 学新/复习 混合策略排序 */
export function buildQueue(
  cards: Card[], tree: Tree, state: DeckStateFile, nodeId: string | null, today = todayStr(),
): { queue: Card[]; optionFor: (c: Card) => DeckOption } {
  const nodeIds = nodeId ? descendantsInOrder(tree, nodeId) : tree.nodes.map((n) => n.id)
  const byDeck = new Map<string, Card[]>()
  for (const c of cards) {
    if (!c.inReview || !c.partition) continue
    if (!nodeIds.includes(c.partition)) continue
    const arr = byDeck.get(c.partition) ?? []
    arr.push(c)
    byDeck.set(c.partition, arr)
  }

  const learning: Card[] = []
  const review: Card[] = []
  const fresh: Card[] = []

  for (const deckId of nodeIds) {
    const deckCards = byDeck.get(deckId) ?? []
    if (deckCards.length === 0) continue
    if (isDeckPaused(state, deckId)) continue
    const lim = effectiveLimits(state, tree, deckId, today)
    const cnt = dailyCountOf(state, deckId)
    const opt = effectiveOption(state, tree, deckId)

    const lrn = deckCards.filter((c) => c.sched.reps > 0 && c.sched.interval === 0)
      .sort((a, b) => (a.sched.lastReviewed ?? '').localeCompare(b.sched.lastReviewed ?? ''))
    const rev = deckCards.filter((c) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today)
    if (opt.reviewOrder === 'random') shuffleInPlace(rev); else rev.sort((a, b) => a.sched.due.localeCompare(b.sched.due))
    const nw = deckCards.filter((c) => c.sched.reps === 0)
    if (opt.newCardOrder === 'random') shuffleInPlace(nw)

    const reviewQuota = Math.max(0, lim.dailyReview - cnt.review)
    const newQuota = Math.max(0, lim.dailyNew - cnt.new)

    learning.push(...lrn)
    review.push(...rev.slice(0, reviewQuota))
    fresh.push(...nw.slice(0, newQuota))
  }

  // 学新/复习先后：默认混合（交替），也可新卡优先或复习优先
  const mix = nodeId
    ? effectiveOption(state, tree, nodeId).newReviewMix
    : (state.presets['opt-default']?.newReviewMix ?? 'mixed')
  let body: Card[]
  if (mix === 'newFirst') body = [...fresh, ...review]
  else if (mix === 'reviewFirst') body = [...review, ...fresh]
  else body = interleave(fresh, review)

  return {
    queue: [...learning, ...body],
    optionFor: (c: Card) => (c.partition ? effectiveOption(state, tree, c.partition) : (state.presets['opt-default'] ?? effectiveOption(state, tree, ''))) as DeckOption,
  }
}

function descendantsInOrder(tree: Tree, nodeId: string): string[] {
  const ids = new Set<string>([nodeId])
  let changed = true
  while (changed) {
    changed = false
    for (const n of tree.nodes) {
      if (n.parent && ids.has(n.parent) && !ids.has(n.id)) { ids.add(n.id); changed = true }
    }
  }
  return tree.nodes.filter((n) => ids.has(n.id)).map((n) => n.id)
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
