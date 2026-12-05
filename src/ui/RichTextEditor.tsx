import { useEffect, useRef, useState } from 'react'

interface Props {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  onInsertImage?: () => void
  onFocusField?: () => void
  clozeMode?: boolean
  mathMode?: boolean
  /** 上传粘贴的图片，返回资源路径；不传则不处理粘贴图片 */
  onUploadImage?: (file: File) => Promise<string | null>
  /** true 时工具栏仅在聚焦时显示（手机端更省空间） */
  toolbarOnFocus?: boolean
}

const MATH_GROUPS: { name: string; items: string[] }[] = [
  { name: '运算', items: ['×', '÷', '±', '≠', '≈', '≤', '≥', '∞', '√', 'π', '∑', '∫', '％', '‰'] },
  { name: '几何', items: ['∠', '△', '▲', '⊙', '⊥', '∥', '⌒', '□', '○', '°', '′', '″'] },
  { name: '角标', items: ['⁰', '¹', '²', '³', '⁴', '⁵', 'ⁿ', '₀', '₁', '₂', '₃', 'ₙ'] },
  { name: '分数', items: ['½', '⅓', '⅔', '¼', '¾'] },
  { name: '括号', items: ['（', '）', '【', '】', '［', '］', '〈', '〉'] },
]

export default function RichTextEditor({
  value, onChange, placeholder, onInsertImage, onFocusField, clozeMode, mathMode = true, onUploadImage, toolbarOnFocus,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  // 挂载时灌入初值；未聚焦时跟随外部值（如查词典后自动补音标），聚焦时不打断输入
  useEffect(() => {
    if (ref.current && !focused && ref.current.innerHTML !== value) ref.current.innerHTML = value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const emit = () => onChange(ref.current?.innerHTML || '')

  const exec = (cmd: string, arg?: string) => {
    ref.current?.focus()
    document.execCommand(cmd, false, arg)
    emit()
  }

  const insertText = (text: string) => {
    ref.current?.focus()
    document.execCommand('insertText', false, text)
    emit()
  }

  /** 插入上下分式：分子/分母都可写任意内容（字母、中文、括号式子） */
  const insertFraction = () => {
    const el = ref.current
    if (!el) return
    el.focus()
    // 末尾加一个零宽空格文本节点，让光标能从分母右侧退出来继续输入
    document.execCommand('insertHTML', false,
      '<span class="frac"><span class="frac-num">分子</span><span class="frac-den">分母</span></span>&#8203;')
    // 把"分子"选中，直接输入即可替换
    const nums = el.querySelectorAll('.frac-num')
    const target = nums[nums.length - 1] as HTMLElement | undefined
    if (target) {
      const range = document.createRange()
      range.selectNodeContents(target)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
    emit()
  }

  /** 用 {{ }} 包裹当前选中文字；未选中则插入占位 */
  const insertCloze = () => {
    const el = ref.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    const selected = sel && sel.rangeCount ? sel.toString() : ''
    document.execCommand('insertText', false, selected ? `{{${selected}}}` : '{{关键词}}')
    emit()
  }

  /** 粘贴：截图/复制的图片直接上传插入；普通文本走默认 */
  const onPaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!onUploadImage) return
    const items = e.clipboardData?.items
    if (!items) return
    const file = [...items].find((it) => it.kind === 'file' && it.type.startsWith('image/'))?.getAsFile()
    if (!file) return
    e.preventDefault()
    const path = await onUploadImage(file)
    if (!path) return
    ref.current?.focus()
    document.execCommand('insertHTML', false, `<img src="${path}" style="max-width:100%;height:auto">`)
    emit()
  }

  const showToolbar = toolbarOnFocus ? focused : true

  return (
    <div>
      {showToolbar && (
        <div className="rt-toolbar" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName === 'BUTTON') e.preventDefault() }}>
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
          <button title="上标（如 x²）" onClick={() => exec('superscript')}>x²</button>
          <button title="下标（如 H₂O）" onClick={() => exec('subscript')}>x₂</button>
          <button title="插入上下分式（分子分母可写字母/中文/括号式子）" onClick={insertFraction}>a⁄b 分式</button>
          {mathMode && (
            <button className={`math-btn ${paletteOpen ? 'on' : ''}`} title="数学符号" onClick={() => setPaletteOpen((v) => !v)}>∑ 符号</button>
          )}
          <div className="sep" />
          <button title="无序列表" onClick={() => exec('insertUnorderedList')}>•≡</button>
          <button title="清除格式" onClick={() => exec('removeFormat')}>⌫</button>
          <div className="sep" />
          <button title="插入图片" onClick={() => onInsertImage?.()}>🖼</button>
          {clozeMode && <button className="cloze-tool" title="插入挖空标记" onClick={insertCloze}>｛｛挖空｝｝</button>}
        </div>
      )}
      {showToolbar && paletteOpen && mathMode && (
        <div className="math-palette">
          {MATH_GROUPS.map((g) => (
            <div className="math-group" key={g.name}>
              <span className="math-name">{g.name}</span>
              {g.items.map((s) => (
                <button key={s} className="math-key" onMouseDown={(e) => e.preventDefault()} onClick={() => insertText(s)}>{s}</button>
              ))}
            </div>
          ))}
          <button className="math-close" onClick={() => setPaletteOpen(false)}>收起</button>
        </div>
      )}
      <div
        ref={ref}
        className="rt-body"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={() => { setFocused(false); emit() }}
        onFocus={() => { setFocused(true); onFocusField?.() }}
        onClick={() => setFocused(true)}
        onMouseDown={() => setFocused(true)}
        onKeyDown={() => setFocused(true)}
        onPaste={onPaste}
      />
    </div>
  )
}
