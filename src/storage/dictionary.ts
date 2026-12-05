// 英语单词查询：使用免费词典 API（dictionaryapi.dev），返回音标、发音音频与释义
export interface DictResult {
  word: string
  phonetic: string
  audioUrl: string | null
  meanings: string[]
}

const API = 'https://api.dictionaryapi.dev/api/v2/entries/en/'

/** 优先走 Electron 主进程（带浏览器 UA、无 CORS 限制）；浏览器预览降级为 fetch */
async function getJson(url: string): Promise<unknown> {
  const api = window.homeCardsAPI
  if (api?.httpJson) return JSON.parse(await api.httpJson(url))
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export async function lookupWord(raw: string): Promise<DictResult | null> {
  const word = raw.trim().toLowerCase()
  if (!word) return null
  try {
    const data = (await getJson(API + encodeURIComponent(word))) as Array<{
      word?: string
      phonetic?: string
      phonetics?: { text?: string; audio?: string }[]
      meanings?: { partOfSpeech?: string; definitions?: { definition?: string }[] }[]
    }>
    const first = data?.[0]
    if (!first) return null
    const phonetics = first.phonetics ?? []
    const phonetic = first.phonetic || phonetics.find((p) => p.text)?.text || ''
    const word0 = first.word || word
    // 有道发音在国内稳定可达；词典自带音频常 404，作为兜底
    const youdao = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word0)}&type=1`
    const audioUrl = youdao || phonetics.find((p) => p.audio)?.audio || null
    const meanings: string[] = []
    for (const m of first.meanings ?? []) {
      const def = m.definitions?.[0]?.definition
      if (def) meanings.push(`${m.partOfSpeech ? m.partOfSpeech + '. ' : ''}${def}`)
      if (meanings.length >= 3) break
    }
    return { word: first.word || word, phonetic, audioUrl, meanings }
  } catch {
    return null
  }
}

/** 把音频下载为 base64（失败返回 null，仍可用远程 URL 播放） */
export async function fetchAudioBase64(url: string): Promise<string | null> {
  try {
    const api = window.homeCardsAPI
    if (api?.httpBinary) return await api.httpBinary(url)
    const res = await fetch(url)
    if (!res.ok) return null
    const buf = await res.arrayBuffer()
    let bin = ''
    const bytes = new Uint8Array(buf)
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    return btoa(bin)
  } catch {
    return null
  }
}
