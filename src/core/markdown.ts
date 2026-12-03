// 轻量 Markdown <-> HTML 互转：供源码编辑与后续 OCR 文本导入使用
// 不引入第三方依赖，覆盖常见的标题/列表/粗斜体/代码/图片/链接/引用

export function mdToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let list: string[] = []
  let inCode = false
  let code: string[] = []

  const flushList = () => {
    if (list.length) {
      out.push(`<ul>${list.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`)
      list = []
    }
  }
  const flushCode = () => {
    if (code.length) {
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      code = []
    }
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (/^```/.test(line)) {
      if (inCode) { flushCode(); inCode = false } else { flushList(); inCode = true }
      continue
    }
    if (inCode) { code.push(raw); continue }

    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      flushList()
      const n = heading[1].length
      out.push(`<h${n}>${inline(heading[2])}</h${n}>`)
      continue
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/)
    if (bullet) { list.push(inline(bullet[1])); continue }
    const quote = line.match(/^>\s?(.*)$/)
    if (quote) { flushList(); out.push(`<blockquote>${inline(quote[1])}</blockquote>`); continue }
    if (!line.trim()) { flushList(); out.push('<p><br></p>'); continue }

    flushList()
    out.push(`<p>${inline(line)}</p>`)
  }
  flushList()
  flushCode()
  return out.join('\n')
}

function inline(s: string): string {
  let t = escapeHtml(s)
  t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, url) => `<img src="${url}" alt="${alt}" style="max-width:100%;height:auto">`)
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text, url) => `<a href="${url}">${text}</a>`)
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>')
  return t
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function htmlToMd(html: string): string {
  let s = html
  s = s.replace(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"[^>]*>/g, (_m, src, alt) => `![${alt}](${src})`)
  s = s.replace(/<img[^>]*src="([^"]+)"[^>]*>/g, (_m, src) => `![](${src})`)
  s = s.replace(/<strong>([\s\S]*?)<\/strong>/g, '**$1**')
  s = s.replace(/<b>([\s\S]*?)<\/b>/g, '**$1**')
  s = s.replace(/<em>([\s\S]*?)<\/em>/g, '*$1*')
  s = s.replace(/<i>([\s\S]*?)<\/i>/g, '*$1*')
  s = s.replace(/<code>([\s\S]*?)<\/code>/g, '`$1`')
  s = s.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_m, n, text) => `${'#'.repeat(Number(n))} ${text}`)
  s = s.replace(/<li>([\s\S]*?)<\/li>/g, '- $1')
  s = s.replace(/<\/ul>|<\/ol>/g, '')
  s = s.replace(/<br\s*\/?>/g, '\n')
  s = s.replace(/<\/p>|<\/div>|<\/blockquote>/g, '\n\n')
  s = s.replace(/<[^>]+>/g, '')
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  return s.replace(/\n{3,}/g, '\n\n').trim()
}
