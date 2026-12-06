// 按用户的牌组状态：订阅、学习方案（预设库 + 分区绑定 + 覆盖）、每日计数、卡片剔除
import type { DeckOption } from '../core/model'
import { DEFAULT_DECK_OPTIONS, defaultDeckOption, todayStr } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'
import { queueKey, serial } from './queue'

export interface LimitsOverride { dailyNew?: number; dailyReview?: number }
export interface TodayLimits extends LimitsOverride { date?: string }
export interface DailyCounts { date: string; counts: Record<string, { new: number; review: number }> }

export interface DeckStateFile {
  version: number
  subscribed: string[]                        // 显式订阅的分区
  unsubscribed: string[]                      // 父订阅下被单独取消的子分区
  presets: Record<string, DeckOption>         // 学习方案预设库
  deckPreset: Record<string, string>          // 分区 -> 预设 id
  deckLimits: Record<string, LimitsOverride>  // 当前分区覆盖（仅每日上限）
  todayLimits: Record<string, TodayLimits>    // 仅限今日覆盖
  pausedDecks: string[]                       // 暂停计划的分区
  cardOverrides: Record<string, 'in' | 'out'>
  daily: DailyCounts                          // 今日各分区已学计数
}

const pathOf = (userId: string) => `users/${userId}/decks.json`

function seedPresets(): Record<string, DeckOption> {
  const m: Record<string, DeckOption> = {}
  for (const p of [...DEFAULT_DECK_OPTIONS, defaultDeckOption()]) m[p.id] = p
  return m
}

function emptyState(): DeckStateFile {
  return {
    version: 2, subscribed: [], unsubscribed: [],
    presets: seedPresets(), deckPreset: {}, deckLimits: {}, todayLimits: {},
    pausedDecks: [], cardOverrides: {}, daily: { date: todayStr(), counts: {} },
  }
}

async function read(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  try {
    const raw = JSON.parse(await storage.read(join(root, pathOf(userId)))) as Partial<DeckStateFile> & { options?: Record<string, DeckOption> }
    const base = emptyState()
    // 旧数据迁移：v1 的 options[nodeId] 转成预设并绑定到该分区
    const presets = { ...base.presets, ...(raw.presets ?? {}) }
    const deckPreset = { ...(raw.deckPreset ?? {}) }
    const pausedDecks = new Set(raw.pausedDecks ?? [])
    if (raw.options) {
      for (const [nodeId, opt] of Object.entries(raw.options)) {
        if (opt && opt.id) {
          presets[opt.id] = opt
          deckPreset[nodeId] = opt.id
          if (opt.paused) pausedDecks.add(nodeId)
        }
      }
    }
    // 归一化：旧方案可能缺少新字段，用默认值补齐，避免 NaN
    for (const [id, p] of Object.entries(presets)) {
      const base0 = defaultDeckOption()
      presets[id] = {
        ...base0,
        ...p,
        id,
        name: p.name ?? base0.name,
        learningSteps: Array.isArray(p.learningSteps) && p.learningSteps.length ? p.learningSteps : base0.learningSteps,
      }
    }
    const d: DeckStateFile = {
      version: 2,
      subscribed: raw.subscribed ?? [],
      unsubscribed: raw.unsubscribed ?? [],
      presets, deckPreset,
      deckLimits: raw.deckLimits ?? {},
      todayLimits: raw.todayLimits ?? {},
      pausedDecks: [...pausedDecks],
      cardOverrides: raw.cardOverrides ?? {},
      daily: raw.daily ?? { date: todayStr(), counts: {} },
    }
    return ensureDailyReset(d)
  } catch {
    return emptyState()
  }
}

function ensureDailyReset(d: DeckStateFile): DeckStateFile {
  const today = todayStr()
  if (d.daily?.date === today) return d
  return { ...d, daily: { date: today, counts: {} } }
}

async function write(storage: VaultStorage, root: string, userId: string, d: DeckStateFile): Promise<void> {
  await storage.write(join(root, pathOf(userId)), JSON.stringify(d))
}

/**
 * 读改写统一走同一把锁：复习时"评分（改卡片状态）+ 今日计数（改 decks.json）"会连续触发，
 * 并发读改同一份文件会互相覆盖（计数丢失、剔除标记回滚）。
 * 返回改完的状态，调用方可以直接更新内存，省掉一次整库重读。
 */
async function mutate(
  storage: VaultStorage, root: string, userId: string, fn: (d: DeckStateFile) => void,
): Promise<DeckStateFile> {
  return serial(queueKey(root, userId, 'decks'), async () => {
    const d = ensureDailyReset(await read(storage, root, userId))
    fn(d)
    await write(storage, root, userId, d)
    return d
  })
}

export async function loadDeckState(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  return read(storage, root, userId)
}

// ---- 订阅 ----
export async function toggleSubscribe(
  storage: VaultStorage, root: string, userId: string,
  nodeId: string, on: boolean, descendants: (id: string) => string[],
): Promise<void> {
  await mutate(storage, root, userId, (s) => {
    const sub = new Set(s.subscribed)
    const unsub = new Set(s.unsubscribed)
    if (on) {
      sub.add(nodeId)
      for (const id of descendants(nodeId)) unsub.delete(id)
    } else {
      sub.delete(nodeId)
      unsub.add(nodeId)
    }
    s.subscribed = [...sub]
    s.unsubscribed = [...unsub]
  })
}

export interface NodeSubState { effective: boolean; excepted: boolean }

export function computeSubStates(
  tree: { nodes: { id: string; parent: string | null }[] }, state: DeckStateFile,
): Record<string, NodeSubState> {
  const sub = new Set(state.subscribed)
  const unsub = new Set(state.unsubscribed)
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  const out: Record<string, NodeSubState> = {}
  for (const n of tree.nodes) {
    let cur: string | null = n.id
    let effective = false
    let hitExplicit = false
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) {
      guard.add(cur)
      if (sub.has(cur)) { effective = true; hitExplicit = true; break }
      if (unsub.has(cur)) { effective = false; hitExplicit = true; break }
      cur = parentOf.get(cur) ?? null
    }
    let excepted = false
    if (!effective && hitExplicit) {
      let c2: string | null = n.id
      const g2 = new Set<string>()
      while (c2 && !g2.has(c2)) {
        g2.add(c2)
        if (unsub.has(c2)) { excepted = true; break }
        c2 = parentOf.get(c2) ?? null
      }
    }
    out[n.id] = { effective, excepted }
  }
  return out
}

export function resolveReviewIds(
  cardPartitions: Record<string, string | null>,
  state: DeckStateFile,
  tree: { nodes: { id: string; parent: string | null }[] },
): Set<string> {
  const states = computeSubStates(tree, state)
  const result = new Set<string>()
  for (const [id, p] of Object.entries(cardPartitions)) {
    if (!p || !states[p]?.effective) continue
    if (state.cardOverrides[id] === 'out') continue
    result.add(id)
  }
  return result
}

// ---- 学习方案 ----
type TreeLike = { nodes: { id: string; parent: string | null }[] }

/** 分区生效的方案：自身绑定优先，否则向上继承最近祖先，都没有用默认 */
export function effectiveOption(state: DeckStateFile, tree: TreeLike, nodeId: string): DeckOption {
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  let cur: string | null = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const pid = state.deckPreset[cur]
    if (pid && state.presets[pid]) return state.presets[pid]
    cur = parentOf.get(cur) ?? null
  }
  return state.presets['opt-default'] ?? defaultDeckOption()
}

/** 分区生效的每日上限：预设 → 当前分区覆盖 → 仅限今日覆盖 */
export function effectiveLimits(
  state: DeckStateFile, tree: TreeLike, nodeId: string, today = todayStr(),
): { dailyNew: number; dailyReview: number } {
  const opt = effectiveOption(state, tree, nodeId)
  const dl = state.deckLimits[nodeId]
  const tl = state.todayLimits[nodeId]
  const useToday = tl && tl.date === today
  return {
    dailyNew: (useToday ? tl.dailyNew : undefined) ?? dl?.dailyNew ?? opt.dailyNew,
    dailyReview: (useToday ? tl.dailyReview : undefined) ?? dl?.dailyReview ?? opt.dailyReview,
  }
}

export function isDeckPaused(state: DeckStateFile, nodeId: string): boolean {
  return state.pausedDecks.includes(nodeId)
}

/**
 * 每日上限的归属分区（Anki 子牌组共用逻辑）：
 * 从自身向上找最近一个「显式绑定且开启共用」的分区；
 * 若自身显式绑定了非共用方案，则自己是独立池（不向上共用）。
 * 没有任何共用设置时返回自身。
 */
export function shareRoot(state: DeckStateFile, tree: TreeLike, nodeId: string): string {
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  let cur: string | null = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const pid = state.deckPreset[cur]
    if (pid && state.presets[pid]) {
      if (state.presets[pid].shareChildren) return cur
      // 自身显式独立方案：不再向上找
      if (cur === nodeId) return nodeId
      break
    }
    cur = parentOf.get(cur) ?? null
  }
  return nodeId
}

export async function setDeckPreset(storage: VaultStorage, root: string, userId: string, nodeId: string, presetId: string): Promise<void> {
  await mutate(storage, root, userId, (d) => { d.deckPreset[nodeId] = presetId })
}

export async function savePreset(storage: VaultStorage, root: string, userId: string, opt: DeckOption): Promise<void> {
  await mutate(storage, root, userId, (d) => { d.presets[opt.id] = opt })
}

export async function setDeckLimits(storage: VaultStorage, root: string, userId: string, nodeId: string, limits: LimitsOverride): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    const cur = { ...(d.deckLimits[nodeId] ?? {}) }
    if (limits.dailyNew === undefined) delete cur.dailyNew; else cur.dailyNew = limits.dailyNew
    if (limits.dailyReview === undefined) delete cur.dailyReview; else cur.dailyReview = limits.dailyReview
    if (Object.keys(cur).length === 0) delete d.deckLimits[nodeId]; else d.deckLimits[nodeId] = cur
  })
}

export async function setTodayLimits(storage: VaultStorage, root: string, userId: string, nodeId: string, limits: LimitsOverride): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    const today = todayStr()
    const cur: TodayLimits = { ...(d.todayLimits[nodeId] ?? {}), date: today }
    if (limits.dailyNew === undefined) delete cur.dailyNew; else cur.dailyNew = limits.dailyNew
    if (limits.dailyReview === undefined) delete cur.dailyReview; else cur.dailyReview = limits.dailyReview
    if (cur.dailyNew === undefined && cur.dailyReview === undefined) delete d.todayLimits[nodeId]
    else d.todayLimits[nodeId] = cur
  })
}

export async function setDeckPaused(storage: VaultStorage, root: string, userId: string, nodeId: string, paused: boolean): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    const set = new Set(d.pausedDecks)
    if (paused) set.add(nodeId); else set.delete(nodeId)
    d.pausedDecks = [...set]
  })
}

export async function setCardOverride(storage: VaultStorage, root: string, userId: string, cardId: string, state: 'in' | 'out' | null): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    if (state === null) delete d.cardOverrides[cardId]
    else d.cardOverrides[cardId] = state
  })
}

/** 记录一次学习，用于每日上限计数；返回改完的状态供调用方更新内存 */
export async function bumpDaily(
  storage: VaultStorage, root: string, userId: string, nodeId: string | null, kind: 'new' | 'review',
): Promise<DeckStateFile | null> {
  if (!nodeId) return null
  return mutate(storage, root, userId, (d) => {
    const c = d.daily.counts[nodeId] ?? { new: 0, review: 0 }
    if (kind === 'new') c.new += 1; else c.review += 1
    d.daily.counts[nodeId] = c
  })
}

/** 清空指定分区的今日学习计数（可传多个池根） */
export async function clearDailyCounts(storage: VaultStorage, root: string, userId: string, nodeIds: string[]): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    for (const id of nodeIds) delete d.daily.counts[id]
  })
}

/** 批量清除卡片级「无需记忆」标记 */
export async function clearCardOverrides(storage: VaultStorage, root: string, userId: string, cardIds: string[]): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    for (const id of cardIds) delete d.cardOverrides[id]
  })
}

/** 某分区今日已学计数 */
export function dailyCountOf(state: DeckStateFile, nodeId: string): { new: number; review: number } {
  if (state.daily?.date !== todayStr()) return { new: 0, review: 0 }
  return state.daily.counts[nodeId] ?? { new: 0, review: 0 }
}
