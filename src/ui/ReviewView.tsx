import { useEffect, useRef, useState } from 'react'
import type { Card, DeckOption, Rating } from '../core/model'
import { RATING_LABELS } from '../core/model'
import { ratingHint } from '../core/scheduling'
import { resolveAudio, resolveHtml } from '../storage/vault'
import { renderFace } from '../core/cardRender'
import Lightbox from './Lightbox'

interface Props {
  queue: Card[]
  assetUrls: Record<string, string>
  onRate: (card: Card, rating: Rating) => void
  onExit: () => void
  onEdit: (card: Card) => void
  onOpenDetail?: (card: Card) => void
  memoryMode?: boolean
  optionForCard?: (card: Card) => DeckOption | undefined
}

const RATINGS: Rating[] = ['pass', 'uncertain', 'sure', 'mastered']

export default function ReviewView({ queue, assetUrls, onRate, onExit, onEdit, onOpenDetail, memoryMode, optionForCard }: Props) {
  const [index, setIndex] = useState(0)
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const card = queue[index]

  // 单词卡：进入卡片自动播放发音；切卡时停止上一段
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playAudio = () => {
    const src = resolveAudio(card?.transform?.audio, assetUrls)
    if (!src) return
    audioRef.current?.pause()
    const a = new Audio(src)
    audioRef.current = a
    a.play().catch(() => {})
  }
  useEffect(() => {
    playAudio()
    return () => { audioRef.current?.pause() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id])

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

  const faceHtml = (side: 'front' | 'back') => ({
    __html: renderFace((card[side] as string) || '', card, side, showBack, assetUrls),
  })

  const rate = (rating: Rating) => {
    onRate(card, rating)
    setIndex((i) => i + 1)
    setShowBack(false)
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
            <button key={r} className={`rate-btn ${r}`} onClick={() => rate(r)}>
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
