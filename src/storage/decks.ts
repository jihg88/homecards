// 按用户的牌组状态：订阅分区、选项组绑定、暂停计划、卡片级取消背诵
import type { DeckOption } from '../core/model'
import { defaultDeckOption } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'

export interface DeckStateFile {
  version: number
  subscribed: string[]                 // 显式订阅的分区 id
  unsubscribed: string[]               // 父节点已订阅时，单独取消订阅的例外节点
  options: Record<string, DeckOption>  // 分区 id -> 选项组（含 paused 标记）
  cardOverrides: Record<string, 'in' | 'out'> // 卡片 id -> 手动加入/取消背诵（优先于订阅）
}

const pathOf = (userId: string) => `users/${userId}/decks.json`
const EMPTY: DeckStateFile = { version: 1, subscribed: [], unsubscribed: [], options: {}, cardOverrides: {} }

async function read(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  try {
    const d = JSON.parse(await storage.read(join(root, pathOf(userId)))) as DeckStateFile
    return {
      version: 1,
      subscribed: d.subscribed ?? [],
      unsubscribed: d.unsubscribed ?? [],
      options: d.options ?? {},
      cardOverrides: d.cardOverrides ?? {},
    }
  } catch {
    return { ...EMPTY, subscribed: [], unsubscribed: [], options: {}, cardOverrides: {} }
  }
}

async function write(storage: VaultStorage, root: string, userId: string, d: DeckStateFile): Promise<void> {
  await storage.write(join(root, pathOf(userId)), JSON.stringify(d, null, 2))
}

export async function loadDeckState(storage: VaultStorage, root: string, userId: string): Promise<DeckStateFile> {
  return read(storage, root, userId)
}

/**
 * 订阅某分区：
 * - 订阅(on)：加入 subscribed，并清空该节点及其所有子孙的「单独取消」例外（父订阅即全部恢复）
 * - 取消(off)：移出 subscribed，并标记为「单独取消」例外（父订阅时该分支保持关闭）
 */
export async function toggleSubscribe(
  storage: VaultStorage, root: string, userId: string,
  nodeId: string, on: boolean, descendants: (id: string) => string[],
): Promise<void> {
  const d = await read(storage, root, userId)
  const sub = new Set(d.subscribed)
  const unsub = new Set(d.unsubscribed)
  if (on) {
    sub.add(nodeId)
    for (const id of descendants(nodeId)) unsub.delete(id)
  } else {
    sub.delete(nodeId)
    unsub.add(nodeId)
  }
  d.subscribed = [...sub]
  d.unsubscribed = [...unsub]
  await write(storage, root, userId, d)
}

/** 直接设置某节点的有效订阅状态（记忆模式齿轮菜单用），语义同 toggleSubscribe */
export async function setNodeSubscribed(
  storage: VaultStorage, root: string, userId: string,
  nodeId: string, on: boolean, descendants: (id: string) => string[],
): Promise<void> {
  return toggleSubscribe(storage, root, userId, nodeId, on, descendants)
}

export interface NodeSubState { effective: boolean; excepted: boolean }

/**
 * 解析每个节点的有效订阅状态（就近显式状态优先）：
 * 从节点向上找最近的「显式订阅 / 单独取消」，命中订阅=有效、命中取消=无效，都没有=未订阅。
 * excepted=true 表示该节点处于"父已订阅但自己单独取消"的例外状态。
 */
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
    // excepted：自身或最近祖先为"单独取消"，且更上层仍有订阅
    let excepted = false
    if (!effective) {
      let c2: string | null = n.id
      const g2 = new Set<string>()
      while (c2 && !g2.has(c2)) {
        g2.add(c2)
        if (unsub.has(c2)) { excepted = true; break }
        c2 = parentOf.get(c2) ?? null
      }
      if (!hitExplicit) excepted = false
    }
    out[n.id] = { effective, excepted }
  }
  return out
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
  state: DeckStateFile,
  tree: { nodes: { id: string; parent: string | null }[] },
): Set<string> {
  const states = computeSubStates(tree, state)
  const result = new Set<string>()
  for (const [id, p] of Object.entries(cardPartitions)) {
    if (!p) continue
    if (!states[p]?.effective) continue
    if (state.cardOverrides[id] === 'out') continue
    result.add(id)
  }
  return result
}
