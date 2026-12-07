// 键盘快捷键（桌面端）：一套极简声明式绑定，手机端不注册。
//
// 设计要点：
// 1) 只在 window 上挂一个 keydown，绑定表放 ref 里 —— 每次渲染换新表不会反复解绑/绑定；
// 2) 输入框/文本域/可编辑区里默认不响应（否则打字时按 1 就评分、按 a 就发音）；
// 3) 修饰键必须严格匹配：Ctrl+K 不会误吃 K；拼写题里按 A 选项不受影响。
import { useEffect, useRef } from 'react'

export interface Hotkey {
  /** e.key 的小写形式；空格写 ' '（也可写 'space'） */
  key: string
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  /** 在输入框里也生效（默认不生效）。Esc 一般要开，否则光标在输入框里按 Esc 没反应 */
  inInput?: boolean
  run: () => void
}

function inEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !el.tagName) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return el.isContentEditable === true
}

/** 确认/输入弹窗开着时，任何快捷键都不该抢键（弹窗自己处理 Esc/Enter） */
export function appDialogOpen(): boolean {
  return Boolean(document.body.dataset.hcDialog)
}

function normalize(key: string): string {
  const k = key.toLowerCase()
  return k === 'space' ? ' ' : k
}

export function useHotkeys(list: Hotkey[], enabled = true): void {
  const ref = useRef(list)
  ref.current = list

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      // 中文输入法组合中（如按 d 选词）不能当成快捷键
      if (e.isComposing || e.keyCode === 229) return
      if (appDialogOpen()) return
      const k = e.key.toLowerCase()
      const ctrl = e.ctrlKey || e.metaKey
      for (const h of ref.current) {
        if (normalize(h.key) !== k) continue
        if (Boolean(h.ctrl) !== ctrl) continue
        if (Boolean(h.shift) !== e.shiftKey) continue
        if (Boolean(h.alt) !== e.altKey) continue
        if (inEditable(e.target) && !h.inInput) continue
        e.preventDefault()
        h.run()
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
