// 模型通道：只做"把 JSON 送进去、把文本拿出来"，两种后端共用一套调用。
// 请求必须过主进程（桌面）或原生桥（手机），渲染层直连 localhost 会被 CORS 拦死。
import type { AISetting } from './model'
import { DEFAULT_AI } from './model'

export interface HttpResult { status: number; body: string }

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export interface ModelInfo { name: string; size?: number }

/** 统一出口：桌面走 hc:httpRequest，浏览器预览直接用 fetch（仅调试用） */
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

export function normBase(setting: AISetting): string {
  const base = (setting.baseUrl || DEFAULT_AI.baseUrl).trim().replace(/\/+$/, '')
  return base
}

/** 把底层错误翻成人看得懂的话 —— 制卡台最常见的坑就是"根本没开 Ollama" */
export function friendlyError(e: unknown, setting: AISetting): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/ECONNREFUSED|EPIPE|connect|连接|NetworkError|Failed to fetch|fetch failed|socket hang up/i.test(msg)) {
    return setting.provider === 'ollama'
      ? `连不上本机 Ollama（${normBase(setting)}）。先在命令行跑一次 \`ollama serve\`，或确认 Ollama 托盘图标在运行。`
      : `连不上 ${normBase(setting)}，检查地址、网络与 API Key。`
  }
  if (/超时|timeout|ETIMEDOUT/i.test(msg)) {
    return `请求超时。本地模型首次加载较慢，可在设置里把超时调到 180 秒，或换更小的模型（如 qwen2.5:3b）。`
  }
  return msg
}

/** 列出可用模型：Ollama 是 /api/tags，OpenAI 兼容是 /v1/models */
export async function listModels(setting: AISetting): Promise<ModelInfo[]> {
  const base = normBase(setting)
  if (setting.provider === 'ollama') {
    const r = await send({ url: `${base}/api/tags`, timeoutMs: 8000 })
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}：${r.body.slice(0, 200)}`)
    const data = JSON.parse(r.body) as { models?: { name?: string; size?: number }[] }
    return (data.models ?? []).map((m) => ({ name: String(m.name ?? ''), size: m.size })).filter((m) => m.name)
  }
  const headers: Record<string, string> = {}
  if (setting.apiKey) headers.Authorization = `Bearer ${setting.apiKey}`
  const r = await send({ url: `${base}/models`, headers, timeoutMs: 10000 })
  if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}：${r.body.slice(0, 200)}`)
  const data = JSON.parse(r.body) as { data?: { id?: string }[] }
  return (data.data ?? []).map((m) => ({ name: String(m.id ?? '') })).filter((m) => m.name)
}

export interface TestResult { ok: boolean; models: string[]; message: string }

/** 测试连接：列得到模型就算通；顺手把默认模型名补进设置 */
export async function testConnection(setting: AISetting): Promise<TestResult> {
  try {
    const models = await listModels(setting)
    if (models.length === 0) {
      return {
        ok: false, models: [],
        message: setting.provider === 'ollama'
          ? 'Ollama 在跑，但一个模型都没有。先执行 `ollama pull qwen2.5:7b` 之类拉一个。'
          : '接口通了，但没有返回任何模型。',
      }
    }
    const names = models.map((m) => m.name)
    const has = setting.model && names.includes(setting.model)
    return {
      ok: true, models: names,
      message: has
        ? `连接正常，共 ${names.length} 个模型，当前用 ${setting.model}。`
        : `连接正常，共 ${names.length} 个模型${setting.model ? `（没找到 ${setting.model}，会自动改用 ${names[0]}）` : ''}。`,
    }
  } catch (e) {
    return { ok: false, models: [], message: friendlyError(e, setting) }
  }
}

/**
 * 单轮对话，返回纯文本内容。
 * Ollama 用 format:'json' 强制结构化；OpenAI 兼容用 response_format，个别服务不认，失败后自动去掉重试一次。
 */
export async function chatOnce(
  setting: AISetting,
  messages: ChatMessage[],
  opt: { json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  const base = normBase(setting)
  const timeoutMs = opt.timeoutMs ?? Math.max(20, setting.timeoutSec || DEFAULT_AI.timeoutSec) * 1000
  const wantJson = opt.json !== false

  if (setting.provider === 'ollama') {
    const body = JSON.stringify({
      model: setting.model || undefined,
      messages,
      stream: false,
      ...(wantJson ? { format: 'json' } : {}),
      options: { temperature: setting.temperature ?? 0.2 },
    })
    const r = await send({
      url: `${base}/api/chat`, method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body, timeoutMs,
    })
    if (r.status < 200 || r.status >= 300) {
      throw new Error(`Ollama 返回 HTTP ${r.status}：${describeBody(r.body)}`)
    }
    const data = JSON.parse(r.body) as { message?: { content?: string }; error?: string }
    if (data.error) throw new Error(`Ollama：${data.error}`)
    const content = data.message?.content ?? ''
    if (!content.trim()) throw new Error('模型返回了空内容（可能是上下文太长或模型没加载完）')
    return content
  }

  const call = (withFormat: boolean) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (setting.apiKey) headers.Authorization = `Bearer ${setting.apiKey}`
    return send({
      url: `${base}/chat/completions`, method: 'POST', headers,
      body: JSON.stringify({
        model: setting.model,
        messages,
        temperature: setting.temperature ?? 0.2,
        ...(withFormat ? { response_format: { type: 'json_object' } } : {}),
      }),
      timeoutMs,
    })
  }
  let r = await call(wantJson)
  if (wantJson && r.status >= 400 && r.status < 500 && /response_format|json_object|unsupported/i.test(r.body)) {
    r = await call(false)
  }
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`接口返回 HTTP ${r.status}：${describeBody(r.body)}`)
  }
  const data = JSON.parse(r.body) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } }
  if (data.error?.message) throw new Error(data.error.message)
  const content = data.choices?.[0]?.message?.content ?? ''
  if (!content.trim()) throw new Error('模型返回了空内容')
  return content
}

function describeBody(body: string): string {
  const s = body.replace(/\s+/g, ' ').trim()
  return s.length > 260 ? `${s.slice(0, 260)}…` : s
}
