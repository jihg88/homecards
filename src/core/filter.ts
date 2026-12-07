// 分区范围 / 今日任务计算（交接指引 §6.1）
import type { Card, Tree } from './model'
import { shuffle } from './shuffle'

/** 某分区及其所有子孙的 id（含自身） */
export function descendantsOf(tree: Tree, nodeId: string): string[] {
  const result: string[] = [nodeId]
  let changed = true
  while (changed) {
    changed = false
    for (const n of tree.nodes) {
      if (n.parent && result.includes(n.parent) && !result.includes(n.id)) {
        result.push(n.id)
        changed = true
      }
    }
  }
  return result
}

/** 当前分支（及子孙）下的卡片 */
export function cardsInBranch(cards: Card[], tree: Tree, nodeId: string | null): Card[] {
  if (nodeId === null) return cards
  const ids = descendantsOf(tree, nodeId)
  return cards.filter((c) => c.partition && ids.includes(c.partition))
}

/** 跨分支多选范围（筛选器） */
export function cardsInScope(cards: Card[], tree: Tree, scopeIds: string[] | null): Card[] {
  if (scopeIds === null) return cards
  const ids = new Set<string>()
  for (const id of scopeIds) for (const d of descendantsOf(tree, id)) ids.add(d)
  return cards.filter((c) => c.partition && ids.has(c.partition))
}

/** 今日任务：收藏 且 到期 */
export function isDue(card: Card, today: string): boolean {
  return card.inReview && card.sched.due <= today
}

/** 常规复习队列：到期复习卡全量 + 随机新卡（不超过每日上限） */
export function buildRegularQueue(cards: Card[], today: string, dailyNewLimit: number): Card[] {
  const dueReview = cards.filter((c) => c.inReview && c.sched.reps > 0 && c.sched.due <= today)
  const newCards = cards.filter((c) => c.inReview && c.sched.reps === 0)
  const pickedNew = shuffle(newCards).slice(0, Math.max(0, dailyNewLimit))
  return shuffle([...dueReview, ...pickedNew])
}

/**
 * 记忆模式学习队列（参考 Anki 父牌组学习顺序）：
 * 1) 学习中（当天短周期、已到点）优先，按上次复习时间
 * 2) 到期复习卡，按到期日由早到晚
 * 3) 新卡，随机抽取且不超过每日上限
 * 这样"快速学习"是有确定顺序的，不会像纯随机那样乱。
 */
export function buildStudyQueue(cards: Card[], today: string, dailyNewLimit: number): Card[] {
  const pool = cards.filter((c) => c.inReview)
  const learning = pool
    .filter((c) => c.sched.reps > 0 && c.sched.interval === 0)
    .sort((a, b) => (a.sched.lastReviewed ?? '').localeCompare(b.sched.lastReviewed ?? ''))
  const review = pool
    .filter((c) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today)
    .sort((a, b) => a.sched.due.localeCompare(b.sched.due))
  const fresh = pool.filter((c) => c.sched.reps === 0)
  const pickedNew = shuffle(fresh).slice(0, Math.max(0, dailyNewLimit))
  return [...learning, ...review, ...pickedNew]
}

export function reviewPoolCount(cards: Card[]): number {
  return cards.filter((c) => c.inReview).length
}

export function newCardCount(cards: Card[]): number {
  return cards.filter((c) => c.inReview && c.sched.reps === 0).length
}

export function dueCards(cards: Card[], today: string): Card[] {
  return cards.filter((c) => isDue(c, today))
}

/** 分区行尾的今日任务数 = 该分区及子孙中收藏且到期的卡数 */
/** 分区行尾的「待复习」数：只算学过（reps>0）且到期的卡，未学习的不计入 */
export function dueCountForNode(cards: Card[], tree: Tree, nodeId: string, today: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition) && c.inReview && c.sched.reps > 0 && c.sched.due <= today).length
}

export function favoriteCountForNode(cards: Card[], tree: Tree, nodeId: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition) && c.favorite).length
}

export function countForNode(cards: Card[], tree: Tree, nodeId: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition)).length
}

/** 某分区从根到自身的完整名称链（用于搜索匹配祖先节点名） */
export function partitionChain(tree: Tree, nodeId: string | null): string[] {
  const chain: string[] = []
  let cur = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const node = tree.nodes.find((n) => n.id === cur)
    if (!node) break
    chain.unshift(node.name)
    cur = node.parent
  }
  return chain
}

/** 所有已使用的标签，按名称排序 */
export function allTags(cards: Card[]): string[] {
  const set = new Set<string>()
  for (const c of cards) for (const t of c.tags ?? []) if (t.trim()) set.add(t.trim())
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

/**
 * 分区统计（记忆模式口径）：
 * newCount   新卡：从未学习（reps=0），受每日新卡上限控制
 * learningCount 学习中：今日已出现、仍在当天短期回顾周期内（含遗忘后重新学习的卡）
 * reviewCount 复习：过去学过、今日到期
 * total      队列总数（全部正常记忆的卡）
 */
export interface DeckStats { newCount: number; learningCount: number; reviewCount: number; total: number; paused: boolean }
export function deckStats(
  cards: Card[], tree: Tree, nodeId: string, today: string, paused = false,
): DeckStats {
  const ids = new Set(descendantsOf(tree, nodeId))
  const inBranch = cards.filter((c) => c.partition && ids.has(c.partition) && c.inReview)
  const isNew = (c: Card) => c.sched.reps === 0
  const isLearning = (c: Card) => c.sched.reps > 0 && (c.sched.interval === 0 || (c.sched.lastReviewed === today && c.sched.interval < 1))
  const isReview = (c: Card) => c.sched.reps > 0 && c.sched.interval > 0 && c.sched.due <= today
  return {
    newCount: inBranch.filter(isNew).length,
    learningCount: inBranch.filter(isLearning).length,
    reviewCount: inBranch.filter(isReview).length,
    total: inBranch.length,
    paused,
  }
}

/** 分区排序：统一按名称字符串（数字感知）排序，便于用 00-/01- 前缀控制先后 */
export function sortedNodes(tree: Tree): Tree['nodes'] {
  return [...tree.nodes].sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id),
  )
}

/**
 * 分区在树中的前序位置（与侧边栏显示顺序完全一致）。
 * 「全部卡片」的手动排序用它，而不是按分区名字典序 ——
 * 否则 "01-三年级上" 这类带编号的分区会整体排到最前，看起来像乱序。
 */
export function partitionRankMap(tree: Tree): Map<string, number> {
  const rank = new Map<string, number>()
  const ordered = sortedNodes(tree)
  let i = 0
  const walk = (parent: string | null) => {
    for (const n of ordered) {
      if ((n.parent ?? null) !== parent) continue
      rank.set(n.id, i++)
      walk(n.id)
    }
  }
  walk(null)
  return rank
}
