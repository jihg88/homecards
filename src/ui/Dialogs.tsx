// 应用内确认/输入弹窗：不依赖 window.confirm / window.prompt
// 预览面板、内嵌 WebView、部分移动端浏览器会拦截原生弹窗，导致"点了没反应"
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

type ConfirmFn = (message: string, title?: string) => Promise<boolean>
type PromptFn = (message: string, defaultValue?: string) => Promise<string | null>

interface DialogApi {
  confirm: ConfirmFn
  prompt: PromptFn
}

const DialogContext = createContext<DialogApi | null>(null)

export function useDialog(): DialogApi {
  const ctx = useContext(DialogContext)
  if (!ctx) throw new Error('useDialog 必须在 DialogProvider 内使用')
  return ctx
}

interface ConfirmReq { message: string; title: string; resolve: (v: boolean) => void }
interface PromptReq { message: string; resolve: (v: string | null) => void }

export function DialogProvider({ children }: { children: ReactNode }) {
  const [confirmReq, setConfirmReq] = useState<ConfirmReq | null>(null)
  const [promptReq, setPromptReq] = useState<PromptReq | null>(null)
  const [input, setInput] = useState('')

  const confirm = useCallback<ConfirmFn>((message, title = '请确认') => new Promise<boolean>((resolve) => {
    setConfirmReq({ message, title, resolve })
  }), [])

  const prompt = useCallback<PromptFn>((message, defaultValue = '') => new Promise<string | null>((resolve) => {
    setInput(defaultValue)
    setPromptReq({ message, resolve })
  }), [])

  const answerConfirm = (v: boolean) => {
    if (!confirmReq) return
    confirmReq.resolve(v)
    setConfirmReq(null)
  }

  const answerPrompt = (v: string | null) => {
    if (!promptReq) return
    promptReq.resolve(v)
    setPromptReq(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmReq) {
        if (e.key === 'Escape') answerConfirm(false)
        else if (e.key === 'Enter') answerConfirm(true)
      } else if (promptReq) {
        if (e.key === 'Escape') answerPrompt(null)
        else if (e.key === 'Enter') answerPrompt(input.trim() || null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmReq, promptReq, input])

  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}

      {confirmReq && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) answerConfirm(false) }}>
          <div className="modal" style={{ width: 420 }}>
            <div className="modal-head">{confirmReq.title}</div>
            <div className="modal-body" style={{ lineHeight: 1.8 }}>{confirmReq.message}</div>
            <div className="modal-foot">
              <div className="spacer" />
              <button className="btn" onClick={() => answerConfirm(false)}>取消</button>
              <button className="btn primary" onClick={() => answerConfirm(true)}>确定</button>
            </div>
          </div>
        </div>
      )}

      {promptReq && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) answerPrompt(null) }}>
          <div className="modal" style={{ width: 420 }}>
            <div className="modal-head">{promptReq.message}</div>
            <div className="modal-body">
              <input
                autoFocus
                value={input}
                onChange={(e) => setInput(e.target.value)}
                style={{ width: '100%', padding: 9, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </div>
            <div className="modal-foot">
              <div className="spacer" />
              <button className="btn" onClick={() => answerPrompt(null)}>取消</button>
              <button className="btn primary" onClick={() => answerPrompt(input.trim() || null)}>确定</button>
            </div>
          </div>
        </div>
      )}
    </DialogContext.Provider>
  )
}
