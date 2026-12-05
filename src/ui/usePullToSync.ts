import { useEffect, useState } from 'react'

export interface PullState {
  distance: number   // 当前下拉距离（px，已阻尼）
  ready: boolean     // 松手即触发
}

/**
 * 页面下拉同步（类似 AnkiDroid 的下拉同步）。
 * 只有滚动容器在顶部时才响应，避免和正常滚动冲突。
 */
export function usePullToSync(
  el: HTMLElement | null,
  enabled: boolean,
  onTrigger: () => void,
  threshold = 58,
): PullState {
  const [pull, setPull] = useState({ distance: 0, ready: false })

  useEffect(() => {
    if (!el || !enabled) return
    let startY: number | null = null
    let dist = 0

    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) { startY = null; return }
      if (el.scrollTop > 0) { startY = null; return }
      startY = e.touches[0].clientY
      dist = 0
    }

    const move = (e: TouchEvent) => {
      if (startY === null) return
      const dy = e.touches[0].clientY - startY
      if (dy <= 0) {
        if (dist !== 0) { dist = 0; setPull({ distance: 0, ready: false }) }
        return
      }
      // 阻尼：拉得越远增量越小，最大 96px
      dist = Math.min(96, dy * 0.5)
      if (dist > 6 && e.cancelable) e.preventDefault()
      setPull({ distance: dist, ready: dist >= threshold })
    }

    const end = () => {
      if (startY === null) return
      const fire = dist >= threshold
      startY = null
      dist = 0
      setPull({ distance: 0, ready: false })
      if (fire) onTrigger()
    }

    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [el, enabled, onTrigger, threshold])

  return pull
}
