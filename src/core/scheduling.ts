// 复习调度：新学走分钟级学习步骤，复习走基于选项组的间隔曲线
import type { Card, DeckOption, Rating, ReviewLog, Sched } from './model'
import { addDays, defaultDeckOption, todayStr } from './model'

const RATING_INDEX: Record<Rating, number> = { pass: 0, uncertain: 1, sure: 2, mastered: 3 }

/** 新学是否在练习步骤中（未毕业） */
export function isLearning(card: Card): boolean {
  const s = card.sched
  return s.reps === 0 || (typeof s.learningStep === 'number' && s.learningStep >= 0 && s.interval === 0)
}

/**
 * 评分调度。opt 决定新学步骤/复习间隔；不传则用默认参数（兼容旧调用）。
 * 新学（reps=0 或处于学习步骤）：pass 进入下一步，最后一步毕业到 graduateInterval 天；
 *   uncertain 回退一步，其余按评级重排当前步骤。
 * 复习（已毕业）：按选项组四档间隔，并随 ease 微调。
 */
export function applyRating(card: Card, rating: Rating, opt?: DeckOption, today = todayStr()): { card: Card; log: ReviewLog } {
  const o = opt ?? defaultDeckOption()
  const s = card.sched
  let ease = s.ease
  let interval: number
  let lapses = s.lapses
  let learningStep = s.learningStep

  if (isLearning(card)) {
    // 新学阶段：按分钟步骤，due 记到当天（分钟级由同日多次学习体现）
    const steps = o.learningSteps
    const cur = typeof learningStep === 'number' ? learningStep : 0
    if (rating === 'pass') {
      const next = cur + 1
      if (next >= steps.length) {
        interval = o.graduateInterval
        learningStep = undefined
        ease = Math.min(3.0, round2(ease + 0.1))
      } else {
        interval = 0
        learningStep = next
      }
    } else if (rating === 'uncertain') {
      learningStep = Math.max(0, cur - 1)
      interval = 0
      lapses += 1
    } else {
      // sure / mastered 直接毕业
      interval = o.graduateInterval
      learningStep = undefined
    }
  } else {
    // 复习阶段：选项组四档间隔
    const base = o.reviewIntervals[RATING_INDEX[rating]]
    const factor = rating === 'pass' ? ease / 2.5 : 1
    interval = Math.max(1, Math.round(base * factor))
    if (rating === 'pass') ease = Math.min(3.0, round2(ease + 0.1))
    else if (rating === 'uncertain') { ease = Math.max(1.3, round2(ease - 0.2)); lapses += 1 }
    else if (rating === 'mastered') ease = Math.min(3.0, round2(ease + 0.15))
    learningStep = undefined
  }

  const nextSched: Sched = {
    ease, interval,
    due: interval === 0 ? today : addDays(today, interval),
    reps: s.reps + 1,
    lapses,
    lastReviewed: today,
    learningStep,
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

export function ratingHint(rating: Rating, card: Card, opt?: DeckOption, today = todayStr()): string {
  const probe = applyRating({ ...card, sched: { ...card.sched } }, rating, opt, today)
  const o = opt ?? defaultDeckOption()
  if (probe.card.sched.interval === 0) {
    const step = probe.card.sched.learningStep ?? 0
    return `${o.learningSteps[Math.min(step, o.learningSteps.length - 1)] ?? 1} 分钟`
  }
  return `${probe.log.interval} 天后`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
