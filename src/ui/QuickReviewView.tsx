import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AutoSwapSetting, Card, QuickMode, QuizSetting } from '../core/model'
import { shuffle } from '../core/shuffle'
import { resolveAudio, resolveHtml } from '../storage/vault'
import { renderFace, shouldQuickSwap } from '../core/cardRender'
import { isWordCard, makeQuestion, quickModeKind, quickModeSwap, type QuizOutcome } from '../core/quiz'
import { useWordAudio } from './useWordAudio'
import QuizPanel from './QuizPanel'

const SESSION_KEY = 'hc:quickSession'

export interface QuickSession {
  ids: string[]
  currentId: string | null
  skipped: string[]
  round: number
  passed: number
  mastered: number
  quickMode?: QuickMode
}

export function loadQuickSession(): QuickSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as QuickSession | null
    return s && Array.isArray(s.ids) && s.ids.length ? s : null
  } catch { return null }
}

export function clearQuickSession(): void {
  localStorage.removeItem(SESSION_KEY)
}

interface Props {
  cards: Card[]
  assetUrls: Record<string, string>
  onNeedAssets?: (cards: Card[]) => void
  onExit: () => void
  restore?: boolean
  autoSwap?: AutoSwapSetting
  /** 本次临时复习的单词/短语卡玩法（会话级，不写全局设置） */
  quickMode?: QuickMode
  /** 快测限时秒数（沿用全局快测设置） */
  quiz?: QuizSetting
}

function pickNext(pool: Card[], skipped: Set<string>): Card | null {
  if (pool.length === 0) return null
  const available = pool.filter((c) => !skipped.has(c.id))
  const source = available.length ? available : pool
  return source[Math.floor(Math.random() * source.length)]
}

/** 临时复习：从选定范围复制牌库，随机抽卡；过=本轮跳过，掌握=移出牌库，直到牌库为空 */
export default function QuickReviewView({ cards, assetUrls, onNeedAssets, onExit, restore, autoSwap, quickMode, quiz }: Props) {
  const saved = restore ? loadQuickSession() : null
  const [mode] = useState<QuickMode>(() => saved?.quickMode ?? quickMode ?? 'flashcard')
  const [pool, setPool] = useState<Card[]>(() => {
    if (saved) {
      const map = new Map(cards.map((c) => [c.id, c]))
      return saved.ids.map((id) => map.get(id)).filter(Boolean) as Card[]
    }
    return shuffle(cards)
  })
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set(saved?.skipped ?? []))
  const [current, setCurrent] = useState<Card | null>(() => {
    if (saved) {
      const map = new Map(cards.map((c) => [c.id, c]))
      return saved.currentId ? map.get(saved.currentId) ?? null : null
    }
    return pickNext(shuffle(cards), new Set())
  })
  const [showBack, setShowBack] = useState(false)
  const [round, setRound] = useState(saved?.round ?? 1)
  const [passed, setPassed] = useState(saved?.passed ?? 0)
  const [mastered, setMastered] = useState(saved?.mastered ?? 0)

  // 临时复习同样只读当前这张卡的资源（牌库可能有几千张）
  useEffect(() => { if (current) onNeedAssets?.([current]) }, [current, onNeedAssets])

  // 本次展示序号：同一张卡在牌库里再次出现时，快测换一道题、音频也重播
  const instance = `${round}:${passed}:${mastered}`
  // 单词/短语卡才可能走快测；其他牌型保持普通闪卡
  const quizKind = useMemo(
    () => (current && isWordCard(current) ? quickModeKind(mode, current, instance) : null),
    [mode, current, instance],
  )
  const question = useMemo(
    () => (current && quizKind ? makeQuestion(current, cards, quizKind) : null),
    [current, quizKind, cards],
  )
  // random 抽到闪卡档时按原 autoSwap 概率；显式选「闪卡」不交换、选「闪卡交换正反」强制交换
  const swapped = useMemo(() => {
    if (!current) return false
    if (mode === 'flashcard') return false
    if (quickModeSwap(mode)) return isWordCard(current) || Boolean(current.transform?.audio)
    if (mode === 'random' && !quizKind) return shouldQuickSwap(current, autoSwap)
    return false
  }, [mode, current, quizKind, autoSwap])

  // 保存/恢复进度：中途退出后可从预览页继续
  useEffect(() => {
    const data: QuickSession = {
      ids: pool.map((c) => c.id),
      currentId: current?.id ?? null,
      skipped: [...skipped],
      round, passed, mastered,
      quickMode: mode,
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(data))
  }, [pool, current, skipped, round, passed, mastered, mode])

  // 牌库清空即标记会话结束
  useEffect(() => {
    if (pool.length === 0) clearQuickSession()
  }, [pool.length])

  const html = (key: string) => ({
    __html: current && (key === 'front' || key === 'back')
      ? renderFace(current[key === 'front' && swapped ? 'back' : key === 'back' && swapped ? 'front' : key] as string || '', current, key as 'front' | 'back', showBack, assetUrls)
      : resolveHtml((current?.[key as keyof Card] as string) || '', assetUrls),
  })

  const hasAudio = Boolean(current && resolveAudio(current.transform?.audio, assetUrls))
  // 快测：看英/拼写展示的是字母面，自动播；看中选英题面是中文，不播（点喇叭可手动播）
  const audioRevealed = showBack || quizKind === 'cn2en'
  const playAudio = useWordAudio(current ?? undefined, assetUrls, swapped, audioRevealed, instance)

  const handlePass = () => {
    if (!current) return
    const nextSkipped = new Set(skipped).add(current.id)
    const exhausted = pool.every((c) => nextSkipped.has(c.id))
    const finalSkipped = exhausted ? new Set<string>() : nextSkipped
    setSkipped(finalSkipped)
    if (exhausted) setRound((r) => r + 1)
    setPassed((p) => p + 1)
    setCurrent(pickNext(pool, finalSkipped))
    setShowBack(false)
  }

  const handleMaster = () => {
    if (!current) return
    const nextPool = pool.filter((c) => c.id !== current.id)
    setPool(nextPool)
    setSkipped(new Set())
    setMastered((m) => m + 1)
    setCurrent(pickNext(nextPool, new Set()))
    setShowBack(false)
  }

  // 快测答对=掌握（移出临时牌库），答错=过（留在本轮牌库、后面再抽到）
  const onQuizAnswer = useCallback((outcome: QuizOutcome) => {
    if (outcome === 'correct') handleMaster()
    else handlePass()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, pool, skipped])

  if (pool.length === 0 || !current) {
    return (
      <div className="review">
        <div className="empty">
          <h2>临时牌库已清空 🎉</h2>
          <p>掌握 {mastered} 张 · 过 {passed} 次 · 共 {round} 轮</p>
          <button className="btn primary" onClick={onExit}>返回浏览</button>
        </div>
      </div>
    )
  }

  return (
    <div className="review">
      <div className="review-head">
        <span className="crumb">临时复习{question ? ' · ⚡ 快测' : mode === 'flashcard-swap' ? ' · 交换正反' : ''}</span>
        <span className="substat">牌库剩余 {pool.length} 张 · 第 {round} 轮 · 过 {passed} / 掌握 {mastered}</span>
        <div className="spacer" />
        {hasAudio && (
          <button className="btn sm" title="重播发音" onClick={playAudio}>🔊 发音</button>
        )}
        <button className="btn" onClick={onExit}>结束</button>
      </div>
      <div className="progress"><div style={{ width: `${((cards.length - pool.length) / cards.length) * 100}%` }} /></div>
      {question && (
        <div className="review-quiz-wrap">
          <QuizPanel
            key={`${current.id}:${instance}`}
            question={question}
            seconds={quiz?.newSeconds ?? 10}
            onAnswer={onQuizAnswer}
            onReplay={playAudio}
            hasAudio={hasAudio}
          />
        </div>
      )}
      <div className="review-card" style={question ? { display: 'none' } : undefined}>
        <div className="face" dangerouslySetInnerHTML={html('front')} />
        {hasAudio && (
          <button className="audio-btn" title="重播发音" onClick={(e) => { e.stopPropagation(); playAudio() }}>
            <span className="audio-icon">🔊</span> 播放发音
          </button>
        )}
        {showBack && (
          <>
            <div className="face-divider" style={{ width: '100%' }} />
            <div className="face" dangerouslySetInnerHTML={html('back')} />
            {current.remark && <div className="remark" style={{ marginTop: 16, textAlign: 'left' }} dangerouslySetInnerHTML={html('remark')} />}
          </>
        )}
      </div>
      {question ? null : !showBack ? (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <button className="btn primary" style={{ padding: '10px 32px' }} onClick={() => setShowBack(true)}>显示背面</button>
        </div>
      ) : (
        <div className="review-actions" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          <button className="rate-btn uncertain" onClick={handlePass}>
            <strong>过</strong><small>本轮跳过，留在牌库</small>
          </button>
          <button className="rate-btn mastered" onClick={handleMaster}>
            <strong>掌握</strong><small>移出临时牌库</small>
          </button>
        </div>
      )}
      <p className="hint" style={{ textAlign: 'center', marginTop: 12 }}>
        {question ? '快测答对=掌握移出牌库，答错=过、稍后再抽到。' : '临时复习不写入记忆曲线日志，只影响本次牌库。'}
      </p>
    </div>
  )
}
