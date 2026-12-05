// 英语单词查询：音标/释义取 dictionaryapi + 有道双源；发音用有道 dictvoice（国内稳定）
export interface DictResult {
  word: string
  phonetic: string
  audioUrl: string | null
  meanings: string[]
}

const DICT_API = 'https://api.dictionaryapi.dev/api/v2/entries/en/'
const YOUDAO_API = 'https://dict.youdao.com/jsonapi?q='
const youdaoVoice = (w: string) => `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(w)}&type=1`

/** 优先走 Electron 主进程（带浏览器 UA、无 CORS 限制）；浏览器预览降级为 fetch */
async function getJson(url: string): Promise<unknown> {
  const api = window.homeCardsAPI
  if (api?.httpJson) return JSON.parse(await api.httpJson(url))
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

interface YoudaoWord {
  usphone?: string
  ukphone?: string
  trs?: { tr?: { l?: { i?: string[] } }[] }[]
}

async function youdaoLookup(word: string): Promise<{ phonetic: string; meanings: string[] }> {
  try {
    const j = (await getJson(YOUDAO_API + encodeURIComponent(word))) as { ec?: { word?: YoudaoWord[] } }
    const w = j?.ec?.word?.[0]
    if (!w) return { phonetic: '', meanings: [] }
    const ph = w.usphone || w.ukphone || ''
    const meanings: string[] = []
    for (const t of w.trs ?? []) {
      const s = t.tr?.[0]?.l?.i?.[0]
      if (s) meanings.push(s)
      if (meanings.length >= 3) break
    }
    return { phonetic: ph, meanings }
  } catch {
    return { phonetic: '', meanings: [] }
  }
}

export async function lookupWord(raw: string): Promise<DictResult | null> {
  const word = raw.trim().toLowerCase()
  if (!word) return null

  let dictPhonetic = ''
  let dictMeanings: string[] = []
  let dictWord = word
  try {
    const data = (await getJson(DICT_API + encodeURIComponent(word))) as Array<{
      word?: string
      phonetic?: string
      phonetics?: { text?: string; audio?: string }[]
      meanings?: { partOfSpeech?: string; definitions?: { definition?: string }[] }[]
    }>
    const first = data?.[0]
    if (first) {
      dictWord = first.word || word
      const phonetics = first.phonetics ?? []
      dictPhonetic = first.phonetic || phonetics.find((p) => p.text)?.text || ''
      for (const m of first.meanings ?? []) {
        const def = m.definitions?.[0]?.definition
        if (def) dictMeanings.push(`${m.partOfSpeech ? m.partOfSpeech + '. ' : ''}${def}`)
        if (dictMeanings.length >= 3) break
      }
    }
  } catch { /* 词典 A 失败时用有道兜底 */ }

  const yd = await youdaoLookup(dictWord)
  const phonetic = dictPhonetic || yd.phonetic
  // 中文释义更适合家长/孩子，优先有道；没有再退回英文释义
  const meanings = yd.meanings.length ? yd.meanings : dictMeanings
  if (!dictWord && !phonetic && meanings.length === 0) return null

  return { word: dictWord, phonetic, audioUrl: youdaoVoice(dictWord), meanings }
}

/** 把音频下载为 base64（走主进程可绕 UA/CORS；失败返回 null，仍可用远程 URL 播放） */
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
