// 多用户：牌库内容公用，收藏/背诵/调度/复习日志按用户独立
import type { Card, ReviewLog, Sched } from '../core/model'
import { defaultSched, uid } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'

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
  cards: Record<string, UserCardState>
}

const REGISTRY = 'users/users.json'
const statePath = (userId: string) => `users/${userId}/state.json`
const reviewDir = (userId: string) => `users/${userId}/reviews`

const DEFAULT_REGISTRY: UserRegistry = {
  users: [{ id: 'u-default', name: '默认用户', created: new Date().toISOString() }],
  current: 'u-default',
}

export async function readRegistryForUsers(storage: VaultStorage, root: string): Promise<UserRegistry> {
  try {
    const reg = JSON.parse(await storage.read(join(root, REGISTRY))) as UserRegistry
    if (reg.users?.length && reg.current) return reg
  } catch { /* 首次未创建 */ }
  await storage.write(join(root, REGISTRY), JSON.stringify(DEFAULT_REGISTRY, null, 2))
  return { ...DEFAULT_REGISTRY }
}

async function writeRegistry(storage: VaultStorage, root: string, reg: UserRegistry): Promise<void> {
  await storage.write(join(root, REGISTRY), JSON.stringify(reg, null, 2))
}

async function readState(storage: VaultStorage, root: string, userId: string): Promise<UserStateFile> {
  try {
    return JSON.parse(await storage.read(join(root, statePath(userId)))) as UserStateFile
  } catch {
    return { version: 1, cards: {} }
  }
}

async function writeState(storage: VaultStorage, root: string, userId: string, state: UserStateFile): Promise<void> {
  await storage.write(join(root, statePath(userId)), JSON.stringify(state, null, 2))
}

/** 为新用户初始化全库状态：默认全部未收藏、未背诵、全新调度 */
export async function initUserState(storage: VaultStorage, root: string, userId: string, cards: Card[]): Promise<void> {
  const existing = await readState(storage, root, userId)
  if (Object.keys(existing.cards).length > 0) return
  const state: UserStateFile = { version: 1, cards: {} }
  for (const c of cards) state.cards[c.id] = { favorite: false, inReview: false, sched: defaultSched() }
  await writeState(storage, root, userId, state)
}

/** 默认用户首次使用时，把旧卡片里的状态迁入个人状态文件 */
export async function migrateDefaultUser(storage: VaultStorage, root: string, cards: Card[]): Promise<void> {
  // 已有个人状态文件就不动，避免覆盖用户已有的学习进度
  if (await storage.exists(join(root, statePath('u-default')))) return
  const state: UserStateFile = { version: 1, cards: {} }
  for (const c of cards) state.cards[c.id] = { favorite: c.favorite, inReview: c.inReview, sched: c.sched }
  await writeState(storage, root, 'u-default', state)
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
  await storage.write(join(root, 'users', '_trash', `${userId}-state.json`), JSON.stringify(await readState(storage, root, userId), null, 2))
}

/** 读取用户名下所有卡的个人状态（loadVault 用） */
export async function loadUserStates(storage: VaultStorage, root: string, userId: string): Promise<Record<string, UserCardState>> {
  return (await readState(storage, root, userId)).cards
}

/** 保存某张卡的个人状态；内容字段仍由 saveCard 写入公用卡片文件 */
export async function saveUserCardState(storage: VaultStorage, root: string, userId: string, card: Card): Promise<void> {
  const state = await readState(storage, root, userId)
  state.cards[card.id] = { favorite: card.favorite, inReview: card.inReview, sched: card.sched }
  await writeState(storage, root, userId, state)
}

export async function dropUserCardState(storage: VaultStorage, root: string, userId: string, cardId: string): Promise<void> {
  const state = await readState(storage, root, userId)
  if (state.cards[cardId]) {
    delete state.cards[cardId]
    await writeState(storage, root, userId, state)
  }
}

/** 批量重置若干卡片的调度（一次读写，避免逐卡写状态文件） */
export async function bulkResetUserSched(storage: VaultStorage, root: string, userId: string, entries: Record<string, Sched>): Promise<void> {
  const state = await readState(storage, root, userId)
  for (const [id, sched] of Object.entries(entries)) {
    const cur = state.cards[id]
    if (cur) state.cards[id] = { ...cur, sched }
    else state.cards[id] = { favorite: false, inReview: false, sched }
  }
  await writeState(storage, root, userId, state)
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
      const text = await storage.read(join(root, reviewDir(userId), n))
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try { logs.push(JSON.parse(line) as ReviewLog) } catch { /* 跳过坏行 */ }
      }
    } catch { /* 跳过坏文件 */ }
  }
  return logs
}
