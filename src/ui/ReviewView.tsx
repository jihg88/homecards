import { useState } from 'react'
import type { Card, Rating } from '../core/model'
import { RATING_LABELS } from '../core/model'
import { ratingHint } from '../core/scheduling'
import { resolveHtml } from '../storage/vault'

interface Props {
  queue: Card[]
  assetUrls: Record<string, string>
  onRate: (card: Card, rating: Rating) => void
  onExit: () => void
  onEdit: (card: Card) => void
}

const RATINGS: Rating[] = ['pass', 'uncertain', 'sure', 'mastered']

export default function ReviewView({ queue, assetUrls, onRate, onExit, onEdit }: Props) {
  const [index, setIndex] = useState(0)
  const [showBack, setShowBack] = useState(false)
  const card = queue[index]
  const html = (key: string) => ({ __html: resolveHtml((card?.[key as keyof Card] as string) || '', assetUrls) })

  if (queue.length === 0) {
    return (
      <div className="review">
        <div className="content-head"><span className="crumb">回顾模式</span><div className="spacer" /><button className="btn" onClick={onExit}>返回</button></div>
        <div className="empty">当前范围内没有到期任务。<br />先在阅读模式收藏一些卡片吧。</div>
      </div>
    )
  }

  if (!card) {
    return (
      <div className="review">
        <div className="empty">
          <h2>本轮回顾完成 🎉</h2>
          <p>共复习 {queue.length} 张卡片。</p>
          <button className="btn primary" onClick={onExit}>返回浏览</button>
        </div>
      </div>
    )
  }

  const rate = (rating: Rating) => {
    onRate(card, rating)
    setIndex((i) => i + 1)
    setShowBack(false)
  }

  return (
    <div className="review">
      <div className="review-head">
        <span className="crumb">回顾模式</span>
        <span className="substat">{Math.min(index + 1, queue.length)} / {queue.length}</span>
        <div className="spacer" />
        <button className="btn sm" onClick={() => onEdit(card)}>编辑</button>
        <button className="btn" onClick={onExit}>结束</button>
      </div>
      <div className="progress"><div style={{ width: `${(index / queue.length) * 100}%` }} /></div>
      <div className="review-card">
        <div className="face" dangerouslySetInnerHTML={html('front')} />
        {showBack && (
          <>
            <div className="face-divider" style={{ width: '100%' }} />
            <div className="face" dangerouslySetInnerHTML={html('back')} />
            {card.remark && <div className="remark" style={{ marginTop: 16, textAlign: 'left' }} dangerouslySetInnerHTML={html('remark')} />}
          </>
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
              <small>{ratingHint(r, card)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
