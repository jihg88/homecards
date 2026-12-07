// 应用内确认/输入弹窗：不依赖 window.confirm / window.prompt
// 预览面板、内嵌 WebView、部分移动端浏览器会拦截原生弹窗，导致"点了没反应"
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

type ConfirmFn = (message: string, title?: string) => Promise<boolean>
type PromptFn = (message: string, defaultValue?: string) => Promise<string | null>
export interface ActionChoice { label: string; value: string }
type ActionFn = (title: string, choices: ActionChoice[]) => Promise<string>

interface DialogApi {
  confirm: ConfirmFn
  prompt: PromptFn
  action: ActionFn
}

const DialogContext = createContext<DialogApi | null>(null)

export function useDialog(): DialogApi {
  const ctx = useContext(DialogContext)
  if (!ctx) throw new Error('useDialog 必须在 DialogProvider 内使用')
  return ctx
}

interface ConfirmReq { message: string; title: string; resolve: (v: boolean) => void }
interface PromptReq { message: string; resolve: (v: string | null) => void }
interface ActionReq { title: string; choices: ActionChoice[]; resolve: (v: string) => void }

export function DialogProvider({ children }: { children: ReactNode }) {
  const [confirmReq, setConfirmReq] = useState<ConfirmReq | null>(null)
  const [promptReq, setPromptReq] = useState<PromptReq | null>(null)
  const [actionReq, setActionReq] = useState<ActionReq | null>(null)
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

  const action = useCallback<ActionFn>((title, choices) => new Promise<string>((resolve) => {
    setActionReq({ title, choices, resolve })
  }), [])

  const answerAction = (v: string) => {
    if (!actionReq) return
    actionReq.resolve(v)
    setActionReq(null)
  }

  useEffect(() => {
    // 标记「有模态确认框开着」：全局快捷键据此让位，避免 Esc 连背后的面板一起关掉
    const open = Boolean(confirmReq || promptReq || actionReq)
    if (open) document.body.dataset.hcDialog = '1'
    else delete document.body.dataset.hcDialog
    return () => { delete document.body.dataset.hcDialog }
  }, [confirmReq, promptReq, actionReq])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmReq) {
        if (e.key === 'Escape') answerConfirm(false)
        else if (e.key === 'Enter') answerConfirm(true)
      } else if (promptReq) {
        if (e.key === 'Escape') answerPrompt(null)
        else if (e.key === 'Enter') answerPrompt(input.trim() || null)
      } else if (actionReq) {
        if (e.key === 'Escape') answerAction('')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmReq, promptReq, actionReq, input])

  return (
    <DialogContext.Provider value={{ confirm, prompt, action }}>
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

      {actionReq && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) answerAction('') }}>
          <div className="modal" style={{ width: 420 }}>
            <div className="modal-head">{actionReq.title}</div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {actionReq.choices.map((c) => (
                <button key={c.value} className="btn" style={{ minHeight: 42, textAlign: 'left' }} onClick={() => answerAction(c.value)}>
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </DialogContext.Provider>
  )
}
