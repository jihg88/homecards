import type { Card } from './model'
import { resolveHtml } from '../storage/vault'

const CLOZE_RE = /\{\{([^{}]+)\}\}/g

function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return Math.abs(h)
}

/** 文字挖空 {{词}} 与全文背诵（分句随机遮挡）变形 */
function applyTextCloze(html: string, card: Card, revealed: boolean): string {
  const isRecite = card.type === 'recite'
  const hasMark = /\{\{/.test(html)
  if (!isRecite && !hasMark) return html

  // 显式 {{}} 标记：未揭示=下划线留白；揭示=答案文字带下划线（填空题样式）
  if (hasMark) {
    return html.replace(CLOZE_RE, (_m, w: string) =>
      revealed
        ? `<span class="cloze-answer">${w}</span>`
        : `<span class="cloze-blank" style="min-width:${Math.max(2, [...w].length)}em"></span>`,
    )
  }

  // 全文背诵：按句末标点分句，基于卡片 id 稳定随机遮挡约 45%，至少 1 句
  const parts = html.split(/(?<=[。！？!?；;])/)
  const hideFlags = parts.map((p, i) => Boolean(p.replace(/<[^>]+>/g, '').trim()) && (hashSeed(`${card.id}:${i}`) % 100) < 45)
  if (hideFlags.every((h) => !h)) {
    const first = parts.findIndex((p) => p.replace(/<[^>]+>/g, '').trim())
    if (first >= 0) hideFlags[first] = true
  }
  return parts.map((part, i) => {
    if (!hideFlags[i]) return part
    return part.replace(/([^<>]+)/g, (seg) => {
      if (!seg.trim()) return seg
      const n = Math.max(2, Math.min(24, [...seg.trim()].length))
      return revealed
        ? `<span class="cloze-answer">${seg}</span>`
        : `<span class="cloze-blank" style="min-width:${n}em"></span>`
    })
  }).join('')
}

/** 涂鸦挖空：正面给图片叠遮罩层，背面恢复原图 */
function applyDoodle(html: string, card: Card, side: 'front' | 'back', revealed: boolean, assetUrls: Record<string, string>): string {
  if (!card.doodleMasks || side !== 'front' || revealed) return html
  let out = html
  for (const [imgPath, maskPath] of Object.entries(card.doodleMasks)) {
    const maskUrl = assetUrls[maskPath]
    if (!maskUrl) continue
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

/** 统一渲染卡片某一面：复习变形 + 涂鸦遮挡 + 资源路径解析 */
export function renderFace(
  html: string, card: Card, side: 'front' | 'back', revealed: boolean,
  assetUrls: Record<string, string>,
): string {
  let out = html
  const t = card.transform
  // 正反面交换（仅复习正面）
  if (t?.swap && !revealed) return resolveHtml(card.back || '', assetUrls)
  if (!revealed && t) {
    if (t.imageQuiz) out = out.replace(/<(p|div)[^>]*>(?![\s\S]*?<img)[\s\S]*?<\/\1>/g, '')
    if (t.maskText) {
      const escaped = t.maskText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out = out.replace(new RegExp(escaped, 'g'), '<span class="cloze-mask">________</span>')
    }
  }
  // {{}} 挖空 / 全文背诵：正面按揭示状态渲染（未揭示留白、揭示显答案）
  if (side === 'front') out = applyTextCloze(out, card, revealed)
  if (revealed && side === 'back' && /\{\{/.test(out)) out = out.replace(CLOZE_RE, (_m, w: string) => `<span class="cloze-answer">${w}</span>`)
  out = applyDoodle(out, card, side, revealed, assetUrls)
  return resolveHtml(out, assetUrls)
}
