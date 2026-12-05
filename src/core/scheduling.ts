// 复习调度：参考 Anki —— 初学走分钟级步骤，复习走 SM-2 变体（简单度×间隔，含简单/困难系数）
import type { Card, DeckOption, Rating, ReviewLog, Sched } from './model'
import { addDays, defaultDeckOption, todayStr } from './model'

/** 按钮语义映射到 Anki 四档：遗忘 / 困难 / 良好 / 简单 */
const ANKI = { pass: 'again', uncertain: 'hard', sure: 'good', mastered: 'easy' } as const

/** 是否处于学习（含遗忘后重学）：reps=0 或 interval=0 且有学习步骤 */
export function isLearning(card: Card): boolean {
  const s = card.sched
  if (s.reps === 0) return true
  return typeof s.learningStep === 'number' && s.interval === 0
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

export function applyRating(
  card: Card, rating: Rating, opt?: DeckOption, today = todayStr(),
): { card: Card; log: ReviewLog } {
  const o = opt ?? defaultDeckOption()
  const s = card.sched
  const action = ANKI[rating]
  let ease = s.ease
  let interval = s.interval
  let lapses = s.lapses
  let learningStep = s.learningStep

  if (isLearning(card)) {
    const steps = o.learningSteps.length ? o.learningSteps : [1]
    const cur = typeof learningStep === 'number' ? learningStep : 0
    if (action === 'again') {
      learningStep = 0; interval = 0; lapses += 1
    } else if (action === 'hard') {
      learningStep = cur; interval = 0
    } else if (action === 'good') {
      const next = cur + 1
      if (next >= steps.length) {
        interval = o.graduatingInterval; learningStep = undefined
      } else { interval = 0; learningStep = next }
    } else { // easy
      interval = o.easyInterval; learningStep = undefined
    }
  } else {
    // 复习阶段
    if (action === 'again') {
      lapses += 1; ease = Math.max(1.3, round2(ease - 0.2))
      interval = 0; learningStep = 0
    } else if (action === 'hard') {
      ease = Math.max(1.3, round2(ease - 0.15))
      interval = clamp(Math.round(Math.max(o.minimumInterval, interval) * o.hardFactor), o.minimumInterval, o.maximumInterval)
    } else if (action === 'good') {
      interval = clamp(Math.round(Math.max(o.minimumInterval, interval) * ease), o.minimumInterval, o.maximumInterval)
    } else { // easy
      ease = Math.min(3.5, round2(ease + 0.15))
      interval = clamp(Math.round(Math.max(o.minimumInterval, interval) * ease * o.easyBonus), o.minimumInterval, o.maximumInterval)
    }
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

/** 按钮下方的时间提示（Anki 风格） */
export function ratingHint(rating: Rating, card: Card, opt?: DeckOption, today = todayStr()): string {
  const probe = applyRating({ ...card, sched: { ...card.sched } }, rating, opt, today)
  const o = opt ?? defaultDeckOption()
  const p = probe.card.sched
  if (p.interval === 0) {
    const steps = o.learningSteps.length ? o.learningSteps : [1]
    const idx = clamp(p.learningStep ?? 0, 0, steps.length - 1)
    return `${steps[idx]} 分钟`
  }
  return `${p.interval} 天后`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
