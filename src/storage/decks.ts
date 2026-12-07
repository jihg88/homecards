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

/**
 * 知识库级「分区默认学习方案」：跟 tree.json 一起同步，不分用户。
 * 场景：家长在预览模式给「小学/数学/英语单词」配好方案，孩子新建账户订阅后直接沿用，
 * 不用每个账户再点一遍；想微调就在自己账户里改（改动只落在自己的 decks.json）。
 */
export interface DeckDefaults {
  version: number
  /** 知识库级方案库（所有用户可见、可套用） */
  presets: Record<string, DeckOption>
  /** 分区 -> 默认方案 id */
  defaults: Record<string, string>
}

const SHARED_PATH = 'deck-presets.json'

/**
 * 共享方案 id 一律加前缀。
 *
 * 踩过的坑：知识库默认方案原本和内置方案同名（都叫 opt-word）。而 `boundOption` 先查
 * `state.presets[id]`（每个账户都有一份内置的 opt-word 副本），于是共享那条永远被本地副本挡住，
 * 表现就是「在预览模式改了分区默认，所有人还是老数字」。
 * 加了前缀后：内置 = opt-*，用户另存 = optXXXX，共享 = shared-*，三者互不相撞。
 */
const SHARED_ID_PREFIX = 'shared-'
export function sharedPresetId(id: string): string {
  return id.startsWith(SHARED_ID_PREFIX) ? id : `${SHARED_ID_PREFIX}${id}`
}

const emptyDefaults = (): DeckDefaults => ({ version: 1, presets: {}, defaults: {} })

export async function loadDeckDefaults(storage: VaultStorage, root: string): Promise<DeckDefaults> {
  try {
    const raw = JSON.parse(await storage.read(join(root, SHARED_PATH))) as Partial<DeckDefaults>
    const presets: Record<string, DeckOption> = {}
    const rename: Record<string, string> = {}
    for (const [key, p] of Object.entries(raw.presets ?? {})) {
      if (!p) continue
      const id = sharedPresetId(key)
      if (id !== key) rename[key] = id
      const base0 = defaultDeckOption()
      presets[id] = {
        ...base0, ...p, id,
        name: p.name ?? base0.name,
        learningSteps: Array.isArray(p.learningSteps) && p.learningSteps.length ? p.learningSteps : base0.learningSteps,
      }
    }
    // 旧数据里 defaults 指向无前缀 id，跟着改名（下次写盘即固化）
    const defaults: Record<string, string> = {}
    for (const [nodeId, pid] of Object.entries(raw.defaults ?? {})) defaults[nodeId] = rename[pid] ?? pid
    return { version: 1, presets, defaults }
  } catch {
    return emptyDefaults()
  }
}

async function writeDeckDefaults(storage: VaultStorage, root: string, d: DeckDefaults): Promise<void> {
  await storage.write(join(root, SHARED_PATH), JSON.stringify(d))
}

/** 读改写同一把锁：面板里「保存方案」和「设为分区默认」往往连着点两下，不加锁会互相覆盖 */
async function mutateDeckDefaults(
  storage: VaultStorage, root: string, fn: (d: DeckDefaults) => void,
): Promise<DeckDefaults> {
  return serial(queueKey(root, '', 'deck-defaults'), async () => {
    const d = await loadDeckDefaults(storage, root)
    fn(d)
    await writeDeckDefaults(storage, root, d)
    return d
  })
}

export async function saveSharedPreset(storage: VaultStorage, root: string, opt: DeckOption): Promise<{ defaults: DeckDefaults; id: string }> {
  const id = sharedPresetId(opt.id)
  const d = await mutateDeckDefaults(storage, root, (s) => { s.presets[id] = { ...opt, id } })
  return { defaults: d, id }
}

/**
 * 「把这个方案设为该分区的默认」= 写进知识库方案库 + 绑定分区，一次写盘。
 * 分两步写（先存方案、再绑默认）中间会短暂出现「方案在但没绑」的中间态，
 * 别的设备恰好此时同步过去就会看到半套配置，所以合成一个原子操作。
 */
export async function makeSharedDefault(
  storage: VaultStorage, root: string, nodeId: string, opt: DeckOption,
): Promise<{ defaults: DeckDefaults; id: string }> {
  const id = sharedPresetId(opt.id)
  const d = await mutateDeckDefaults(storage, root, (s) => {
    s.presets[id] = { ...opt, id }
    s.defaults[nodeId] = id
  })
  return { defaults: d, id }
}

export async function setSharedDefault(storage: VaultStorage, root: string, nodeId: string, presetId: string | null): Promise<DeckDefaults> {
  return mutateDeckDefaults(storage, root, (d) => {
    if (presetId) {
      d.defaults[nodeId] = presetId
    } else {
      delete d.defaults[nodeId]
    }
  })
}

/**
 * 批量写入知识库级方案与分区默认（导入牌组包时一次写完）。
 * 与 makeSharedDefault 的区别：这里要还原包里很多个分区的绑定，逐个写会触发多次整份读改写。
 */
export async function applySharedDefaults(
  storage: VaultStorage, root: string,
  presets: Record<string, DeckOption>, defaults: Record<string, string>,
): Promise<DeckDefaults> {
  return mutateDeckDefaults(storage, root, (d) => {
    for (const [id, p] of Object.entries(presets)) d.presets[id] = { ...p, id }
    for (const [nodeId, pid] of Object.entries(defaults)) if (pid) d.defaults[nodeId] = pid
  })
}

/** 分区当前绑定的方案（用户绑定优先，其次知识库分区默认） */
function boundOption(state: DeckStateFile, nodeId: string, shared?: DeckDefaults): DeckOption | undefined {
  const uid = state.deckPreset[nodeId]
  if (uid) {
    const p = state.presets[uid] ?? shared?.presets[uid]
    if (p) return p
  }
  const sid = shared?.defaults[nodeId]
  if (sid) {
    const p = shared?.presets[sid] ?? state.presets[sid]
    if (p) return p
  }
  return undefined
}

// ---- 学习方案 ----
type TreeLike = { nodes: { id: string; parent: string | null }[] }

/**
 * 分区生效的方案：用户自己和祖先的绑定优先；都没有则用知识库的分区默认（同层或最近祖先）；
 * 最后才是内置默认。
 */
export function effectiveOption(state: DeckStateFile, tree: TreeLike, nodeId: string, shared?: DeckDefaults): DeckOption {
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  let cur: string | null = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const p = boundOption(state, cur, shared)
    if (p) return p
    cur = parentOf.get(cur) ?? null
  }
  return state.presets['opt-default'] ?? defaultDeckOption()
}

/** 方案来源，给面板显示「跟随分区默认 / 我的自定义」 */
export function optionSource(
  state: DeckStateFile, tree: TreeLike, nodeId: string, shared?: DeckDefaults,
): { source: 'user' | 'shared' | 'default'; nodeId: string | null; option: DeckOption } {
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  let cur: string | null = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    if (state.deckPreset[cur] && (state.presets[state.deckPreset[cur]] || shared?.presets[state.deckPreset[cur]])) {
      return { source: 'user', nodeId: cur, option: effectiveOption(state, tree, cur, shared) }
    }
    if (shared?.defaults[cur] && (shared.presets[shared.defaults[cur]] || state.presets[shared.defaults[cur]])) {
      return { source: 'shared', nodeId: cur, option: effectiveOption(state, tree, cur, shared) }
    }
    cur = parentOf.get(cur) ?? null
  }
  return { source: 'default', nodeId: null, option: effectiveOption(state, tree, nodeId, shared) }
}

/** 分区生效的每日上限：预设 → 当前分区覆盖 → 仅限今日覆盖 */
export function effectiveLimits(
  state: DeckStateFile, tree: TreeLike, nodeId: string, today = todayStr(), shared?: DeckDefaults,
): { dailyNew: number; dailyReview: number } {
  const opt = effectiveOption(state, tree, nodeId, shared)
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
 * 每日上限的归属分区（子牌组共用逻辑）：
 * 沿祖先链找**最靠上的**开启「共用」的绑定，用它当池根。
 *
 * 之前是「谁先显式绑定且 shareChildren=true 谁就自成一池」——于是孩子在自己年级上
 * 也绑了单词方案时，那个年级会独占 30 个名额，不再和英语/单词共用，数量就跟家长账户对不上了。
 * 现在：链上所有共用节点归并到最上面的那个根，只有显式绑了「不共用」方案的分区才独立。
 */
export function shareRoot(
  state: DeckStateFile, tree: TreeLike, nodeId: string, shared?: DeckDefaults,
): string {
  const parentOf = new Map(tree.nodes.map((n) => [n.id, n.parent]))
  let cur: string | null = nodeId
  let pool = nodeId
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const opt = boundOption(state, cur, shared)
    if (opt) {
      if (opt.shareChildren) pool = cur
      else if (cur !== nodeId) break      // 上级显式独立：池根就是上面找到的那个
      else return nodeId                  // 自身显式独立方案
    }
    cur = parentOf.get(cur) ?? null
  }
  return pool
}

export async function setDeckPreset(storage: VaultStorage, root: string, userId: string, nodeId: string, presetId: string): Promise<void> {
  await mutate(storage, root, userId, (d) => { d.deckPreset[nodeId] = presetId })
}

/** 清除用户在该分区上的自定义绑定，回到「跟随分区默认」 */
export async function clearDeckPreset(storage: VaultStorage, root: string, userId: string, nodeId: string): Promise<void> {
  await mutate(storage, root, userId, (d) => { delete d.deckPreset[nodeId] })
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

/**
 * 导入牌组包时批量还原「当前用户」的配置：个人方案、分区绑定、额度覆盖、暂停状态。
 * 一次读改写，避免几十个分区逐个写 decks.json（每写一次 Syncthing 都要重传）。
 */
export async function applyImportedDeckConfig(
  storage: VaultStorage, root: string, userId: string,
  cfg: {
    presets?: Record<string, DeckOption>
    deckPreset?: Record<string, string>
    deckLimits?: Record<string, LimitsOverride>
    pausedDecks?: string[]
  },
): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    for (const [id, p] of Object.entries(cfg.presets ?? {})) d.presets[id] = { ...p, id }
    for (const [nodeId, pid] of Object.entries(cfg.deckPreset ?? {})) if (pid) d.deckPreset[nodeId] = pid
    for (const [nodeId, lim] of Object.entries(cfg.deckLimits ?? {})) {
      if (lim.dailyNew !== undefined || lim.dailyReview !== undefined) d.deckLimits[nodeId] = { ...lim }
    }
    for (const nodeId of cfg.pausedDecks ?? []) {
      if (!d.pausedDecks.includes(nodeId)) d.pausedDecks.push(nodeId)
    }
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
