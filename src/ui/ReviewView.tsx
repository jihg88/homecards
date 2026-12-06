import { useEffect, useMemo, useState } from 'react'
import type { AutoSwapSetting, Card, DeckOption, Rating } from '../core/model'
import { RATING_LABELS } from '../core/model'
import { ratingHint } from '../core/scheduling'
import { resolveAudio, resolveHtml } from '../storage/vault'
import { renderFace, shouldAutoSwap } from '../core/cardRender'
import { useWordAudio } from './useWordAudio'
import Lightbox from './Lightbox'

interface Props {
  queue: Card[]
  assetUrls: Record<string, string>
  onRate: (card: Card, rating: Rating) => Promise<void> | void
  /** 只给当前这张卡加载图片/音频（7000 张卡不能全量读） */
  onNeedAssets?: (cards: Card[]) => void
  onExit: () => void
  onEdit: (card: Card) => void
  onOpenDetail?: (card: Card) => void
  memoryMode?: boolean
  optionForCard?: (card: Card) => DeckOption | undefined
  autoSwap?: AutoSwapSetting
}

const RATINGS: Rating[] = ['pass', 'uncertain', 'sure', 'mastered']

export default function ReviewView({ queue, assetUrls, onNeedAssets, onRate, onExit, onEdit, onOpenDetail, memoryMode, optionForCard, autoSwap }: Props) {
  const [index, setIndex] = useState(0)
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const card = queue[index]

  // 只预读当前这一张（下一张点评分时再读），避免复习一开始就把整个队列的音频/图片都读进内存
  useEffect(() => { if (card) onNeedAssets?.([card]) }, [card, onNeedAssets])

  // 自动正反交换：复习若干次后按概率交换（音频绑定正面字母面，交换后不自动播）
  const swapped = useMemo(() => (card ? shouldAutoSwap(card, autoSwap) : false), [card, autoSwap])

  // 单词卡发音：正常显示英文面时自动播；交换后只在翻出英文（显示背面）时自动播
  const playAudio = useWordAudio(card, assetUrls, swapped, showBack)

  if (queue.length === 0) {
    return (
      <div className="review">
        <div className="content-head"><span className="crumb">常规复习</span><div className="spacer" /><button className="btn" onClick={onExit}>返回</button></div>
        <div className="empty">当前范围内没有需要学习的卡片。<br />先订阅分区或加入新卡吧。</div>
      </div>
    )
  }

  if (!card) {
    return (
      <div className="review">
        <div className="empty">
          <h2>本轮复习完成 🎉</h2>
          <p>共复习 {queue.length} 张卡片。</p>
          <button className="btn primary" onClick={onExit}>返回浏览</button>
        </div>
      </div>
    )
  }

  // 挖空/全文背诵是"自我包含"的卡：只需正面，显示背面仅揭示答案
  const selfContained = card.type === 'cloze' || card.type === 'recite'

  const faceHtml = (side: 'front' | 'back') => {
    // 交换后：正面显示原背面、背面显示原正面（仅正反牌型，挖空/背诵/涂鸦不参与）
    const srcSide: 'front' | 'back' = swapped ? (side === 'front' ? 'back' : 'front') : side
    return { __html: renderFace((card[srcSide] as string) || '', card, side, showBack, assetUrls) }
  }

  /**
   * 评分必须等写入完成再翻页：以前是"点了就翻"，连点两下时两次写会重叠，
   * 后一次整份覆盖前一次 —— 表现就是某几张卡点了评分却没记上进度。
   */
  const rate = async (rating: Rating) => {
    if (saving) return
    setSaving(true)
    try {
      await onRate(card, rating)
    } finally {
      setSaving(false)
      setIndex((i) => i + 1)
      setShowBack(false)
    }
  }

  return (
    <div className="review">
      <div className="review-head">
        <span className="crumb">{memoryMode ? '记忆模式' : '常规复习'}</span>
        <span className="substat">{Math.min(index + 1, queue.length)} / {queue.length}</span>
        <div className="spacer" />
        {resolveAudio(card.transform?.audio, assetUrls) && (
          <button className="btn sm" title="重播发音" onClick={playAudio}>🔊 发音</button>
        )}
        {onOpenDetail && <button className="btn sm" onClick={() => onOpenDetail(card)}>卡片详情</button>}
        <button className="btn sm" onClick={() => onEdit(card)}>编辑</button>
        <button className="btn" onClick={onExit}>结束</button>
      </div>
      <div className="progress"><div style={{ width: `${(index / queue.length) * 100}%` }} /></div>
      <div
        className="review-card"
        onClick={(e) => {
          const target = e.target as HTMLElement
          if (target.tagName === 'IMG' && target.getAttribute('src')?.startsWith('data:') && !target.classList.contains('doodle-mask')) {
            setLightbox(target.getAttribute('src'))
          }
        }}
      >
        <div className="face" dangerouslySetInnerHTML={faceHtml('front')} />
        {resolveAudio(card.transform?.audio, assetUrls) && (
          <button className="audio-btn" title="重播发音" onClick={(e) => { e.stopPropagation(); playAudio() }}>
            <span className="audio-icon">🔊</span> 播放发音
          </button>
        )}
        {/* 挖空/全文背诵只有正面：显示背面 = 原地揭示答案，不再另起一块 */}
        {showBack && !selfContained && (
          <>
            <div className="face-divider" style={{ width: '100%' }} />
            <div className="face" dangerouslySetInnerHTML={faceHtml('back')} />
            {card.remark && <div className="remark" style={{ marginTop: 16, textAlign: 'left' }} dangerouslySetInnerHTML={{ __html: resolveHtml(card.remark, assetUrls) }} />}
          </>
        )}
        {showBack && selfContained && card.remark && (
          <div className="remark" style={{ marginTop: 16, textAlign: 'left' }} dangerouslySetInnerHTML={{ __html: resolveHtml(card.remark, assetUrls) }} />
        )}
      </div>
      {!showBack ? (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <button className="btn primary" style={{ padding: '10px 32px' }} onClick={() => setShowBack(true)}>显示背面</button>
        </div>
      ) : (
        <div className="review-actions">
          {RATINGS.map((r) => (
            <button key={r} className={`rate-btn ${r}`} onClick={() => void rate(r)} disabled={saving}>
              <strong>{RATING_LABELS[r]}</strong>
              <small>{ratingHint(r, card, optionForCard?.(card))}</small>
            </button>
          ))}
        </div>
      )}
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  )
}
