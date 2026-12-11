// 「清空今日学习记录」= 真的把该范围退回今天 00:00 的状态。
//
// 做法：
// 1) 卡片状态：用户流水（users/<uid>/journal/*.jsonl）每改一次卡就追加一行带时间戳的 sched，
//    所以"今天开始时的状态"= 基线 + 只应用 cutoff 之前的流水。
//    **只回滚今天评过分的卡**（sched.lastReviewed === 今天），其余卡一张都不碰 ——
//    否则流水被截断/批量重置过时，会把早已学过的老卡误判成"未学习"。
// 2) 今日计数：清掉 daily/*.json 与壳里的 daily（额度恢复）。
// 3) 复习日志：删掉今天那几行，让打卡日历、目标环、连对统计一起回到今天开始。
//
// 不碰：卡片正文、分区树、学习方案、手动排序、片段练习进度（那是独立文件）。
import type { Card, Sched } from '../core/model'
import { defaultSched, todayStr } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'
import { readUserStatesAsOf } from './users'

/** 今天 00:00 的时间戳（本地时区） */
export function startOfToday(now = new Date()): number {
  const d = new Date(now.getTime())
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * 算出「今天动过」的卡片在今天 00:00 时的 sched。
 * 返回 Map 里只有需要改的卡：没动过的卡不在里面（调用方据此跳过）。
 * 今天才学的卡在流水里查不到过去的状态 → 按未学习处理，等同于"今天从没学过"。
 */
export async function schedAtDayStart(
  storage: VaultStorage, root: string, userId: string, cards: Card[], cutoff = startOfToday(),
): Promise<Map<string, Sched>> {
  const today = todayStr()
  const touched = cards.filter((c) => c.sched.lastReviewed === today)
  if (!touched.length) return new Map()
  const asOf = await readUserStatesAsOf(storage, root, userId, cutoff)
  const out = new Map<string, Sched>()
  for (const c of touched) {
    const s = asOf[c.id]
    out.set(c.id, s ? { ...s.sched } : defaultSched())
  }
  return out
}

/**
 * 删掉今天写下的复习日志行（全局 reviews/ 与 users/<uid>/reviews/ 两层都清）。
 * 返回删掉的行数，便于界面上如实告知。
 */
export async function dropTodayReviewLogs(
  storage: VaultStorage, root: string, userId: string, cutoff = startOfToday(),
): Promise<number> {
  const dirs = [join(root, 'reviews'), join(root, `users/${userId}/reviews`)]
  let removed = 0
  for (const dir of dirs) {
    let names: string[] = []
    try { names = await storage.list(dir) } catch { continue }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue
      const path = join(dir, n)
      let text = ''
      try { text = await storage.read(path) } catch { continue }
      if (!text) continue
      const kept: string[] = []
      let hit = 0
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        let t = NaN
        try { t = Date.parse((JSON.parse(line) as { at?: string }).at ?? '') } catch { /* 坏行原样留下 */ }
        if (!Number.isNaN(t) && t >= cutoff) { hit++; continue }
        kept.push(line)
      }
      if (!hit) continue
      removed += hit
      await storage.write(path, kept.join('\n') + (kept.length ? '\n' : ''))
    }
  }
  return removed
}
