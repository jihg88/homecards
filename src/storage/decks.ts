// 按用户的牌组状态：订阅分区、选项组绑定、暂停计划、卡片级取消背诵
import type { DeckOption } from '../core/model'
import { defaultDeckOption } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'

export interface DeckStateFile {
  version: number
  subscribed: string[]                 // 订阅的分区 id（父订阅自动覆盖子孙）
  options: Record<string, DeckOption>  // 分区 id -> 选项组（含 paused 标记）
  cardOverrides: Record<string, 'in' | 'out'> // 卡片 id -> 手动加入/取消背诵（优先于订阅）
}

const pathOf = (userId: string) => `users/${userId}/decks.json`
const EMPTY: DeckStateFile = { version: 1, subscribed: [], options: {}, cardOverrides: {} }

async function read(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  try {
    const d = JSON.parse(await storage.read(join(root, pathOf(userId)))) as DeckStateFile
    return { version: 1, subscribed: d.subscribed ?? [], options: d.options ?? {}, cardOverrides: d.cardOverrides ?? {} }
  } catch {
    return { ...EMPTY, subscribed: [], options: {}, cardOverrides: {} }
  }
}

async function write(storage: VaultStorage, root: string, userId: string, d: DeckStateFile): Promise<void> {
  await storage.write(join(root, pathOf(userId)), JSON.stringify(d, null, 2))
}

export async function loadDeckState(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  return read(storage, root, userId)
}

export async function toggleSubscribe(storage: VaultStorage, root: string, userId: string, nodeId: string, on: boolean): Promise<void> {
  const d = await read(storage, root, userId)
  const set = new Set(d.subscribed)
  if (on) set.add(nodeId); else set.delete(nodeId)
  d.subscribed = [...set]
  await write(storage, root, userId, d)
}

export async function setDeckOption(storage: VaultStorage, root: string, userId: string, nodeId: string, opt: DeckOption): Promise<void> {
  const d = await read(storage, root, userId)
  d.options[nodeId] = opt
  await write(storage, root, userId, d)
}

export async function setDeckPaused(storage: VaultStorage, root: string, userId: string, nodeId: string, paused: boolean): Promise<void> {
  const d = await read(storage, root, userId)
  const cur = d.options[nodeId]
  if (cur) d.options[nodeId] = { ...cur, paused }
  else d.options[nodeId] = { ...defaultDeckOption(), paused }
  await write(storage, root, userId, d)
}

export async function setCardOverride(storage: VaultStorage, root: string, userId: string, cardId: string, state: 'in' | 'out' | null): Promise<void> {
  const d = await read(storage, root, userId)
  if (state === null) delete d.cardOverrides[cardId]
  else d.cardOverrides[cardId] = state
  await write(storage, root, userId, d)
}

/**
 * 计算某用户实际进入记忆队列的卡片：
 * 订阅分区（含子孙）下的全部卡片默认「正常记忆」；卡片可被单独标记「无需记忆」（override='out'）剔除。
 * 未订阅的分区，卡片即使旧数据里 inReview=true 也不进入——统一以订阅为准。
 */
export function resolveReviewIds(
  cardPartitions: Record<string, string | null>,
  state: DeckStateFile, descendants: (nodeId: string) => string[],
): Set<string> {
  const subscribedIds = new Set<string>()
  for (const node of state.subscribed) for (const d of descendants(node)) subscribedIds.add(d)
  const result = new Set<string>()
  for (const [id, p] of Object.entries(cardPartitions)) {
    if (!p || !subscribedIds.has(p)) continue
    if (state.cardOverrides[id] === 'out') continue
    result.add(id)
  }
  return result
}
