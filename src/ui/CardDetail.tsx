import { useState } from 'react'
import type { Card, NoteType, ReviewLog } from '../core/model'
import { resolveAudio, resolveHtml } from '../storage/vault'
import { renderFace } from '../core/cardRender'
import Lightbox from './Lightbox'
import type { DeviceInfo } from '../storage/devices'

interface Props {
  card: Card
  noteType?: NoteType
  assetUrls: Record<string, string>
  logs?: ReviewLog[]
  onToggleFavorite: (card: Card) => void
  onToggleReview: (card: Card) => void
  onForget: (card: Card) => void
  onReschedule: (card: Card, days: number) => void
  memoryMode?: boolean
  /** 设备名录：把 updatedBy（稳定 id）翻成人看得懂的名字 */
  devices?: Record<string, DeviceInfo>
  onEdit: (card: Card) => void
  onClose: () => void
}

export default function CardDetail({ card, noteType, assetUrls, logs, devices, onToggleFavorite, onToggleReview, onForget, onReschedule, memoryMode, onEdit, onClose }: Props) {
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const fields = noteType?.fields ?? ['front', 'back', 'remark']
  const myLogs = (logs ?? []).filter((l) => l.card === card.id)
  const lastLog = myLogs[myLogs.length - 1]
  // 预览也套用复习变形与涂鸦遮挡（showBack 前正面遮挡，点显示背面后恢复）
  const html = (key: string) => ({
    __html: key === 'front' || key === 'back'
      ? renderFace(card[key] as string || '', card, key as 'front' | 'back', showBack, assetUrls)
      : resolveHtml(card[key as keyof Card] as string || '', assetUrls),
  })

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <div className="modal-head">
          <span>卡片详情</span>
          <div className="spacer" />
          {resolveAudio(card.transform?.audio, assetUrls) && (
            <button className="icon-btn" title="播放发音" onClick={() => {
              const src = resolveAudio(card.transform?.audio, assetUrls)
              if (src) new Audio(src).play().catch(() => {})
            }}>🔊 发音</button>
          )}
          <button className={`icon-btn ${card.favorite ? 'star' : ''}`} title="收藏" onClick={() => onToggleFavorite(card)}>
            {card.favorite ? '★ 已收藏' : '☆ 收藏'}
          </button>
          <button className="icon-btn" title="卡片记忆状态：正常记忆=进入记忆队列；无需记忆=从队列剔除" onClick={() => onToggleReview(card)}>
            {card.inReview ? '📚 正常记忆' : '🚫 无需记忆'}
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
        <div className="modal-foot" style={{ flexWrap: 'wrap' }}>
          {memoryMode && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', width: '100%' }}>
              <button className="btn sm" onClick={() => onForget(card)}>🔄 忘记卡片</button>
              {[1, 3, 7].map((d) => (
                <button key={d} className="btn sm" onClick={() => onReschedule(card, d)}>{d} 天后复习</button>
              ))}
            </div>
          )}
          <span className="hint">
            {card.sched.reps === 0
              ? '未学习 · 尚未进入记忆计划'
              : `复习 ${card.sched.reps} 次 · 遗忘 ${card.sched.lapses} 次 · 间隔 ${card.sched.interval} 天${lastLog ? ` · 上次 ${lastLog.at.slice(0, 10)}` : ''}${card.inReview ? '' : ' · 无需记忆（记录保留）'}`}
          </span>
          <span className="hint" style={{ display: 'block', width: '100%', opacity: 0.75 }}>
            最后修改：{devices?.[card.updatedBy]?.label ?? card.updatedBy} · {new Date(card.updated).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
            {card.partition ? '' : ' · 未分区'}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={() => setShowBack(!showBack)}>{showBack ? '收起背面' : '显示背面'}</button>
          <button className="btn primary" onClick={() => onEdit(card)}>编辑</button>
        </div>
      </div>
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  )
}
