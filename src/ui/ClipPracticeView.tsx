import { useMemo, useState } from 'react'
import type { Card, ClipSetting, DeckOption, Sched } from '../core/model'
import { DEFAULT_CLIPS, defaultSched, todayStr } from '../core/model'
import { applyRating } from '../core/scheduling'
import {
  buildClipQueue, clipDecks, clipKindLabel, makeClipQuestion, pickClipKind,
  type ClipItem, type ClipProgress,
} from '../core/clips'
import QuizPanel from './QuizPanel'
import { useHotkeys } from './useHotkeys'

interface Props {
  /** 当前范围内的全部卡片（内部只挑「全文背诵」牌型） */
  cards: Card[]
  /** 已存盘的片段进度（进入时读一次，本轮的更新留在本地 state） */
  progress: ClipProgress
  setting?: ClipSetting
  optionForCard?: (card: Card) => DeckOption | undefined
  onSave: (entries: Array<{ id: string; sched: Sched }>) => Promise<void> | void
  onExit: () => void
}

/**
 * 古诗词片段练习（0.6.1）。
 *
 * 为什么单独一个界面、不进常规复习队列：
 * 片段是"这张卡的分身"，如果混进复习队列，同一个 lesson 会被算成 N 张卡，
 * 每日上限、到期数、打卡全部失真。这里独立跑，进度写在 users/<uid>/clips/ 下，
 * 原卡 sched 一动不动 —— 也就是规划里写的「片段题不污染原卡的复习状态」。
 */
export default function ClipPracticeView({ cards, progress, setting, optionForCard, onSave, onExit }: Props) {
  const cfg = setting ?? DEFAULT_CLIPS
  const today = todayStr()
  const [phase, setPhase] = useState<'start' | 'run'>('start')
  const [prog, setProg] = useState<ClipProgress>(progress)
  const [queue, setQueue] = useState<ClipItem[]>([])
  const [index, setIndex] = useState(0)
  const [answered, setAnswered] = useState(0)
  const [correct, setCorrect] = useState(0)
  const [looped, setLooped] = useState(0)
  const [saving, setSaving] = useState(false)
  const [hint, setHint] = useState('')

  // 进度一变，起始页与"其它诗的干扰项"都要跟着刷新
  const decks = useMemo(() => clipDecks(cards, prog, today), [cards, prog, today])
  const item = phase === 'run' ? queue[index] : undefined

  // hook 必须在所有 return 之前
  useHotkeys([{ key: 'escape', inInput: true, run: onExit }])

  const start = (onlyCardId?: string) => {
    const q = buildClipQueue(decks, prog, {
      today, limit: cfg.sessionLimit, perDeck: cfg.perDeck, direction: cfg.direction, onlyCardId,
    })
    if (!q.length) {
      setHint(onlyCardId ? '这一篇今天没有需要练的片段了（都已练到明天之后）。' : '范围内没有到期的片段，今天先歇着。')
      return
    }
    setHint('')
    setQueue(q)
    setIndex(0)
    setAnswered(0)
    setCorrect(0)
    setLooped(0)
    setPhase('run')
  }

  /** 片段评分：调度走同一套 applyRating，但只用它算出来的 sched，绝不写回卡片 */
  const answer = async (ok: boolean) => {
    if (!item || saving) return
    setSaving(true)
    const key = item.key
    const base: Card = { ...item.card, id: key, sched: prog[key] ?? defaultSched(today) }
    const { card: next } = applyRating(base, ok ? 'sure' : 'pass', optionForCard?.(item.card))
    const sched = next.sched
    if (ok) setCorrect((n) => n + 1)
    try {
      await onSave([{ id: key, sched }])
      setProg((p) => ({ ...p, [key]: sched }))
      // 还没毕业（间隔仍为 0）：换个问法排到本轮末尾，再来一次
      if (sched.interval === 0) {
        const deck = decks.find((d) => d.cardId === item.cardId)
        const kind = pickClipKind(item.index, item.total, sched.reps, cfg.direction)
        const question = deck && kind
          ? makeClipQuestion(deck.set, item.index, kind, decks.filter((d) => d.cardId !== item.cardId).map((d) => d.set))
          : null
        if (question) {
          setQueue((q) => [...q, { ...item, question, reps: sched.reps, isNew: false }])
          setLooped((n) => n + 1)
        }
      }
    } finally {
      setSaving(false)
      setAnswered((n) => n + 1)
      setIndex((i) => i + 1)
    }
  }

  if (phase === 'start') {
    const totalDue = decks.reduce((n, d) => n + d.due, 0)
    return (
      <div className="clips">
        <div className="content-head">
          <span className="crumb">📜 片段练习</span>
          <span className="substat">{decks.length} 篇 · 待练 {totalDue} 句</span>
          <div className="spacer" />
          <button className="btn" onClick={onExit}>返回</button>
        </div>
        <p className="hint" style={{ marginTop: 0 }}>
          把「全文背诵」卡按句切成片段，出「补下句 / 补上句」的选择题。每一句单独记进度，
          <b>不影响原卡的复习计划</b>——古诗照常在记忆模式里整篇复习，这里只是多一种练法。
        </p>
        {decks.length === 0 ? (
          <div className="empty">
            当前范围内没有可切片的「全文背诵」卡。<br />
            新建卡片时把牌型选成「全文背诵」，一行一句地输入（首行可写标题，如「静夜思 · 李白」）。
          </div>
        ) : (
          <>
            <div className="clip-decks">
              {decks.map((d) => (
                <div className="clip-deck" key={d.cardId}>
                  <div className="clip-deck-main">
                    <b>{d.label}</b>
                    <div className="clip-deck-meta">
                      <span>{d.total} 句</span>
                      <span>已熟练 {d.learned}/{d.total}</span>
                      <span className={d.due > 0 ? 'clip-due' : ''}>今日待练 {d.due}</span>
                    </div>
                  </div>
                  <div className="clip-dots" title="每句的掌握程度：灰=未练，橙=学习中，绿=已熟练">
                    {Array.from({ length: d.total }).map((_, i) => {
                      const s = prog[`${d.cardId}#${i}`]
                      const cls = !s || s.reps === 0 ? 'idle' : s.interval >= 1 ? 'done' : 'learning'
                      return <i key={i} className={`clip-dot ${cls}`} />
                    })}
                  </div>
                  <button className="btn sm" disabled={d.due === 0} onClick={() => start(d.cardId)}>练这首</button>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={totalDue === 0} onClick={() => start()}>开始（最多 {cfg.sessionLimit} 句）</button>
              <span className="hint">每首本轮最多 {cfg.perDeck} 句，答错的句子会换个问法再来一遍。</span>
            </div>
          </>
        )}
        {hint && <p className="hint" style={{ color: '#b45309' }}>{hint}</p>}
      </div>
    )
  }

  if (!item) {
    const touched = new Set(queue.slice(0, answered).map((q) => q.cardId))
    const fresh = clipDecks(cards, prog, today).filter((d) => touched.has(d.cardId))
    return (
      <div className="clips clips-finish">
        <div className="content-head">
          <span className="crumb">📜 片段练习</span>
          <div className="spacer" />
          <button className="btn" onClick={onExit}>返回</button>
        </div>
        <div className="finish-card">
          <h2>这一轮片段练完了</h2>
          <p>
            共作答 {answered} 题，答对 {correct} 题
            {looped > 0 ? `（没毕业的句子在本轮重复出现 ${looped} 次）` : ''}。
          </p>
          {fresh.length > 0 && (
            <div className="clip-decks" style={{ textAlign: 'left', marginTop: 4 }}>
              {fresh.map((d) => (
                <div className="clip-deck" key={d.cardId}>
                  <div className="clip-deck-main">
                    <b>{d.label}</b>
                    <div className="clip-deck-meta"><span>已熟练 {d.learned}/{d.total}</span><span>今日待练 {d.due}</span></div>
                  </div>
                  <div className="clip-dots">
                    {Array.from({ length: d.total }).map((_, i) => {
                      const s = prog[`${d.cardId}#${i}`]
                      const cls = !s || s.reps === 0 ? 'idle' : s.interval >= 1 ? 'done' : 'learning'
                      return <i key={i} className={`clip-dot ${cls}`} />
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => { setPhase('start'); setHint('') }}>回到起始页</button>
            <button className="btn primary" onClick={onExit}>返回浏览</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="clips">
      <div className="review-head">
        <span className="crumb">📜 {clipKindLabel(item.question.kind)}</span>
        <span className="substat">
          {item.deckLabel} · 第 {item.index + 1}/{item.total} 句 · 还剩 {Math.max(0, queue.length - index)} 题
          {looped > 0 ? ` · 再现 ${looped}` : ''}
        </span>
        <div className="spacer" />
        <button className="btn" onClick={onExit}>结束</button>
      </div>
      <div className="progress"><div style={{ width: `${(index / queue.length) * 100}%` }} /></div>
      <QuizPanel
        key={`${item.key}:${index}`}
        question={{
          kind: item.question.kind,
          prompt: item.question.prompt,
          choices: item.question.choices,
          answerIndex: item.question.answerIndex,
          answer: item.question.answer,
          example: item.question.context,
        }}
        seconds={cfg.seconds}
        onAnswer={(o) => { void answer(o === 'correct') }}
        onReplay={() => undefined}
        hasAudio={false}
        label={item.title ? `${clipKindLabel(item.question.kind)} · ${item.title}` : clipKindLabel(item.question.kind)}
      />
      {saving && <p className="hint" style={{ textAlign: 'center' }}>记录中…</p>}
    </div>
  )
}
