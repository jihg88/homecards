import { useEffect, useRef } from 'react'

interface Props {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  onInsertImage?: () => void
  onFocusField?: () => void
  clozeMode?: boolean
}

export default function RichTextEditor({ value, onChange, placeholder, onInsertImage, onFocusField, clozeMode }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  // 只在挂载时灌入初值，避免输入时光标跳动
  useEffect(() => {
    if (ref.current && ref.current.innerHTML !== value) ref.current.innerHTML = value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const emit = () => onChange(ref.current?.innerHTML || '')

  const exec = (cmd: string, arg?: string) => {
    ref.current?.focus()
    document.execCommand(cmd, false, arg)
    emit()
  }

  /** 用 {{ }} 包裹当前选中文字；未选中则插入占位并选中，方便直接改 */
  const insertCloze = () => {
    const el = ref.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    const selected = sel && sel.rangeCount ? sel.toString() : ''
    if (selected) {
      document.execCommand('insertText', false, `{{${selected}}}`)
    } else {
      document.execCommand('insertText', false, '{{关键词}}')
    }
    emit()
  }

  return (
    <div>
      <div className="rt-toolbar">
        <button title="加粗" onClick={() => exec('bold')}><b>B</b></button>
        <button title="斜体" onClick={() => exec('italic')}><i>I</i></button>
        <button title="下划线" onClick={() => exec('underline')}><u>U</u></button>
        <div className="sep" />
        <input type="color" title="字体颜色" defaultValue="#ef4444" onChange={(e) => exec('foreColor', e.target.value)} />
        <select title="字号" defaultValue="3" onChange={(e) => exec('fontSize', e.target.value)}>
          <option value="2">小</option>
          <option value="3">正常</option>
          <option value="5">大</option>
          <option value="7">特大</option>
        </select>
        <div className="sep" />
        <button title="无序列表" onClick={() => exec('insertUnorderedList')}>•≡</button>
        <button title="有序列表" onClick={() => exec('insertOrderedList')}>1≡</button>
        <button title="清除格式" onClick={() => exec('removeFormat')}>⌫</button>
        <div className="sep" />
        <button title="插入图片" onClick={() => onInsertImage?.()}>🖼</button>
        {clozeMode && (
          <>
            <div className="sep" />
            <button className="cloze-tool" title="插入挖空标记，复习时该词留白，显示背面后标红" onClick={insertCloze}>｛｛挖空｝｝</button>
          </>
        )}
      </div>
      <div
        ref={ref}
        className="rt-body"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={emit}
        onFocus={onFocusField}
      />
    </div>
  )
}
