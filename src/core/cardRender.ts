import type { AutoSwapSetting, Card } from './model'
import { resolveHtml } from '../storage/vault'

const CLOZE_RE = /\{\{([^{}]+)\}\}/g

/** 只靠自身内容成题的牌型，不参与正反交换 */
const SELF_CONTAINED = new Set(['cloze', 'recite', 'doodle'])

function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return Math.abs(h)
}

/**
 * 决定本次复习是否把正反面交换。
 * 同一张卡在同一个复习次数下结果稳定（不会刷新就变），复习一次后可能翻面。
 * 单卡显式设置 transform.swap 优先（false 也算显式关闭）。
 */
export function shouldAutoSwap(card: Card, setting?: AutoSwapSetting): boolean {
  if (!setting?.enabled) return false
  if (card.transform && card.transform.swap !== undefined) return false
  if (SELF_CONTAINED.has(card.type)) return false
  const pool = setting.typeIds ?? []
  if (pool.length > 0 && !pool.includes(card.type)) return false
  if (card.sched.reps < Math.max(0, setting.afterReviews)) return false
  const percent = Math.max(0, Math.min(100, setting.percent))
  if (percent === 0) return false
  return hashSeed(`${card.id}:${card.sched.reps}`) % 100 < percent
}

/**
 * 临时复习是否交换正反：只针对单词类（word 牌型或带发音的正反卡），
 * 不看复习次数（临时复习本来就没有学习曲线），按 id 稳定取 50%。
 */
export function shouldQuickSwap(card: Card, setting?: AutoSwapSetting): boolean {
  if (!setting?.enabled) return false
  if (card.transform && card.transform.swap !== undefined) return false
  if (SELF_CONTAINED.has(card.type)) return false
  if (card.type !== 'word' && !card.transform?.audio) return false
  const percent = Math.max(0, Math.min(100, setting.percent))
  if (percent === 0) return false
  return hashSeed(`${card.id}:quick`) % 100 < percent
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

  // 全文背诵：按标点/换行分句；新学只留首句、其余全遮挡；复习随机遮挡约一半
  if (revealed) return html // 揭示时保留原始排版与格式
  const plain = html
    .replace(/<\/p>|<\/div>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

  const segs = plain.split(/(?<=[，。！？；：、,.!?;:\n])/).filter((s) => s.length > 0)
  if (segs.length <= 1) return `<div class="recite-body">${escapeText(plain)}</div>`

  const isNew = card.sched.reps === 0
  const seedBase = `${card.id}:${card.sched.lastReviewed ?? ''}`
  // 找到第一个有实际内容的句子作为"首句"，始终显示
  let firstIdx = segs.findIndex((s) => s.replace(/[，。！？；：、,.!?;:\s]/g, '').length > 0)
  if (firstIdx < 0) firstIdx = 0

  const out = segs.map((seg, i) => {
    const nl = seg.endsWith('\n')
    const body = nl ? seg.slice(0, -1) : seg
    const m = body.match(/^(.*?)([，。！？；：、,.!?;:]*)$/s)
    const core = (m?.[1] ?? body).trim()
    const punct = m?.[2] ?? ''
    if (!core) return escapeText(body) + (nl ? '<br>' : '')
    // 首句永远可见
    if (i === firstIdx) return escapeText(core) + escapeText(punct) + (nl ? '<br>' : '')
    const hide = isNew ? true : (hashSeed(`${seedBase}:${i}`) % 100) < 50
    if (!hide) return escapeText(core) + escapeText(punct) + (nl ? '<br>' : '')
    const n = Math.max(2, Math.min(24, [...core].length))
    return `<span class="cloze-blank" style="min-width:${n}em"></span>${escapeText(punct)}${nl ? '<br>' : ''}`
  }).join('')
  return `<div class="recite-body">${out}</div>`
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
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
