// AnkiConnect 客户端（阶段 6）。
// 只做「读出数据」，绝不写 Anki 库：不建牌组、不改笔记、不动调度。
// 请求必须过主进程（桌面）或原生桥（手机），渲染层直连 127.0.0.1 会被 CORS 与 file:// 拦住。
import { DEFAULT_ANKI_SETTING, type AnkiSetting } from './model'

export interface HttpResult { status: number; body: string }

export interface AnkiDeck { name: string; id: number }
export interface AnkiFieldValue { value: string; order: number }
export interface AnkiNoteInfo {
  noteId: number
  modelName: string
  tags: string[]
  fields: Record<string, AnkiFieldValue>
  cards: number[]
}

/** 一条待导入的笔记（已归一成 HomeCards 需要的样子，与来源无关，便于以后接 .apkg） */
export interface AnkiNote {
  /** Anki noteId；卡片 id 由它派生，重复导入天然幂等 */
  id: number
  /** Anki 牌组全名，如「小学生必会生字::3」 */
  deck: string
  model: string
  fields: Record<string, string>
  tags: string[]
}

async function send(o: {
  url: string; method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number
}): Promise<HttpResult> {
  const api = typeof window !== 'undefined' ? window.homeCardsAPI : undefined
  if (api?.httpRequest) return api.httpRequest(o)
  try {
    const res = await fetch(o.url, { method: o.method ?? 'GET', headers: o.headers, body: o.body })
    return { status: res.status, body: await res.text() }
  } catch (e) {
    throw new Error(`请求失败：${e instanceof Error ? e.message : String(e)}`)
  }
}

export function ankiBase(s: AnkiSetting): string {
  return (s.baseUrl || DEFAULT_ANKI_SETTING.baseUrl).trim().replace(/\/+$/, '')
}

/** 连不上时给一句能照着做的话，别甩 ECONNREFUSED */
export function ankiFriendlyError(e: unknown, s: AnkiSetting): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/ECONNREFUSED|EPIPE|connect|连接|NetworkError|Failed to fetch|fetch failed|socket hang up|timeout|超时/i.test(msg)) {
    return `连不上 AnkiConnect（${ankiBase(s)}）。请：1) 打开电脑上的 Anki；2) 确认装了 AnkiConnect 插件（工具 → 插件 → 获取插件，代码 2055492159）；3) 装完要重启 Anki。`
  }
  if (/authenticat|api key|401|403/i.test(msg)) {
    return 'AnkiConnect 要求 API Key。在 Anki → 工具 → 插件 → AnkiConnect → 配置里填好 key，再在下面填同一个 key。'
  }
  return msg
}

async function invoke<T>(
  s: AnkiSetting, action: string, params?: unknown, timeoutMs = 20000,
): Promise<T> {
  const body = JSON.stringify({
    version: 6,
    ...(s.apiKey ? { key: s.apiKey } : {}),
    action,
    params: params ?? {},
  })
  const r = await send({
    url: ankiBase(s), method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body, timeoutMs,
  })
  if (r.status === 401 || r.status === 403) throw new Error('authenticate failed (401)')
  if (r.status < 200 || r.status >= 300) throw new Error(`AnkiConnect 返回 HTTP ${r.status}：${r.body.slice(0, 200)}`)
  let data: { result?: T; error?: string | null }
  try {
    data = JSON.parse(r.body) as { result?: T; error?: string | null }
  } catch {
    throw new Error(`AnkiConnect 返回了非 JSON：${r.body.slice(0, 120)}`)
  }
  if (data.error) throw new Error(String(data.error))
  return data.result as T
}

/** 测试连接：拿到版本号就算通 */
export async function ankiVersion(s: AnkiSetting): Promise<number> {
  return invoke<number>(s, 'version', {}, 8000)
}

export async function ankiDeckNames(s: AnkiSetting): Promise<AnkiDeck[]> {
  const map = await invoke<Record<string, number>>(s, 'deckNamesAndIds', {}, 15000)
  return Object.entries(map ?? {}).map(([name, id]) => ({ name, id })).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
}

export async function ankiModelNames(s: AnkiSetting): Promise<string[]> {
  return (await invoke<string[]>(s, 'modelNames', {}, 15000)) ?? []
}

export async function ankiModelFieldNames(s: AnkiSetting, modelName: string): Promise<string[]> {
  return (await invoke<string[]>(s, 'modelFieldNames', { modelName }, 15000)) ?? []
}

/** 牌组名里有 `::`、空格、引号时，Anki 搜索语法要加引号并转义内部的引号 */
export function deckQuery(deckName: string): string {
  return `deck:"${deckName.replace(/"/g, '\\"')}"`
}

export async function ankiFindNotes(s: AnkiSetting, query: string): Promise<number[]> {
  return (await invoke<number[]>(s, 'findNotes', { query }, 60000)) ?? []
}

/** notesInfo 单次请求别塞太多：几千条会顶穿 AnkiConnect 的处理时间 */
export async function ankiNotesInfo(
  s: AnkiSetting, ids: number[], onBatch?: (done: number, total: number) => void,
): Promise<AnkiNoteInfo[]> {
  const out: AnkiNoteInfo[] = []
  const step = 200
  for (let i = 0; i < ids.length; i += step) {
    const chunk = ids.slice(i, i + step)
    const part = await invoke<AnkiNoteInfo[]>(s, 'notesInfo', { notes: chunk }, 90000)
    for (const n of part ?? []) if (n && typeof n.noteId === 'number') out.push(n)
    onBatch?.(Math.min(ids.length, i + step), ids.length)
  }
  return out
}

/** 取媒体文件字节；Anki 里没有这个文件时返回 null（不报错，卡片少一张图不该整批失败） */
export async function ankiMediaBytes(s: AnkiSetting, filename: string): Promise<Uint8Array | null> {
  const b64 = await invoke<string | false>(s, 'retrieveMediaFile', { filename }, 30000)
  if (!b64 || typeof b64 !== 'string') return null
  return base64ToBytes(b64)
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** 从若干牌组（含子牌组）里捞出全部笔记，按牌组顺序决定归属 */
export async function ankiCollectNotes(
  s: AnkiSetting,
  deckNames: string[],
  hooks: {
    onDeck?: (name: string, found: number) => void
    onNotes?: (done: number, total: number) => void
  } = {},
): Promise<AnkiNote[]> {
  const seen = new Set<number>()
  const ordered: { id: number; deck: string }[] = []
  // Anki 的 `deck:"X"` 搜索会把 X 的子牌组一起带出来（实测确认），
  // 所以必须「子牌组先认领」：先查最深的牌组，父牌组再查时只认领剩下的那些。
  // 反过来（父先查）会让所有卡片都挂到父分区上，子分区永远空着。
  const names = [...deckNames].sort((a, b) => b.split('::').length - a.split('::').length || a.localeCompare(b, 'zh'))
  for (const name of names) {
    let ids: number[] = []
    try {
      ids = await ankiFindNotes(s, deckQuery(name))
    } catch (e) {
      throw new Error(`查询牌组「${name}」失败：${e instanceof Error ? e.message : String(e)}`)
    }
    let fresh = 0
    for (const id of ids) if (!seen.has(id)) { seen.add(id); ordered.push({ id, deck: name }); fresh++ }
    hooks.onDeck?.(name, fresh)
  }
  const infos = await ankiNotesInfo(s, ordered.map((o) => o.id), hooks.onNotes)
  const deckOf = new Map(ordered.map((o) => [o.id, o.deck]))
  return infos.map((n) => {
    const fields: Record<string, string> = {}
    for (const [k, v] of Object.entries(n.fields ?? {})) fields[k] = v?.value ?? ''
    return {
      id: n.noteId,
      deck: deckOf.get(n.noteId) ?? '',
      model: n.modelName,
      fields,
      tags: Array.isArray(n.tags) ? n.tags : [],
    }
  })
}
