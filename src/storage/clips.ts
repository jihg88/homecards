// 片段进度落盘（0.6.1）
//
// 位置：users/<uid>/clips/<设备>.jsonl —— 每台设备写自己的追加式流水，
// 与 users/<uid>/journal/ 同款思路：单行约 100 B、追加写、天然不冲突。
// **绝不写回 cards/*.json**：原卡的 sched 是"这张卡"的进度，片段是它的分身，两者互不影响。
import type { Sched } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'
import { queueKey, serial } from './queue'
import { isConflictName } from './conflicts'
import type { ClipProgress } from '../core/clips'

interface ClipEntry {
  t: number
  id: string
  sched?: Sched
  /** 删除这一条（片段数变少或用户重置） */
  d?: true
  /** 删掉这张卡名下所有片段（id 填卡 id） */
  all?: true
}

const clipDir = (userId: string) => `users/${userId}/clips`
/** 片段流水只增不减：只读尾部足够（几年下来也就几百 KB） */
const TAIL_BYTES = 256 * 1024

export async function loadClipProgress(storage: VaultStorage, root: string, userId: string): Promise<ClipProgress> {
  const dir = join(root, clipDir(userId))
  let names: string[] = []
  try {
    names = await storage.list(dir)
  } catch {
    return {}   // 没练过片段：不建目录、不报错
  }
  const entries: ClipEntry[] = []
  for (const n of names) {
    if (!n.endsWith('.jsonl') || isConflictName(n)) continue
    let text = ''
    try { text = await storage.read(join(root, clipDir(userId), n)) } catch { continue }
    if (!text) continue
    if (text.length > TAIL_BYTES) {
      const cut = text.indexOf('\n', text.length - TAIL_BYTES)
      text = cut >= 0 ? text.slice(cut + 1) : text
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line) as ClipEntry
        if (e?.id) entries.push(e)
      } catch { /* 坏行跳过 */ }
    }
  }
  entries.sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
  const out: ClipProgress = {}
  for (const e of entries) {
    if (e.all) {
      const prefix = `${e.id}#`
      for (const k of Object.keys(out)) if (k.startsWith(prefix)) delete out[k]
      continue
    }
    if (e.d) { delete out[e.id]; continue }
    if (e.sched) out[e.id] = e.sched
  }
  return out
}

/** 追加若干片段的调度（一次评分一条；串行保证同键后写的一定排在后面） */
export async function appendClipProgress(
  storage: VaultStorage, root: string, userId: string, deviceId: string,
  entries: Array<{ id: string; sched: Sched }>,
): Promise<void> {
  if (!entries.length) return
  const path = join(root, clipDir(userId), `${deviceId}.jsonl`)
  await serial(queueKey(root, userId, 'clips'), async () => {
    for (const e of entries) {
      await storage.append(path, JSON.stringify({ t: Date.now(), id: e.id, sched: e.sched }))
    }
  })
}

/** 卡片被删/被改成别的牌型时，把它的所有片段进度一起标记删除 */
export async function dropClipProgressOfCard(
  storage: VaultStorage, root: string, userId: string, deviceId: string, cardId: string,
): Promise<void> {
  const path = join(root, clipDir(userId), `${deviceId}.jsonl`)
  await serial(queueKey(root, userId, 'clips'), async () => {
    await storage.append(path, JSON.stringify({ t: Date.now(), id: cardId, all: true }))
  })
}
