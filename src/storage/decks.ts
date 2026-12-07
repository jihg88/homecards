// 按用户的牌组状态：订阅、学习方案（预设库 + 分区绑定 + 覆盖）、每日计数、卡片剔除
//
// 0.5.4 起文件由「一大份 JSON」拆成按粒度的小文件 —— 两台设备同时改不同分区的设置
// 才能不撞出冲突副本，也避免每改一处就把整份配置重传给 Syncthing。
//
// users/<uid>/decks.json               壳：订阅 / 取消订阅 / 卡片级剔除
// users/<uid>/deck/bind/<分区>.json     单个分区的绑定（方案、每日上限、仅限今日、暂停）
// users/<uid>/deck/presets/<方案>.json  个人学习方案
// users/<uid>/deck/daily/<设备>.json    该设备自己的今日计数（每台只写自己那份，天然不冲突）
//
// deck-presets.json                     壳（迁移后只剩 {version:2,split:true}）
// deck-presets/presets/<方案>.json      知识库共享方案
// deck-presets/defaults/<分区>.json     分区默认方案绑定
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
  daily: DailyCounts                          // 今日各分区已学计数（多设备求和后的结果）
}

/** 壳文件（v3）：只留低频、体量小的字段，其余全部拆出去 */
interface StateShell {
  version: number
  subscribed: string[]
  unsubscribed: string[]
  cardOverrides: Record<string, 'in' | 'out'>
}

/** 单个分区的绑定：一个分区一份，写到一起才不会互相覆盖 */
interface BindFile {
  id: string
  preset?: string
  limits?: LimitsOverride
  today?: TodayLimits
  paused?: boolean
}

/** 单台设备的今日计数：文件名带设备 id，只由该设备写 */
interface DailyFile {
  device: string
  date: string
  counts: Record<string, { new: number; review: number }>
}

const STATE_VERSION = 3
const shellPath = (userId: string) => `users/${userId}/decks.json`
const deckDir = (userId: string) => `users/${userId}/deck`
const bindPath = (userId: string, nodeId: string) => `${deckDir(userId)}/bind/${safeName(nodeId)}.json`
const presetPath = (userId: string, id: string) => `${deckDir(userId)}/presets/${safeName(id)}.json`
const dailyDir = (userId: string) => `${deckDir(userId)}/daily`
const dailyPath = (userId: string, deviceId: string) => `${dailyDir(userId)}/${safeName(deviceId)}.json`

/** 只保留文件名安全字符；分区/方案 id 本身都是 [A-Za-z0-9-]，这里只是兜底 */
function safeName(id: string): string {
  return (id || '_').replace(/[^A-Za-z0-9._-]/g, '_')
}

function seedPresets(): Record<string, DeckOption> {
  const m: Record<string, DeckOption> = {}
  for (const p of [...DEFAULT_DECK_OPTIONS, defaultDeckOption()]) m[p.id] = p
  return m
}

function emptyState(): DeckStateFile {
  return {
    version: STATE_VERSION, subscribed: [], unsubscribed: [],
    presets: seedPresets(), deckPreset: {}, deckLimits: {}, todayLimits: {},
    pausedDecks: [], cardOverrides: {}, daily: { date: todayStr(), counts: {} },
  }
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

async function readJson<T>(storage: VaultStorage, path: string): Promise<T | null> {
  try { return JSON.parse(await storage.read(path)) as T } catch { return null }
}

async function listDir(storage: VaultStorage, dir: string): Promise<string[]> {
  try {
    const names = await storage.list(dir)
    return names.filter((n) => n.endsWith('.json'))
  } catch {
    return []
  }
}

async function readManyText(storage: VaultStorage, paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  if (storage.readMany) return storage.readMany(paths)
  const out: Record<string, string> = {}
  await Promise.all(paths.map(async (p) => {
    try { out[p] = await storage.read(p) } catch { /* 缺失跳过 */ }
  }))
  return out
}

/** 旧版（v1/v2）整份 decks.json 的字段 */
type LegacyShell = Partial<StateShell> & {
  presets?: Record<string, DeckOption>
  deckPreset?: Record<string, string>
  deckLimits?: Record<string, LimitsOverride>
  todayLimits?: Record<string, TodayLimits>
  pausedDecks?: string[]
  daily?: DailyCounts
  options?: Record<string, DeckOption>
  split?: boolean
}

function normalizePreset(id: string, p: DeckOption): DeckOption {
  const base0 = defaultDeckOption()
  return {
    ...base0,
    ...p,
    id,
    name: p.name ?? base0.name,
    learningSteps: Array.isArray(p.learningSteps) && p.learningSteps.length ? p.learningSteps : base0.learningSteps,
  }
}

function readBindOf(d: DeckStateFile, nodeId: string): BindFile | null {
  const preset = d.deckPreset[nodeId]
  const limits = d.deckLimits[nodeId]
  const today = d.todayLimits[nodeId]
  const paused = d.pausedDecks.includes(nodeId)
  if (!preset && !limits && !today && !paused) return null
  const out: BindFile = { id: nodeId }
  if (preset) out.preset = preset
  if (limits && (limits.dailyNew !== undefined || limits.dailyReview !== undefined)) {
    out.limits = { ...limits }
  }
  if (today && (today.dailyNew !== undefined || today.dailyReview !== undefined)) out.today = { ...today }
  if (paused) out.paused = true
  return out
}

function applyBind(d: DeckStateFile, nodeId: string, b: BindFile | null): void {
  if (b?.preset) d.deckPreset[nodeId] = b.preset
  if (b?.limits) d.deckLimits[nodeId] = { ...b.limits }
  if (b?.today) d.todayLimits[nodeId] = { ...b.today }
  if (b?.paused) d.pausedDecks.push(nodeId)
}

async function readDailyOwn(storage: VaultStorage, root: string, userId: string, deviceId: string): Promise<DailyFile> {
  const f = await readJson<DailyFile>(storage, join(root, dailyPath(userId, deviceId)))
  const today = todayStr()
  if (!f || f.date !== today) return { device: deviceId, date: today, counts: {} }
  return { device: deviceId, date: today, counts: f.counts ?? {} }
}

/** 读拆分后的状态：3 个目录各 list 一次 + 一次批量读 */
async function readSplit(storage: VaultStorage, root: string, userId: string, shell: StateShell): Promise<DeckStateFile> {
  const base = join(root, deckDir(userId))
  const [presetNames, bindNames, dailyNames] = await Promise.all([
    listDir(storage, `${base}/presets`),
    listDir(storage, `${base}/bind`),
    listDir(storage, `${base}/daily`),
  ])
  const paths = [
    ...presetNames.map((n) => `${base}/presets/${n}`),
    ...bindNames.map((n) => `${base}/bind/${n}`),
    ...dailyNames.map((n) => `${base}/daily/${n}`),
  ]
  const files = await readManyText(storage, paths)
  const d = emptyState()
  d.version = STATE_VERSION
  d.subscribed = shell.subscribed ?? []
  d.unsubscribed = shell.unsubscribed ?? []
  d.cardOverrides = shell.cardOverrides ?? {}

  for (const n of presetNames) {
    const p = parseMaybe(files[`${base}/presets/${n}`]) as DeckOption | null
    if (!p || typeof p.id !== 'string') continue
    d.presets[p.id] = normalizePreset(p.id, p)
  }
  for (const n of bindNames) {
    const b = parseMaybe(files[`${base}/bind/${n}`]) as BindFile | null
    if (!b?.id) continue
    applyBind(d, b.id, b)
  }
  // 今日计数：各设备自己的文件求和（两台设备交替学同一分区时不再互相覆盖）
  const today = todayStr()
  for (const n of dailyNames) {
    const f = parseMaybe(files[`${base}/daily/${n}`]) as DailyFile | null
    if (!f || f.date !== today || !f.counts) continue
    for (const [node, c] of Object.entries(f.counts)) {
      const cur = d.daily.counts[node] ?? { new: 0, review: 0 }
      d.daily.counts[node] = { new: cur.new + (c.new || 0), review: cur.review + (c.review || 0) }
    }
  }
  return ensureDailyReset(d)
}

/** 极简容错解析：坏 JSON 当没有，不让一份坏文件拖垮整个面板 */
function parseMaybe(text: string | undefined): unknown {
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}

/** 旧版整份 decks.json（含 v1 的 options[nodeId]）→ 内存结构 */
function normalizeLegacy(raw: LegacyShell): DeckStateFile {
  const base = emptyState()
  const presets: Record<string, DeckOption> = { ...base.presets }
  for (const [id, p] of Object.entries(raw.presets ?? {})) {
    if (p) presets[id] = normalizePreset(id, p)
  }
  const deckPreset = { ...(raw.deckPreset ?? {}) }
  const pausedDecks = new Set(raw.pausedDecks ?? [])
  if (raw.options) {
    for (const [nodeId, opt] of Object.entries(raw.options)) {
      if (opt && opt.id) {
        presets[opt.id] = normalizePreset(opt.id, opt)
        deckPreset[nodeId] = opt.id
        if (opt.paused) pausedDecks.add(nodeId)
      }
    }
  }
  return {
    version: STATE_VERSION,
    subscribed: raw.subscribed ?? [],
    unsubscribed: raw.unsubscribed ?? [],
    presets,
    deckPreset,
    deckLimits: raw.deckLimits ?? {},
    todayLimits: raw.todayLimits ?? {},
    pausedDecks: [...pausedDecks],
    cardOverrides: raw.cardOverrides ?? {},
    daily: raw.daily ?? { date: todayStr(), counts: {} },
  }
}

/** 把整份配置铺成小文件，然后壳只留 3 个字段（旧版本升级上来时走一次） */
async function migrateToSplit(
  storage: VaultStorage, root: string, userId: string, d: DeckStateFile, deviceId?: string,
): Promise<void> {
  const seeds = seedPresets()
  const jobs: Promise<void>[] = []
  for (const [id, p] of Object.entries(d.presets)) {
    // 内置方案不落盘：读的时候本来就会补，写出去只是白白多 8 个文件
    if (seeds[id] && JSON.stringify(seeds[id]) === JSON.stringify(p)) continue
    jobs.push(storage.write(join(root, presetPath(userId, id)), JSON.stringify(p)))
  }
  const nodes = new Set([
    ...Object.keys(d.deckPreset), ...Object.keys(d.deckLimits), ...Object.keys(d.todayLimits), ...d.pausedDecks,
  ])
  for (const nodeId of nodes) {
    const b = readBindOf(d, nodeId)
    if (b) jobs.push(storage.write(join(root, bindPath(userId, nodeId)), JSON.stringify(b)))
  }
  await Promise.all(jobs)
  // 今日计数归属本机（旧版是"谁最后写算谁的"，迁移时就当成本机这一份）
  if (deviceId && d.daily?.date === todayStr() && Object.keys(d.daily.counts ?? {}).length) {
    await storage.write(
      join(root, dailyPath(userId, deviceId)),
      JSON.stringify({ device: deviceId, date: d.daily.date, counts: d.daily.counts } as DailyFile),
    )
  }
  await writeShell(storage, root, userId, d)
}

async function writeShell(storage: VaultStorage, root: string, userId: string, d: DeckStateFile): Promise<void> {
  const shell: StateShell = {
    version: STATE_VERSION,
    subscribed: d.subscribed,
    unsubscribed: d.unsubscribed,
    cardOverrides: d.cardOverrides,
  }
  await storage.write(join(root, shellPath(userId)), JSON.stringify(shell))
}

/** 只写"这次真的变了"的那几份文件 */
async function writeDiff(
  storage: VaultStorage, root: string, userId: string, before: DeckStateFile, after: DeckStateFile,
): Promise<void> {
  const jobs: Promise<void>[] = []
  const shellBefore = JSON.stringify([before.subscribed, before.unsubscribed, before.cardOverrides])
  const shellAfter = JSON.stringify([after.subscribed, after.unsubscribed, after.cardOverrides])
  if (shellBefore !== shellAfter) jobs.push(writeShell(storage, root, userId, after))

  for (const id of new Set([...Object.keys(before.presets), ...Object.keys(after.presets)])) {
    const a = after.presets[id]
    const b = before.presets[id]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    if (!a) jobs.push(storage.remove(join(root, presetPath(userId, id))))
    else jobs.push(storage.write(join(root, presetPath(userId, id)), JSON.stringify(a)))
  }

  const nodes = new Set([
    ...Object.keys(before.deckPreset), ...Object.keys(before.deckLimits),
    ...Object.keys(before.todayLimits), ...before.pausedDecks,
    ...Object.keys(after.deckPreset), ...Object.keys(after.deckLimits),
    ...Object.keys(after.todayLimits), ...after.pausedDecks,
  ])
  for (const nodeId of nodes) {
    const a = readBindOf(after, nodeId)
    const b = readBindOf(before, nodeId)
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    if (!a) jobs.push(storage.remove(join(root, bindPath(userId, nodeId))))
    else jobs.push(storage.write(join(root, bindPath(userId, nodeId)), JSON.stringify(a)))
  }
  await Promise.all(jobs)
}

/**
 * 读用户牌组状态。
 * deviceId 只用于「旧格式迁移时把今日计数记到本机名下」与写今日计数文件；
 * 不传也能读，只是迁移那一次会丢掉当天的已学数（当天自愈）。
 */
async function read(storage: VaultStorage, root: string, userId: string, deviceId?: string): Promise<DeckStateFile> {
  const shell = await readJson<LegacyShell>(storage, join(root, shellPath(userId)))
  if (!shell) return emptyState()
  if ((shell.version ?? 1) >= STATE_VERSION || shell.split) {
    return readSplit(storage, root, userId, shell as StateShell)
  }
  // 已拆分过、但壳被旧版本 App 写回整份（三端没一起升级时的版本混跑）：
  // 以小文件为准，只把壳修回 v3 —— 否则每次旧版一评分，就会用旧数据把拆分结果盖掉。
  const base = join(root, deckDir(userId))
  const [pn, bn] = await Promise.all([listDir(storage, `${base}/presets`), listDir(storage, `${base}/bind`)])
  if (pn.length || bn.length) {
    const d = await readSplit(storage, root, userId, {
      version: STATE_VERSION,
      subscribed: shell.subscribed ?? [],
      unsubscribed: shell.unsubscribed ?? [],
      cardOverrides: shell.cardOverrides ?? {},
    })
    await writeShell(storage, root, userId, d)
    return d
  }
  const d = normalizeLegacy(shell)
  await migrateToSplit(storage, root, userId, d, deviceId)
  return ensureDailyReset(d)
}

function ensureDailyReset(d: DeckStateFile): DeckStateFile {
  const today = todayStr()
  if (d.daily?.date === today) return d
  return { ...d, daily: { date: today, counts: {} } }
}

/**
 * 读改写统一走同一把锁：复习时"评分（改卡片状态）+ 今日计数（改 decks 文件）"会连续触发，
 * 并发读改同一份文件会互相覆盖（计数丢失、剔除标记回滚）。
 * 返回改完的状态，调用方可以直接更新内存，省掉一次整库重读。
 */
async function mutate(
  storage: VaultStorage, root: string, userId: string, fn: (d: DeckStateFile) => void,
): Promise<DeckStateFile> {
  return serial(queueKey(root, userId, 'decks'), async () => {
    const before = ensureDailyReset(await read(storage, root, userId))
    const d = clone(before)
    fn(d)
    await writeDiff(storage, root, userId, before, d)
    return d
  })
}

export async function loadDeckState(
  storage: VaultStorage, root: string, userId: string, deviceId?: string,
): Promise<DeckStateFile> {
  return read(storage, root, userId, deviceId)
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
 * 不用每个账户再点一遍；想微调就在自己账户里改（改动只落在自己的 decks 目录）。
 */
export interface DeckDefaults {
  version: number
  /** 知识库级方案库（所有用户可见、可套用） */
  presets: Record<string, DeckOption>
  /** 分区 -> 默认方案 id */
  defaults: Record<string, string>
}

const SHARED_SHELL = 'deck-presets.json'
const SHARED_DIR = 'deck-presets'
const SHARED_VERSION = 2
const sharedPresetPath = (id: string) => `${SHARED_DIR}/presets/${safeName(id)}.json`
const sharedDefaultPath = (nodeId: string) => `${SHARED_DIR}/defaults/${safeName(nodeId)}.json`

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

const emptyDefaults = (): DeckDefaults => ({ version: SHARED_VERSION, presets: {}, defaults: {} })

/** 单个共享方案归一化（补默认值 + 补 shared- 前缀） */
function normalizeSharedPreset(key: string, p: DeckOption): { id: string; option: DeckOption; renamed: boolean } {
  const id = sharedPresetId(key)
  return { id, option: normalizePreset(id, p), renamed: id !== key }
}

async function readSharedSplit(storage: VaultStorage, root: string): Promise<DeckDefaults> {
  const base = join(root, SHARED_DIR)
  const [presetNames, defaultNames] = await Promise.all([
    listDir(storage, `${base}/presets`),
    listDir(storage, `${base}/defaults`),
  ])
  const paths = [
    ...presetNames.map((n) => `${base}/presets/${n}`),
    ...defaultNames.map((n) => `${base}/defaults/${n}`),
  ]
  const files = await readManyText(storage, paths)
  const out = emptyDefaults()
  for (const n of presetNames) {
    const p = parseMaybe(files[`${base}/presets/${n}`]) as DeckOption | null
    if (!p || typeof p.id !== 'string') continue
    const { id, option } = normalizeSharedPreset(p.id, p)
    out.presets[id] = option
  }
  for (const n of defaultNames) {
    const d = parseMaybe(files[`${base}/defaults/${n}`]) as { id?: string; preset?: string } | null
    if (!d?.id || !d.preset) continue
    out.defaults[d.id] = sharedPresetId(d.preset)
  }
  return out
}

async function writeSharedShell(storage: VaultStorage, root: string): Promise<void> {
  // 壳只留版本号：新版本靠它认出"已经拆过"，旧版本读到空配置（三端要一起升级）
  await storage.write(join(root, SHARED_SHELL), JSON.stringify({ version: SHARED_VERSION, split: true }))
}

/** 旧版整份 deck-presets.json → 拆成小文件（升级后第一次读时走一次） */
async function migrateShared(storage: VaultStorage, root: string, d: DeckDefaults): Promise<void> {
  const jobs: Promise<void>[] = []
  for (const [id, p] of Object.entries(d.presets)) {
    jobs.push(storage.write(join(root, sharedPresetPath(id)), JSON.stringify(p)))
  }
  for (const [nodeId, pid] of Object.entries(d.defaults)) {
    if (!pid) continue
    jobs.push(storage.write(join(root, sharedDefaultPath(nodeId)), JSON.stringify({ id: nodeId, preset: sharedPresetId(pid) })))
  }
  await Promise.all(jobs)
  await writeSharedShell(storage, root)
}

export async function loadDeckDefaults(storage: VaultStorage, root: string): Promise<DeckDefaults> {
  const shell = await readJson<{ version?: number; split?: boolean; presets?: Record<string, DeckOption>; defaults?: Record<string, string> }>(
    storage, join(root, SHARED_SHELL),
  )
  if (!shell) return emptyDefaults()
  if ((shell.version ?? 1) >= SHARED_VERSION || shell.split) return readSharedSplit(storage, root)

  // 同样防版本混跑：目录里已经有拆好的文件，就以文件为准，只把壳修回来
  const [pn, dn] = await Promise.all([
    listDir(storage, join(root, SHARED_DIR, 'presets')),
    listDir(storage, join(root, SHARED_DIR, 'defaults')),
  ])
  if (pn.length || dn.length) {
    await writeSharedShell(storage, root)
    return readSharedSplit(storage, root)
  }

  // 兼容旧格式：整份读出来 → 迁移 → 返回
  const presets: Record<string, DeckOption> = {}
  const rename: Record<string, string> = {}
  for (const [key, p] of Object.entries(shell.presets ?? {})) {
    if (!p) continue
    const { id, option, renamed } = normalizeSharedPreset(key, p)
    if (renamed) rename[key] = id
    presets[id] = option
  }
  const defaults: Record<string, string> = {}
  for (const [nodeId, pid] of Object.entries(shell.defaults ?? {})) defaults[nodeId] = rename[pid] ?? pid
  const d: DeckDefaults = { version: SHARED_VERSION, presets, defaults }
  await migrateShared(storage, root, d)
  return d
}

/** 只写变了的那几份共享文件（面板里"保存方案"和"设为分区默认"连着点时不会互相覆盖） */
async function writeSharedDiff(
  storage: VaultStorage, root: string, before: DeckDefaults, after: DeckDefaults,
): Promise<void> {
  const jobs: Promise<void>[] = []
  for (const id of new Set([...Object.keys(before.presets), ...Object.keys(after.presets)])) {
    const a = after.presets[id]
    const b = before.presets[id]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    if (!a) jobs.push(storage.remove(join(root, sharedPresetPath(id))))
    else jobs.push(storage.write(join(root, sharedPresetPath(id)), JSON.stringify(a)))
  }
  for (const nodeId of new Set([...Object.keys(before.defaults), ...Object.keys(after.defaults)])) {
    const a = after.defaults[nodeId]
    const b = before.defaults[nodeId]
    if (a === b) continue
    if (!a) jobs.push(storage.remove(join(root, sharedDefaultPath(nodeId))))
    else jobs.push(storage.write(join(root, sharedDefaultPath(nodeId)), JSON.stringify({ id: nodeId, preset: a })))
  }
  await Promise.all(jobs)
}

/** 读改写同一把锁：面板里「保存方案」和「设为分区默认」往往连着点两下，不加锁会互相覆盖 */
async function mutateDeckDefaults(
  storage: VaultStorage, root: string, fn: (d: DeckDefaults) => void,
): Promise<DeckDefaults> {
  return serial(queueKey(root, '', 'deck-defaults'), async () => {
    const before = await loadDeckDefaults(storage, root)
    const d = clone(before)
    fn(d)
    await writeSharedDiff(storage, root, before, d)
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
 * 一次读改写，避免几十个分区逐个写（每写一次 Syncthing 都要重传）。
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

/**
 * 今日计数求和：只读 daily 目录（2~3 次桥接往返），不再顺带把方案/绑定也读一遍 ——
 * 手机上每评一张卡都多读一次整份配置，几十毫秒白白堆起来。
 */
async function aggregateDaily(storage: VaultStorage, root: string, userId: string): Promise<DailyCounts> {
  const today = todayStr()
  const dir = join(root, dailyDir(userId))
  const names = await listDir(storage, dir)
  const paths = names.filter((n) => n.endsWith('.json')).map((n) => join(dir, n))
  const files = await readManyText(storage, paths)
  const counts: DailyCounts['counts'] = {}
  for (const p of paths) {
    const f = parseMaybe(files[p]) as DailyFile | null
    if (!f || f.date !== today || !f.counts) continue
    for (const [node, c] of Object.entries(f.counts)) {
      const cur = counts[node] ?? { new: 0, review: 0 }
      counts[node] = { new: cur.new + (c.new || 0), review: cur.review + (c.review || 0) }
    }
  }
  return { date: today, counts }
}

/**
 * 记录一次学习，用于每日上限计数；返回**聚合后的今日计数**（调用方并进内存状态即可）。
 *
 * 0.5.4：计数按设备分文件（daily/<设备>.json），读的时候求和。
 * 以前两台设备各自整份读改写同一个计数，读到的是对方的旧值 → 交替学一节就少一节，
 * 「今天还剩多少个新卡」跟着忽多忽少。现在每台只写自己那份，物理上不可能互相覆盖。
 */
export async function bumpDaily(
  storage: VaultStorage, root: string, userId: string, deviceId: string, nodeId: string | null, kind: 'new' | 'review',
): Promise<DailyCounts | null> {
  if (!nodeId) return null
  return serial(queueKey(root, userId, 'decks'), async () => {
    const own = await readDailyOwn(storage, root, userId, deviceId)
    const mine = own.counts[nodeId] ?? { new: 0, review: 0 }
    if (kind === 'new') mine.new += 1; else mine.review += 1
    own.counts[nodeId] = mine
    await storage.write(join(root, dailyPath(userId, deviceId)), JSON.stringify(own as DailyFile))
    return aggregateDaily(storage, root, userId)
  })
}

/** 清空指定分区的今日学习计数（可传多个池根）—— 各设备那份也要一起清，否则刷新又回来了 */
export async function clearDailyCounts(storage: VaultStorage, root: string, userId: string, nodeIds: string[]): Promise<void> {
  await mutate(storage, root, userId, (d) => {
    for (const id of nodeIds) delete d.daily.counts[id]
  })
  const dir = join(root, dailyDir(userId))
  const names = await listDir(storage, dir)
  if (!names.length) return
  const paths = names.map((n) => join(dir, n))
  const files = await readManyText(storage, paths)
  await Promise.all(paths.map(async (p) => {
    const f = parseMaybe(files[p]) as DailyFile | null
    if (!f?.counts) return
    let changed = false
    for (const id of nodeIds) if (id in f.counts) { delete f.counts[id]; changed = true }
    if (changed) await storage.write(p, JSON.stringify(f))
  }))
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
