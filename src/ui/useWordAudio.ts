import { useCallback, useEffect, useRef } from 'react'
import type { Card } from '../core/model'
import { resolveAudio } from '../storage/vault'

/**
 * 单词卡发音（复习页 / 临时复习共用）
 *
 * 音频绑定的是「正面字母面」：
 * - 未交换：进入卡片、看到英文正面时自动播放；
 * - 已交换：进入时正面是中文，不播放；点「显示背面」露出英文时自动播放。
 * 同一张卡同一次展示不会重复自动播放；换卡时停止上一段。
 */
export function useWordAudio(
  card: Card | undefined,
  assetUrls: Record<string, string>,
  swapped: boolean,
  revealed: boolean,
): () => void {
  const ref = useRef<HTMLAudioElement | null>(null)
  const lastKey = useRef('')

  const play = useCallback(() => {
    const src = resolveAudio(card?.transform?.audio, assetUrls)
    if (!src) return
    ref.current?.pause()
    const a = new Audio(src)
    ref.current = a
    a.play().catch(() => {})
  }, [card, assetUrls])

  const autoKey = `${card?.id ?? ''}:${swapped ? 1 : 0}:${revealed ? 1 : 0}`
  const shouldAuto = Boolean(card?.transform?.audio) && (swapped ? revealed : !revealed)

  useEffect(() => {
    if (!shouldAuto) return
    if (lastKey.current === autoKey) return
    lastKey.current = autoKey
    play()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey, shouldAuto])

  // 换卡时停止上一段
  useEffect(() => () => { ref.current?.pause() }, [card?.id])

  return play
}
