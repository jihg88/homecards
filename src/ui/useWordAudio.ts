import { useCallback, useEffect, useRef } from 'react'
import type { Card } from '../core/model'
import { resolveAudio } from '../storage/vault'

/**
 * 单词卡发音（复习页 / 临时复习共用）
 *
 * 音频绑定的是「正面字母面」：
 * - 未交换：进入卡片、看到英文正面时自动播放；
 * - 已交换：进入时正面是中文，不播放；点「显示背面」露出英文时自动播放。
 *
 * 自动播放踩过的坑（0.4.13）：
 * 1. 音频是 data URL，靠 onNeedAssets 异步从磁盘读进来。换卡那一帧 assetUrls 里
 *    还没有这张卡的键，resolveAudio 返回 null —— 以前这里直接 return，却仍然把
 *    「已播过」的标记记下了，等资源到位时 effect 不会重跑，于是无声；手动点喇叭
 *    （那时资源已就绪）却正常。→ 现在只有真的拿到 src 才记标记，并让 effect 依赖
 *    play（assetUrls 变化即重试）。
 * 2. 记忆模式会在一轮里让同一张卡反复出现，卡片 id 和翻面状态与第一次完全相同，
 *    旧标记会把它当成"同一张卡同一次展示"而跳过。→ 用 instance（每次展示的序号）
 *    参与去重。
 */
export function useWordAudio(
  card: Card | undefined,
  assetUrls: Record<string, string>,
  swapped: boolean,
  revealed: boolean,
  /** 本次展示的序号：同一张卡再次出现时必须变（复习页传 index，临时复习传作答序号） */
  instance: number | string = 0,
): () => void {
  const ref = useRef<HTMLAudioElement | null>(null)
  const lastKey = useRef('')

  const play = useCallback(() => {
    const src = resolveAudio(card?.transform?.audio, assetUrls)
    if (!src) return false
    ref.current?.pause()
    const a = new Audio(src)
    ref.current = a
    a.play().catch((e) => {
      // 手机上多半是 WebView 的自动播放策略（无用户手势）；手动点喇叭不受影响
      console.warn('[word-audio] play failed:', e?.name || e)
    })
    return true
  }, [card, assetUrls])

  const autoKey = `${instance}:${card?.id ?? ''}:${swapped ? 1 : 0}:${revealed ? 1 : 0}`
  const shouldAuto = Boolean(card?.transform?.audio) && (swapped ? revealed : !revealed)

  useEffect(() => {
    if (!shouldAuto) return
    if (lastKey.current === autoKey) return
    // 资源还没读进来时不记标记：assetUrls 更新后 play 变化会再进这里重试一次
    if (play()) lastKey.current = autoKey
  }, [autoKey, shouldAuto, play])

  // 换卡时停止上一段
  useEffect(() => () => { ref.current?.pause() }, [card?.id])

  return play
}
