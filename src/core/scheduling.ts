// 复习调度算法（交接指引 §6）：过 = SM-2 简化曲线，其余三按钮固定天数
import type { Card, Rating, ReviewLog, Sched } from './model'
import { addDays, todayStr } from './model'

export function applyRating(card: Card, rating: Rating, today = todayStr()): { card: Card; log: ReviewLog } {
  const s = card.sched
  let ease = s.ease
  let interval: number
  let lapses = s.lapses

  switch (rating) {
    case 'pass':
      ease = Math.min(3.0, round2(ease + 0.1))
      interval = s.reps === 0 ? 1 : Math.max(1, Math.round(s.interval * ease))
      break
    case 'uncertain':
      ease = Math.max(1.3, round2(ease - 0.2))
      interval = 2
      lapses += 1
      break
    case 'sure':
      interval = 7
      break
    case 'mastered':
      ease = Math.min(3.0, round2(ease + 0.15))
      interval = 30
      break
  }

  const nextSched: Sched = {
    ease,
    interval,
    due: addDays(today, interval),
    reps: s.reps + 1,
    lapses,
    lastReviewed: today,
  }

  const log: ReviewLog = {
    card: card.id,
    at: new Date().toISOString(),
    rating,
    interval,
    due: nextSched.due,
  }

  return { card: { ...card, sched: nextSched }, log }
}

export function ratingHint(rating: Rating, card: Card, today = todayStr()): string {
  const probe = applyRating({ ...card, sched: { ...card.sched } }, rating, today)
  return `${probe.log.interval} 天后`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
