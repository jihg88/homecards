import { useEffect, useMemo, useRef, useState } from 'react'
import type { AutoSwapSetting, Card, DeckOption, FunSetting, Rating } from '../core/model'
import { RATING_LABELS } from '../core/model'
import { ratingHint } from '../core/scheduling'
import { resolveAudio, resolveHtml } from '../storage/vault'
import { renderFace, shouldAutoSwap } from '../core/cardRender'
import { makeQuestion, pickKind, pickNewKind, useQuiz, type QuizOutcome } from '../core/quiz'
import type { QuizSetting } from '../core/model'
import { useWordAudio } from './useWordAudio'
import { useHotkeys } from './useHotkeys'
import QuizPanel from './QuizPanel'
import Lightbox from './Lightbox'
import { GoalRing } from './ProgressPanel'

interface Props {
  queue: Card[]
  assetUrls: Record<string, string>
  /** 返回评分后的新卡片（用于判断是否仍处于学习阶段、需要在本次会话里再次出现） */
  onRate: (card: Card, rating: Rating, viaQuiz?: boolean) => Promise<Card | void> | Card | void
  /** 只给当前这张卡加载图片/音频（7000 张卡不能全量读） */
  onNeedAssets?: (cards: Card[]) => void
  onExit: () => void
  onEdit: (card: Card) => void
  onOpenDetail?: (card: Card) => void
  memoryMode?: boolean
  optionForCard?: (card: Card) => DeckOption | undefined
  autoSwap?: AutoSwapSetting
  /** 快测配置 + 干扰项候选池（同分区单词卡） */
  quiz?: QuizSetting
  quizPool?: Card[]
  /** 打卡与趣味化（关掉后完成页回到简洁模式） */
  fun?: FunSetting
  /** 开始本轮之前，今天已经学过的不同卡片数（不含本轮） */
  todayCards?: number
  /** 当前连续打卡天数（不含本轮） */
  streak?: number
  /** 今天已经学过的卡片 id（不含本轮）：完成页的今日目标要和历史去重 */
  todayCardIds?: string[]
  /** 今日任务已清空时的「不受上限加练」入口 */
  onPractice?: () => void
  /** 空白页的说明文案（记忆模式区分「今日已完成」和「没有可学的卡」） */
  emptyNote?: string
}

const RATINGS: Rating[] = ['pass', 'uncertain', 'sure', 'mastered']

/** 完成页纸屑颜色：暖色为主，跟着主题走也不刺眼 */
const CONFETTI = ['#f59e0b', '#ef4444', '#10b981', '#3b82f6', '#f97316', '#a855f7']

export default function ReviewView({
  queue: initialQueue, assetUrls, onNeedAssets, onRate, onExit, onEdit, onOpenDetail, memoryMode,
  optionForCard, autoSwap, quiz, quizPool, fun, todayCards = 0, streak = 0, todayCardIds = [],
  onPractice, emptyNote,
}: Props) {
  /**
   * 会话队列是动态的：答完仍在学习阶段（interval === 0）的卡会被追加到队尾，
   * 在本轮里反复出现，直到「毕业」（间隔 ≥1 天，或按「简单」一步毕业）为止。
   * 这样一次「学习」就能把当天的额度走完，不必反复点"开始学习"再抽一轮。
   */
  const [queue, setQueue] = useState<Card[]>(initialQueue)
  const [index, setIndex] = useState(0)
  const [answered, setAnswered] = useState(0)
  const [graduated, setGraduated] = useState(0)
  const [looped, setLooped] = useState(0)
  /** 新学快测固定 4 轮：题型按卡片当前学习步骤取（答错回退后自动回到英→中） */
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** 连击与本轮涉及的不同卡片（用于完成页的今日目标，不额外写存储） */
  const [combo, setCombo] = useState(0)
  const [maxCombo, setMaxCombo] = useState(0)
  const seenIds = useRef<Set<string>>(new Set())
  const card = queue[index]
  const remaining = Math.max(0, queue.length - index)

  // 这张卡此刻是否走快测：新学/学习中（含复习答错降级）是快测，毕业后的到期复习是闪卡
  const inReview = Boolean(card && card.sched.reps > 0 && card.sched.interval > 0)
  const isQuiz = Boolean(card && useQuiz(card, quiz, inReview))

  /**
   * 出题要打乱整个词库来凑干扰项，700 张词的库在手机上每次重渲染做一遍就是几十毫秒。
   * 用 useMemo 钉住：只有换卡 / 换题型 / 卡片本身变了才重算。
   */
  const cardId = card?.id
  const cardReps = card?.sched.reps
  const cardStep = card?.sched.learningStep
  const cardUpdated = card?.updated
  const question = useMemo(() => {
    if (!card || !isQuiz) return null
    let kind = inReview ? pickKind(card, quiz) : pickNewKind(card, quiz)
    // 听写只给声音：这张卡压根没有音频就退回复习「看中文选英文」，不然孩子无从下手
    if (kind === 'spell' && !card.transform?.audio) kind = 'cn2en'
    return makeQuestion(card, quizPool ?? [], kind)
    // card 对象每评一次就换新引用，用具体字段代替它做依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, cardReps, cardStep, cardUpdated, index, isQuiz, inReview, quiz, quizPool])

  const quizSeconds = inReview ? (quiz?.reviewSeconds ?? 5) : (quiz?.newSeconds ?? 10)

  /**
   * 预读资源：除了当前这张，再把后面两张的图和音频提前读进内存。
   * 换卡那一帧就不用等磁盘 I/O（图片解码+base64 读盘在手机上是切卡卡顿的主因）。
   * ensureAssets 内部按路径去重，重复调用不会重复读。
   */
  useEffect(() => {
    if (!card) return
    const ahead = [card, queue[index + 1], queue[index + 2]].filter(Boolean) as Card[]
    onNeedAssets?.(ahead)
  }, [card, index, queue, onNeedAssets])

  // 自动正反交换：复习若干次后按概率交换（音频绑定正面字母面，交换后不自动播）
  const swapped = useMemo(() => (card ? shouldAutoSwap(card, autoSwap) : false), [card, autoSwap])

  // 单词卡发音：正常显示英文面时自动播；交换后只在翻出英文（显示背面）时自动播
  // index 参与去重：同一张卡本轮再次出现时也要重新自动播放
  // 快测「中→英」题面是中文：此时不当成"英文面已露出"，不自动播；
  // QuizPanel 在判定后会补播一次。听写题恰恰要"只给声音"，所以照常自动播。
  // 其他情况（含英→中）照旧。
  const audioRevealed = question?.kind === 'cn2en' ? true : showBack
  const audioSrc = resolveAudio(card?.transform?.audio, assetUrls)
  const hasAudio = Boolean(audioSrc)
  const playAudio = useWordAudio(card, assetUrls, swapped, audioRevealed, index)

  /**
   * 卡片两面只在「换卡 / 翻面 / 交换」时重算。
   * 以前每次重渲染都过两遍 resolveHtml + 挖空正则，图片多时手机上一卡一卡的。
   */
  const faces = useMemo(() => {
    if (!card) return { front: '', back: '' }
    const srcSide: 'front' | 'back' = swapped ? 'back' : 'front'
    const otherSide: 'front' | 'back' = swapped ? 'front' : 'back'
    return {
      front: renderFace((card[srcSide] as string) || '', card, 'front', showBack, assetUrls),
      back: renderFace((card[otherSide] as string) || '', card, 'back', showBack, assetUrls),
    }
  }, [card, swapped, showBack, assetUrls])

  /**
   * 桌面端快捷键（0.5.4）：空格翻面、1~4 评分、A 发音、E 编辑、Esc 结束。
   * 快测进行中只保留 Esc / E：选择题的 A~D 由 QuizPanel 自己接管，避免和「A 播放发音」打架。
   * 这一行必须放在两个提前 return 之前 —— 否则完成页那一帧 hook 数量变化会整棵树卸载（学完白屏）。
   */
  useHotkeys([
    { key: 'escape', inInput: true, run: onExit },
    ...(card ? [{ key: 'e', run: () => onEdit(card) }] : []),
    ...(card && !question ? [
      { key: ' ', inInput: true, run: () => { if (!showBack) setShowBack(true) } },
      { key: 'a', run: () => { if (hasAudio) playAudio() } },
      ...(showBack
        ? RATINGS.map((r, i) => ({ key: String(i + 1), run: () => { void rate(r) } }))
        : []),
    ] : []),
  ], !lightbox)

  if (queue.length === 0) {
    return (
      <div className="review">
        <div className="content-head"><span className="crumb">常规复习</span><div className="spacer" /><button className="btn" onClick={onExit}>返回</button></div>
        <div className="empty review-empty">
          <b>{emptyNote ?? '当前范围内没有需要学习的卡片。'}</b>
          <span className="hint">按学习方案算，今天这个范围内的新卡与到期复习都已经处理完了。明天到期会自动出现在这里。</span>
          <div className="review-empty-actions">
            {onPractice && <button className="btn primary" onClick={onPractice}>加练一轮（不受每日上限）</button>}
            <button className="btn" onClick={onExit}>返回</button>
          </div>
        </div>
      </div>
    )
  }

  if (!card) {
    // 完成页：本轮学过的不同卡片数从 seenIds 取（目标按"张"算，不含重复出现）
    const roundCards = seenIds.current.size
    // 同一批卡今天学第二遍时不能把今日目标翻倍：按卡片 id 合并去重
    const todayTotal = new Set([...todayCardIds, ...seenIds.current]).size
    const streakNow = streak + (todayCards > 0 ? 0 : 1)
    const cheer = Boolean(fun?.enabled)
    return (
      <div className="review review-finish">
        {cheer && fun?.celebrate && (
          <div className="confetti" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, i) => (
              <i
                key={i}
                style={{
                  left: `${(i * 29) % 100}%`,
                  animationDelay: `${(i % 9) * 0.12}s`,
                  background: CONFETTI[i % CONFETTI.length],
                }}
              />
            ))}
          </div>
        )}
        <div className="finish-card">
          <h2>{cheer ? '这一轮，稳稳拿下' : '本轮复习完成'}</h2>
          <p>
            共作答 {answered} 次，{graduated} 张卡片毕业
            {looped > 0 ? `（学习中的卡在本轮重复出现 ${looped} 次）` : ''}。
          </p>
          {cheer && (
            <div className="finish-stats">
              <GoalRing value={todayTotal} goal={fun?.dailyGoal ?? 0} size={112} />
              <div className="finish-kpis">
                <div><b>{streakNow}</b><span>连续打卡 · 天</span></div>
                {maxCombo >= 2 && <div><b>{maxCombo}</b><span>最长连对</span></div>}
                <div><b>{roundCards}</b><span>本轮学过 · 张</span></div>
              </div>
            </div>
          )}
          <div className="finish-actions">
            <button className="btn primary" onClick={onExit}>返回浏览</button>
            {onPractice && <button className="btn" onClick={onPractice}>再练一轮</button>}
          </div>
        </div>
      </div>
    )
  }

  // 挖空/全文背诵是"自我包含"的卡：只需正面，显示背面仅揭示答案
  const selfContained = card.type === 'cloze' || card.type === 'recite'

  /**
   * 评分必须等写入完成再翻页：以前是"点了就翻"，连点两下时两次写会重叠，
   * 后一次整份覆盖前一次 —— 表现就是某几张卡点了评分却没记上进度。
   * 写完拿到新卡后：还在学习阶段（interval === 0）就追加到队尾，本轮再出现一次。
   */
  const rate = async (rating: Rating, forceGraduate = false) => {
    if (saving) return
    setSaving(true)
    if (card) seenIds.current.add(card.id)
    // 连击只认「良好 / 简单」；快测答对走的也是 sure，答错走 pass
    if (rating === 'sure' || rating === 'mastered') {
      const hit = combo + 1
      setCombo(hit)
      setMaxCombo((m) => Math.max(m, hit))
    } else {
      setCombo(0)
    }
    try {
      // 快测：答对=良好（推进一步学习步骤），答错=遗忘（回到第一步并累加 lapses）。
      // 毕业次数由方案的 learningSteps 长度决定；默认单词三步后毕业。
      const next = await onRate(card, rating, Boolean(question))
      if (next) {
        if (next.sched.interval === 0 && !forceGraduate) {
          setQueue((q) => [...q, next])
          setLooped((n) => n + 1)
        } else {
          setGraduated((g) => g + 1)
        }
      }
    } finally {
      setSaving(false)
      setAnswered((n) => n + 1)
      setIndex((i) => i + 1)
      setShowBack(false)
    }
  }

  // 注意：这里必须用普通函数，不能用 useCallback。
  // 完成页在上面两个 return 处提前返回，若在 return 之后还有 hook，
  // React 会报 "Rendered fewer hooks than expected" 把整棵树卸载 —— 表现就是学完白屏。
  const onQuizAnswer = (outcome: QuizOutcome) => {
    void rate(outcome === 'correct' ? 'sure' : 'pass')
  }

  /**
   * 角落小按钮：
   * - 遗忘：这次不算推进，也不倒退，本卡在本轮末尾再来一次（= 增加一轮快测）。
   * - 掌握：直接毕业进复习，不再继续快测。
   */
  const onQuizForget = () => { void rate('uncertain') }
  const onQuizMaster = () => { void rate('mastered', true) }

  return (
    <div className="review review-live">
      <div className="review-head">
        <span className="crumb">{question ? '⚡ 快测' : memoryMode ? '记忆模式' : '常规复习'}</span>
        {fun?.enabled && combo >= 2 && <span className="combo-chip">⚡ 连对 {combo}</span>}
        <span className="substat">
          剩 {remaining} 张 · 已答 {answered} 次{looped > 0 ? ` · 再现 ${looped}` : ''}
        </span>
        <div className="spacer" />
        {hasAudio && (
          <button className="btn sm" title="重播发音" onClick={playAudio}>🔊 发音</button>
        )}
        {onOpenDetail && <button className="btn sm" onClick={() => onOpenDetail(card)}>卡片详情</button>}
        <button className="btn sm" onClick={() => onEdit(card)}>编辑</button>
        <button className="btn" onClick={onExit}>结束</button>
      </div>
      <div className="progress"><div style={{ width: `${(index / queue.length) * 100}%` }} /></div>
      <div className="review-body">
        {question ? (
          <div className="review-quiz-wrap">
            <QuizPanel
              key={`${card.id}:${index}`}
              question={question}
              seconds={quizSeconds}
              onAnswer={onQuizAnswer}
              onReplay={playAudio}
              hasAudio={hasAudio}
              replayOnAnswer
              onForget={onQuizForget}
              onMaster={onQuizMaster}
            />
          </div>
        ) : null}
        <div
          className="review-card"
          key={`${card.id}:${index}`}
          style={question ? { display: 'none' } : undefined}
          onClick={(e) => {
            const target = e.target as HTMLElement
            if (target.tagName === 'IMG' && target.getAttribute('src')?.startsWith('data:') && !target.classList.contains('doodle-mask')) {
              setLightbox(target.getAttribute('src'))
            }
          }}
        >
          <div className="face" dangerouslySetInnerHTML={{ __html: faces.front }} />
          {hasAudio && (
            <button className="audio-btn" title="重播发音" onClick={(e) => { e.stopPropagation(); playAudio() }}>
              <span className="audio-icon">🔊</span> 播放发音
            </button>
          )}
          {/* 挖空/全文背诵只有正面：显示背面 = 原地揭示答案，不再另起一块 */}
          {showBack && !selfContained && (
            <>
              <div className="face-divider" style={{ width: '100%' }} />
              <div className="face" dangerouslySetInnerHTML={{ __html: faces.back }} />
              {card.remark && <div className="remark" style={{ marginTop: 12, textAlign: 'left' }} dangerouslySetInnerHTML={{ __html: resolveHtml(card.remark, assetUrls) }} />}
            </>
          )}
          {showBack && selfContained && card.remark && (
            <div className="remark" style={{ marginTop: 12, textAlign: 'left' }} dangerouslySetInnerHTML={{ __html: resolveHtml(card.remark, assetUrls) }} />
          )}
        </div>
        {/* 操作区固定在底部：卡片内容再长也只让卡片自己内部滚动，按钮永远够得着 */}
        <div className="review-controls">
          {question ? null : !showBack ? (
            <button className="btn primary review-show-back" onClick={() => setShowBack(true)} title="快捷键：空格">显示背面</button>
          ) : (
            <div className="review-actions">
              {RATINGS.map((r, i) => (
                <button key={r} className={`rate-btn ${r}`} onClick={() => void rate(r)} disabled={saving} title={`快捷键：${i + 1}`}>
                  <strong>{RATING_LABELS[r]}</strong>
                  <small>{ratingHint(r, card, optionForCard?.(card))}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
      {memoryMode && showBack && (
        <p className="hint review-tip">
          学习中的卡会在本轮末尾再次出现，反复答到间隔 ≥1 天（或按「简单」）为止；
          间隔 ≥1 天的卡本轮不再出现。
        </p>
      )}
    </div>
  )
}
