import { useState } from 'react'
import type { Card, NoteType } from '../core/model'
import { resolveHtml } from '../storage/vault'

interface Props {
  card: Card
  noteType?: NoteType
  assetUrls: Record<string, string>
  onToggleFavorite: (card: Card) => void
  onToggleReview: (card: Card) => void
  onEdit: (card: Card) => void
  onClose: () => void
}

export default function CardDetail({ card, noteType, assetUrls, onToggleFavorite, onToggleReview, onEdit, onClose }: Props) {
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const fields = noteType?.fields ?? ['front', 'back', 'remark']
  const html = (key: string) => ({ __html: resolveHtml(card[key as keyof Card] as string || '', assetUrls) })

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <div className="modal-head">
          <span>卡片详情</span>
          <div className="spacer" />
          <button className={`icon-btn ${card.favorite ? 'star' : ''}`} title="收藏" onClick={() => onToggleFavorite(card)}>
            {card.favorite ? '★ 已收藏' : '☆ 收藏'}
          </button>
          <button className={`icon-btn ${card.inReview ? '' : ''}`} title="背诵牌组" onClick={() => onToggleReview(card)}>
            {card.inReview ? '📚 在背诵' : '📕 加入背诵'}
          </button>
          <button className="icon-btn" title="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" onClick={(e) => {
          const t = e.target as HTMLElement
          if (t.tagName === 'IMG' && t.getAttribute('src')?.startsWith('data:')) setLightbox(t.getAttribute('src'))
        }}>
          <div className="face-label">正面</div>
          <div className="face" dangerouslySetInnerHTML={html('front')} />
          {showBack && fields.includes('back') && (
            <>
              <div className="face-divider" />
              <div className="face-label">背面</div>
              <div className="face" dangerouslySetInnerHTML={html('back')} />
            </>
          )}
          {showBack && fields.includes('remark') && card.remark && (
            <>
              <div className="face-divider" />
              <div className="face-label">备注</div>
              <div className="remark" dangerouslySetInnerHTML={html('remark')} />
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="hint">到期 {card.sched.due} · 间隔 {card.sched.interval} 天 · 复习 {card.sched.reps} 次</span>
          <div className="spacer" />
          <button className="btn" onClick={() => setShowBack(!showBack)}>{showBack ? '收起背面' : '显示背面'}</button>
          <button className="btn primary" onClick={() => onEdit(card)}>编辑</button>
        </div>
      </div>
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="大图预览" />
          <div className="hint" style={{ color: '#fff' }}>点击任意处关闭</div>
        </div>
      )}
    </div>
  )
}
