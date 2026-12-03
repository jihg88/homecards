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
export function dueCountForNode(cards: Card[], tree: Tree, nodeId: string, today: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition) && isDue(c, today)).length
}

export function favoriteCountForNode(cards: Card[], tree: Tree, nodeId: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition) && c.favorite).length
}

export function countForNode(cards: Card[], tree: Tree, nodeId: string): number {
  const ids = new Set(descendantsOf(tree, nodeId))
  return cards.filter((c) => c.partition && ids.has(c.partition)).length
}

/** 树形排序：按 order，同父级排在一起 */
export function sortedNodes(tree: Tree): Tree['nodes'] {
  return [...tree.nodes].sort((a, b) => {
    const pa = a.parent ?? ''
    const pb = b.parent ?? ''
    if (pa !== pb) return pa.localeCompare(pb)
    return a.order - b.order
  })
}
