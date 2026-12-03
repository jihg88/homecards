import { useEffect, useState } from 'react'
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

/** 应用复习变形：正面按配置隐藏内容，显示背面时恢复完整 */
function applyTransform(html: string, card: Card, side: 'front' | 'back', revealed: boolean): string {
  const t = card.transform
  if (!t || revealed) return html
  if (side === 'front') {
    let out = html
    if (t.swap) return resolveHtml(card.back || '', {})
    if (t.imageQuiz) out = out.replace(/<(p|div)[^>]*>(?![\s\S]*?<img)[\s\S]*?<\/\1>/g, '')
    if (t.maskText) {
      const escaped = t.maskText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out = out.replace(new RegExp(escaped, 'g'), '<span class="cloze-mask">________</span>')
    }
    return out
  }
  if (t.swap) return resolveHtml(card.front || '', {})
  return html
}

/** 涂鸦挖空：正面给图片叠上遮罩层，背面恢复原图 */
function applyDoodle(html: string, card: Card, side: 'front' | 'back', revealed: boolean, assetUrls: Record<string, string>): string {
  if (!card.doodleMasks || side !== 'front' || revealed) return html
  let out = html
  for (const [imgPath, maskPath] of Object.entries(card.doodleMasks)) {
    const maskUrl = assetUrls[maskPath]
    if (!maskUrl) continue
    // 先解析原图为 dataUrl，再在其后插入绝对定位的遮罩层
    const resolved = resolveHtml(`src="${imgPath}"`, assetUrls)
    const dataUrl = resolved.match(/src="(data:[^"]+)"/)?.[1]
    if (!dataUrl) continue
    const escaped = imgPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out = out.replace(
      new RegExp(`(<img[^>]*src="(?:assets\\/)?${escaped}"[^>]*>)`, 'g'),
      `<span class="doodle-stack">$1<img class="doodle-mask" src="${maskUrl}" alt="遮挡"></span>`,
    )
  }
  return out
}

export default function ReviewView({ queue, assetUrls, onRate, onExit, onEdit }: Props) {
  const [index, setIndex] = useState(0)
  const [showBack, setShowBack] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const card = queue[index]

  useEffect(() => {
    const audio = card?.transform?.audio
    if (audio) {
      const a = new Audio(audio)
      a.play().catch(() => {})
    }
  }, [card?.id])

  if (queue.length === 0) {
    return (
      <div className="review">
        <div className="content-head"><span className="crumb">常规复习</span><div className="spacer" /><button className="btn" onClick={onExit}>返回</button></div>
        <div className="empty">当前范围内没有到期任务。<br />先把卡片加入背诵牌组吧。</div>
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

  const faceHtml = (side: 'front' | 'back') => {
    const transformed = applyTransform((card[side] as string) || '', card, side, showBack)
    const doodled = applyDoodle(transformed, card, side, showBack, assetUrls)
    return { __html: resolveHtml(doodled, assetUrls) }
  }

  const rate = (rating: Rating) => {
    onRate(card, rating)
    setIndex((i) => i + 1)
    setShowBack(false)
  }

  return (
    <div className="review">
      <div className="review-head">
        <span className="crumb">常规复习</span>
        <span className="substat">{Math.min(index + 1, queue.length)} / {queue.length}</span>
        <div className="spacer" />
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
        {showBack && (
          <>
            <div className="face-divider" style={{ width: '100%' }} />
            <div className="face" dangerouslySetInnerHTML={faceHtml('back')} />
            {card.remark && <div className="remark" style={{ marginTop: 16, textAlign: 'left' }} dangerouslySetInnerHTML={{ __html: resolveHtml(card.remark, assetUrls) }} />}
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
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="大图预览" />
          <div className="hint" style={{ color: '#fff' }}>点击任意处关闭</div>
        </div>
      )}
    </div>
  )
}
