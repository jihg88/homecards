// 学习足迹：从复习日志推导打卡日历、连续天数与徽章。
// 不新增任何存储 —— reviews/<device>.jsonl 已经是事实来源，换设备/重装都不会丢。
import type { ReviewLog } from './model'
import { addDays, todayStr } from './model'

/** ISO 时间 → 本地日期（日志里的 at 是 UTC ISO，直接切前 10 位在东八区会差一天） */
export function localDateOf(at: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return at.slice(0, 10)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export interface DayStat {
  /** 当天有作答的不同卡片数（目标按"张"算，一轮里同一张卡再现多次只算 1 张） */
  cards: number
  /** 当天作答次数（含同一张卡的重复出现） */
  answers: number
}

export function dailyStats(logs: ReviewLog[]): Map<string, DayStat> {
  const seen = new Map<string, Set<string>>()
  const out = new Map<string, DayStat>()
  for (const l of logs) {
    if (!l?.at) continue
    const day = localDateOf(l.at)
    let set = seen.get(day)
    if (!set) { set = new Set(); seen.set(day, set) }
    set.add(l.card)
    const cur = out.get(day)
    if (cur) cur.answers++
    else out.set(day, { cards: 0, answers: 1 })
  }
  for (const [day, set] of seen) {
    const cur = out.get(day)
    if (cur) cur.cards = set.size
  }
  return out
}

export interface StreakInfo {
  /** 当前连续天数（今天还没学不算断，从昨天往前数） */
  current: number
  /** 历史最长连续天数 */
  best: number
  /** 有记录的天数 */
  activeDays: number
  /** 累计卡片数（张次去重） */
  totalCards: number
  /** 今日卡片数 */
  todayCards: number
  /** 今日作答次数 */
  todayAnswers: number
}

export function streakInfo(daily: Map<string, DayStat>, today = todayStr()): StreakInfo {
  const has = (d: string) => (daily.get(d)?.cards ?? 0) > 0
  let current = 0
  let cur = has(today) ? today : addDays(today, -1)
  // 今天没学但昨天学了：连续天数仍然算（今天还有机会补上）
  while (has(cur)) {
    current++
    cur = addDays(cur, -1)
  }
  const days = [...daily.entries()].filter(([, v]) => v.cards > 0).map(([d]) => d).sort()
  let best = 0
  let run = 0
  let prev = ''
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1
    if (run > best) best = run
    prev = d
  }
  let totalCards = 0
  for (const v of daily.values()) totalCards += v.cards
  return {
    current, best: Math.max(best, current), activeDays: days.length, totalCards,
    todayCards: daily.get(today)?.cards ?? 0,
    todayAnswers: daily.get(today)?.answers ?? 0,
  }
}

export interface CalendarCell {
  date: string
  cards: number
  /** 今天之后的格子（不画内容） */
  future: boolean
  isToday: boolean
}

/**
 * 最近 weeks 周的日历格（按周一到周日排列，最后一格是今天所在周的周日）。
 * 返回长度 = weeks * 7，供 7 列网格直接铺。
 */
export function calendarCells(daily: Map<string, DayStat>, today = todayStr(), weeks = 8): CalendarCell[] {
  const [y, m, d] = today.split('-').map(Number)
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7   // 周一=0
  const thisMonday = addDays(today, -dow)
  const start = addDays(thisMonday, -7 * (weeks - 1))
  const cells: CalendarCell[] = []
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(start, i)
    cells.push({
      date,
      cards: daily.get(date)?.cards ?? 0,
      future: date > today,
      isToday: date === today,
    })
  }
  return cells
}

export interface Badge {
  id: string
  name: string
  desc: string
  /** 徽章圆环里显示的字（不用 emoji：部分手机 WebView 首次加载会显示空白） */
  mark: string
  got: boolean
}

const BADGE_DEFS: Array<{ id: string; name: string; desc: string; mark: string; test: (s: StreakInfo, daily: Map<string, DayStat>) => boolean }> = [
  { id: 'd3', name: '三天不辍', desc: '连续打卡 3 天', mark: '3', test: (s) => s.current >= 3 || s.best >= 3 },
  { id: 'd7', name: '一周坚持', desc: '连续打卡 7 天', mark: '7', test: (s) => s.current >= 7 || s.best >= 7 },
  { id: 'd14', name: '半月有恒', desc: '连续打卡 14 天', mark: '14', test: (s) => s.current >= 14 || s.best >= 14 },
  { id: 'd30', name: '满月达人', desc: '连续打卡 30 天', mark: '30', test: (s) => s.current >= 30 || s.best >= 30 },
  { id: 'c100', name: '百卡入门', desc: '累计学过 100 张卡', mark: '100', test: (s) => s.totalCards >= 100 },
  { id: 'c500', name: '五百卡', desc: '累计学过 500 张卡', mark: '500', test: (s) => s.totalCards >= 500 },
  { id: 'c2000', name: '两千卡', desc: '累计学过 2000 张卡', mark: '2k', test: (s) => s.totalCards >= 2000 },
  { id: 'day50', name: '一口气 50', desc: '单日学过 50 张卡', mark: '50', test: (_s, daily) => [...daily.values()].some((v) => v.cards >= 50) },
]

export function badgesOf(streak: StreakInfo, daily: Map<string, DayStat>): Badge[] {
  return BADGE_DEFS.map(({ test, ...b }) => ({ ...b, got: test(streak, daily) }))
}

/** 今日目标进度（0-100） */
export function goalPercent(cards: number, goal: number): number {
  if (goal <= 0) return 0
  return Math.min(100, Math.round((cards / goal) * 100))
}
