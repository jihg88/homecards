// 多用户：牌库内容公用，收藏/背诵/调度/复习日志按用户独立
import type { Card, ReviewLog, Sched } from '../core/model'
import { defaultSched, uid } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'
import { queueKey, serial } from './queue'

export interface UserInfo {
  id: string
  name: string
  created: string
}

interface UserRegistry {
  users: UserInfo[]
  current: string
}

export interface UserCardState {
  favorite: boolean
  inReview: boolean
  sched: Sched
}

interface UserStateFile {
  version: number
  /** 整份写基线的时间戳；早于它的流水条目一律忽略（批量重置用得到） */
  t0?: number
  cards: Record<string, UserCardState>
}

/**
 * 增量流水：每改一张卡只追加一行，不再重写整份 state.json。
 *
 * 为什么要这样改：
 * 1) 7000 张卡时 state.json 约 0.9 MB，评一次分就要整份重写 + Syncthing 重传 0.9 MB，
 *    点得越快传得越多，还容易撞出冲突副本；
 * 2) 每次写都要"读整份 → 改一张 → 写整份"，两次评分重叠就会互相覆盖（丢进度）。
 * 流水是追加写，单行约 150 B，且文件名带设备 ID —— 每台设备写自己的文件，天然不冲突。
 */
interface JournalEntry {
  t: number
  id: string
  favorite?: boolean
  inReview?: boolean
  sched?: Sched
  /** 删除该卡的记录（删卡 / 用户删除卡片状态时） */
  d?: true
}

const REGISTRY = 'users/users.json'
const statePath = (userId: string) => `users/${userId}/state.json`
const journalDir = (userId: string) => `users/${userId}/journal`
const reviewDir = (userId: string) => `users/${userId}/reviews`

const DEFAULT_REGISTRY: UserRegistry = {
  users: [{ id: 'u-default', name: '默认用户', created: new Date().toISOString() }],
  current: 'u-default',
}

/** 复习日志可能累积到很大，超过这个长度只读尾部（统计只看最近的部分） */
const LOG_TAIL_BYTES = 512 * 1024

export async function readRegistryForUsers(storage: VaultStorage, root: string): Promise<UserRegistry> {
  try {
    const reg = JSON.parse(await storage.read(join(root, REGISTRY))) as UserRegistry
    if (reg.users?.length && reg.current) return reg
  } catch { /* 首次未创建 */ }
  await storage.write(join(root, REGISTRY), JSON.stringify(DEFAULT_REGISTRY))
  return { ...DEFAULT_REGISTRY }
}

async function writeRegistry(storage: VaultStorage, root: string, reg: UserRegistry): Promise<void> {
  await storage.write(join(root, REGISTRY), JSON.stringify(reg))
}

async function readBase(storage: VaultStorage, root: string, userId: string): Promise<UserStateFile> {
  try {
    const raw = JSON.parse(await storage.read(join(root, statePath(userId)))) as Partial<UserStateFile>
    return { version: 1, t0: raw.t0 ?? 0, cards: raw.cards ?? {} }
  } catch {
    return { version: 1, t0: 0, cards: {} }
  }
}

async function writeBase(storage: VaultStorage, root: string, userId: string, state: UserStateFile): Promise<void> {
  await storage.write(join(root, statePath(userId)), JSON.stringify(state))
}

/** 读流水：按 t 升序应用；坏行直接跳过（宁可少一条状态，也不能整份读失败） */
async function readJournal(storage: VaultStorage, root: string, userId: string, t0: number): Promise<JournalEntry[]> {
  const dir = join(root, journalDir(userId))
  let names: string[] = []
  try {
    names = await storage.list(dir)
  } catch {
    return []
  }
  const out: JournalEntry[] = []
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue
    let text = ''
    try { text = await storage.read(join(root, journalDir(userId), n)) } catch { continue }
    if (!text) continue
    if (text.length > LOG_TAIL_BYTES) text = text.slice(text.length - LOG_TAIL_BYTES)
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line) as JournalEntry
        if (!e?.id) continue
        if (e.t && t0 && e.t <= t0) continue   // 基线之后的整体重置，早于它的流水作废
        out.push(e)
      } catch { /* 坏行跳过 */ }
    }
  }
  out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
  return out
}

function applyEntry(cards: Record<string, UserCardState>, e: JournalEntry): void {
  if (e.d) { delete cards[e.id]; return }
  const cur = cards[e.id]
  cards[e.id] = {
    favorite: e.favorite ?? cur?.favorite ?? false,
    inReview: e.inReview ?? cur?.inReview ?? false,
    sched: e.sched ?? cur?.sched ?? defaultSched(),
  }
}

/** 基线 + 流水合并成当前状态 */
async function readState(storage: VaultStorage, root: string, userId: string): Promise<UserStateFile> {
  const base = await readBase(storage, root, userId)
  const entries = await readJournal(storage, root, userId, base.t0 ?? 0)
  if (!entries.length) return base
  const cards: Record<string, UserCardState> = { ...base.cards }
  for (const e of entries) applyEntry(cards, e)
  return { version: 1, t0: base.t0 ?? 0, cards }
}

/**
 * 读到某个时间点为止的卡片状态（「清空今日记录」回滚用）：
 * 只应用 t < cutoff 的流水条目，得到的就是 cutoff 那一刻的状态。
 */
export async function readUserStatesAsOf(
  storage: VaultStorage, root: string, userId: string, cutoff: number,
): Promise<Record<string, UserCardState>> {
  const base = await readBase(storage, root, userId)
  const entries = await readJournal(storage, root, userId, base.t0 ?? 0)
  const cards: Record<string, UserCardState> = { ...base.cards }
  for (const e of entries) {
    if ((e.t ?? 0) >= cutoff) continue
    applyEntry(cards, e)
  }
  return cards
}

/** 为新用户初始化全库状态：默认全部未收藏、未背诵、全新调度 */
export async function initUserState(storage: VaultStorage, root: string, userId: string, cards: Card[]): Promise<void> {
  const existing = await readState(storage, root, userId)
  if (Object.keys(existing.cards).length > 0) return
  const state: UserStateFile = { version: 1, t0: 0, cards: {} }
  for (const c of cards) state.cards[c.id] = { favorite: false, inReview: false, sched: defaultSched() }
  await writeBase(storage, root, userId, state)
}

/** 默认用户首次使用时，把旧卡片里的状态迁入个人状态文件 */
export async function migrateDefaultUser(storage: VaultStorage, root: string, cards: Card[]): Promise<void> {
  // 已有个人状态文件就不动，避免覆盖用户已有的学习进度
  if (await storage.exists(join(root, statePath('u-default')))) return
  const state: UserStateFile = { version: 1, t0: 0, cards: {} }
  for (const c of cards) state.cards[c.id] = { favorite: c.favorite, inReview: c.inReview, sched: c.sched }
  await writeBase(storage, root, 'u-default', state)
}

export async function listUsers(storage: VaultStorage, root: string): Promise<UserInfo[]> {
  return (await readRegistryForUsers(storage, root)).users
}

export async function currentUser(storage: VaultStorage, root: string): Promise<string> {
  const reg = await readRegistryForUsers(storage, root)
  return reg.users.some((u) => u.id === reg.current) ? reg.current : reg.users[0].id
}

export async function switchUser(storage: VaultStorage, root: string, userId: string): Promise<void> {
  const reg = await readRegistryForUsers(storage, root)
  if (!reg.users.some((u) => u.id === userId)) throw new Error('用户不存在')
  reg.current = userId
  await writeRegistry(storage, root, reg)
}

export async function addUser(storage: VaultStorage, root: string, name: string, cards: Card[]): Promise<UserInfo> {
  const reg = await readRegistryForUsers(storage, root)
  const user: UserInfo = { id: uid('u'), name: name.trim(), created: new Date().toISOString() }
  reg.users.push(user)
  await writeRegistry(storage, root, reg)
  await initUserState(storage, root, user.id, cards)
  return user
}

export async function renameUser(storage: VaultStorage, root: string, userId: string, name: string): Promise<void> {
  const reg = await readRegistryForUsers(storage, root)
  const user = reg.users.find((u) => u.id === userId)
  if (!user) return
  user.name = name.trim()
  await writeRegistry(storage, root, reg)
}

export async function removeUser(storage: VaultStorage, root: string, userId: string): Promise<void> {
  const reg = await readRegistryForUsers(storage, root)
  if (reg.users.length <= 1) throw new Error('至少保留一个用户')
  reg.users = reg.users.filter((u) => u.id !== userId)
  if (reg.current === userId) reg.current = reg.users[0].id
  await writeRegistry(storage, root, reg)
  // 个人状态与日志移入回收目录，不直接删除，避免误删
  await storage.write(
    join(root, 'users', '_trash', `${userId}-state.json`),
    JSON.stringify(await readState(storage, root, userId)),
  )
}

/** 读取用户名下所有卡的个人状态（loadVault 用） */
export async function loadUserStates(storage: VaultStorage, root: string, userId: string): Promise<Record<string, UserCardState>> {
  return (await readState(storage, root, userId)).cards
}

/**
 * 保存某张卡的个人状态：只追加一行流水。
 * 串行执行是为了保证同一张卡连续两次评分时，后写的一定排在后面。
 */
export async function saveUserCardState(
  storage: VaultStorage, root: string, userId: string, card: Card, deviceId = 'unknown',
): Promise<void> {
  await serial(queueKey(root, userId, 'state'), async () => {
    await storage.append(
      join(root, journalDir(userId), `${deviceId}.jsonl`),
      JSON.stringify({ t: Date.now(), id: card.id, favorite: card.favorite, inReview: card.inReview, sched: card.sched }),
    )
  })
}

export async function dropUserCardState(
  storage: VaultStorage, root: string, userId: string, cardId: string, deviceId = 'unknown',
): Promise<void> {
  await serial(queueKey(root, userId, 'state'), async () => {
    await storage.append(join(root, journalDir(userId), `${deviceId}.jsonl`), JSON.stringify({ t: Date.now(), id: cardId, d: true }))
  })
}

/**
 * 批量重置若干卡片的调度。这类操作一次改很多张，写流水反而更长，
 * 所以整份写基线并把 t0 推到当前时间 —— 之前的流水条目自动作废，不会被旧进度盖回来。
 */
export async function bulkResetUserSched(
  storage: VaultStorage, root: string, userId: string, entries: Record<string, Sched>,
): Promise<void> {
  await serial(queueKey(root, userId, 'state'), async () => {
    const state = await readState(storage, root, userId)
    for (const [id, sched] of Object.entries(entries)) {
      const cur = state.cards[id]
      if (cur) state.cards[id] = { ...cur, sched }
      else state.cards[id] = { favorite: false, inReview: false, sched }
    }
    state.t0 = Date.now()
    await writeBase(storage, root, userId, state)
  })
}

export async function appendUserReview(storage: VaultStorage, root: string, userId: string, deviceId: string, log: ReviewLog): Promise<void> {
  await storage.append(join(root, reviewDir(userId), `${deviceId}.jsonl`), JSON.stringify(log))
}

export async function loadUserReviewLogs(storage: VaultStorage, root: string, userId: string): Promise<ReviewLog[]> {
  const names = await storage.list(join(root, reviewDir(userId)))
  const logs: ReviewLog[] = []
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue
    try {
      let text = await storage.read(join(root, reviewDir(userId), n))
      // 日志只增不减：几年下来能到几 MB，解析整份会拖慢每次刷新
      if (text.length > LOG_TAIL_BYTES) {
        const cut = text.indexOf('\n', text.length - LOG_TAIL_BYTES)
        text = cut >= 0 ? text.slice(cut + 1) : text
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try { logs.push(JSON.parse(line) as ReviewLog) } catch { /* 跳过坏行 */ }
      }
    } catch { /* 跳过坏文件 */ }
  }
  return logs
}
