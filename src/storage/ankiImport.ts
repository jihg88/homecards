// Anki → HomeCards 的转换层（阶段 6）。
// 输入是「已归一」的 AnkiNote 列表（来自 AnkiConnect，以后也可以来自 .apkg），
// 输出是一个标准的 .homecards 包结构，直接交给 pack.ts 的 applyImport 落盘 ——
// 这样分区复用、字段映射、资源写入、共用方案全都和现有导入流程走同一条路，不会出现两套逻辑。
import type { AnkiSetting, Card, NoteTypes, Tree, TreeNode } from '../core/model'
import { defaultSched, todayStr } from '../core/model'
import type { AnkiNote } from '../core/ankiConnect'
import { ankiMediaBytes } from '../core/ankiConnect'
import type { PackManifest, ParsedImport } from './pack'

/** 一个模型（Anki note type）的字段映射 */
export interface AnkiFieldMap {
  /** 正面取哪个字段 */
  front: string
  /** 背面取哪个字段（可空 = 仅正面卡） */
  back: string
  /** 落到 HomeCards 的哪种牌型 */
  type: string
}

export interface AnkiBuildOptions {
  mapping: Record<string, AnkiFieldMap>
  includeMedia: boolean
  onProgress?: (text: string) => void
}

export interface AnkiBuildResult {
  parsed: ParsedImport
  /** 正文里引用了、但 Anki 里取不到的媒体（不阻断导入，界面上报一下） */
  missing: string[]
  noteCount: number
  skipped: number
}

const IMG_RE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi
const SOUND_RE = /\[sound:([^\]]+)\]/g
const REMOTE_RE = /^(https?:|data:|file:)/i

/** Anki 的媒体名是扁平的；这里只做安全化，别让文件名带路径穿越或 Windows 非法字符 */
export function safeMediaName(name: string): string {
  const base = String(name).replace(/^.*[\\/]/, '').trim()
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*\s]/g, '_')
  return cleaned || 'media'
}

/** 媒体在知识库里的相对路径：统一加 anki- 前缀，避免和用户自己的 assets 撞名 */
export function mediaAssetPath(name: string): string {
  const safe = safeMediaName(name)
  return `assets/${safe.startsWith('anki-') ? safe : `anki-${safe}`}`
}

/** 扫出字段里引用到的本地媒体文件名 */
export function collectMediaRefs(html: string, out: Set<string>): void {
  if (!html) return
  let m: RegExpExecArray | null
  IMG_RE.lastIndex = 0
  while ((m = IMG_RE.exec(html))) {
    const src = m[3].trim()
    if (src && !REMOTE_RE.test(src)) out.add(src)
  }
  SOUND_RE.lastIndex = 0
  while ((m = SOUND_RE.exec(html))) {
    const name = m[1].trim()
    if (name && !REMOTE_RE.test(name)) out.add(name)
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 纯文本字段包一层 <p>；已经是 HTML 的原样保留（Anki 的字段基本都是 HTML 片段） */
export function toHtml(value: string): string {
  const s = (value ?? '').trim()
  if (!s) return ''
  if (/[<>]/.test(s)) return s
  return `<p>${escapeHtml(s).replace(/\r?\n/g, '<br>')}</p>`
}

/**
 * Anki 的挖空语法 {{c1::答案}} / {{c1::答案::提示}} → HomeCards 的 {{答案}}。
 * 提示串 HomeCards 没有对应展示位，直接丢掉（正文里答案本身还在）。
 */
export function normalizeCloze(text: string): string {
  return text.replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g, (_m, body: string) => `{{${body}}}`)
}

/** 逐字段改写媒体引用，并挑出第一个音频当自动播放 */
function rewriteField(
  html: string,
  assetOf: (name: string) => string | undefined,
  audioSlot: { first: string | null },
  images: string[],
): string {
  if (!html) return ''
  let out = html
  // 音频：[sound:xxx] 第一个转成「复习时自动播放」，其余的留成播放器
  out = out.replace(SOUND_RE, (_m, rawName: string) => {
    const name = rawName.trim()
    if (!name || REMOTE_RE.test(name)) return ''
    const path = assetOf(name)
    if (!path) return `<span class="anki-missing">[音频缺失：${escapeHtml(name)}]</span>`
    if (!audioSlot.first) { audioSlot.first = path; return '' }
    return `<audio controls preload="none" src="${path}"></audio>`
  })
  // 图片
  out = out.replace(IMG_RE, (m, head: string, quote: string, rawSrc: string) => {
    const src = rawSrc.trim()
    if (!src) return m
    if (REMOTE_RE.test(src)) return m
    const path = assetOf(src)
    if (!path) return `${head}${quote}${quote} alt="[图片缺失：${escapeHtml(src)}]"`
    if (!images.includes(path)) images.push(path)
    return `${head}${quote}${path}${quote}`
  })
  // 抠掉音频标记后常留一行空 <br>，看着像漏了一行
  out = out.replace(/^(\s*<br\s*\/?>)+/i, '').replace(/(<br\s*\/?>\s*)+$/i, '')
  return out.trim()
}

function fnv1a(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

/** 分区 id 由牌组全名派生：同名牌组多次导入永远指向同一个节点 */
export function ankiNodeId(fullPath: string): string {
  return `an${fnv1a(fullPath)}`
}

/** 由牌组全名集合长出分区树（父链自动补齐，A::B::C → A / B / C） */
export function buildAnkiTree(decks: string[]): { nodes: TreeNode[]; idOf: Map<string, string>; roots: string[] } {
  const idOf = new Map<string, string>()
  const nodes: TreeNode[] = []
  const seen = new Set<string>()
  const roots: string[] = []
  const order = new Map<string, number>()
  for (const deck of decks) {
    const parts = deck.split('::').map((p) => p.trim()).filter(Boolean)
    let path = ''
    parts.forEach((name, depth) => {
      path = path ? `${path}::${name}` : name
      if (seen.has(path)) return
      seen.add(path)
      const id = ankiNodeId(path)
      const parentPath = depth === 0 ? null : path.split('::').slice(0, -1).join('::')
      const parent = parentPath ? idOf.get(parentPath) ?? null : null
      if (depth === 0) roots.push(id)
      const n = order.get(parent ?? '') ?? 0
      order.set(parent ?? '', n + 1)
      nodes.push({ id, parent, name, order: n })
      idOf.set(path, id)
    })
  }
  return { nodes, idOf, roots }
}

/**
 * 把笔记列表转成一个 .homecards 包结构。
 * 卡片 id 用 `ak<noteId>`：重复导入同一批 Anki 笔记时，id 天然撞上 → 走「跳过/覆盖」，不会长出重复卡。
 */
export async function buildAnkiImport(
  setting: AnkiSetting, notes: AnkiNote[], opts: AnkiBuildOptions,
): Promise<AnkiBuildResult> {
  const now = new Date().toISOString()
  const decks = [...new Set(notes.map((n) => n.deck).filter(Boolean))]
  const { nodes, idOf, roots } = buildAnkiTree(decks)

  const refs = new Set<string>()
  for (const n of notes) for (const v of Object.values(n.fields)) collectMediaRefs(v, refs)

  const media = new Map<string, Uint8Array>()
  const missing: string[] = []
  if (opts.includeMedia && refs.size) {
    const list = [...refs]
    let done = 0
    const withLimit = 4
    let cursor = 0
    const worker = async () => {
      while (cursor < list.length) {
        const name = list[cursor++]
        try {
          const bytes = await ankiMediaBytes(setting, name)
          if (bytes) media.set(mediaAssetPath(name), bytes)
          else missing.push(name)
        } catch {
          missing.push(name)
        }
        done++
        if (done % 10 === 0 || done === list.length) opts.onProgress?.(`下载媒体 ${done}/${list.length}`)
      }
    }
    await Promise.all(Array.from({ length: Math.min(withLimit, list.length) }, worker))
  } else if (refs.size) {
    missing.push(...refs)
  }

  const assetOf = (name: string): string | undefined => {
    if (!opts.includeMedia) return mediaAssetPath(name)   // 不含媒体也保留引用，用户以后可从包外补
    const p = mediaAssetPath(name)
    return media.has(p) ? p : undefined
  }

  const cards: Card[] = []
  let skipped = 0
  for (const n of notes) {
    const map = opts.mapping[n.model]
    if (!map || !map.front) { skipped++; continue }
    const audioSlot: { first: string | null } = { first: null }
    const images: string[] = []
    const isCloze = map.type === 'cloze'
    let front = toHtml(n.fields[map.front] ?? '')
    let back = map.back ? toHtml(n.fields[map.back] ?? '') : ''
    if (isCloze) front = normalizeCloze(front)
    front = rewriteField(front, assetOf, audioSlot, images)
    back = rewriteField(back, assetOf, audioSlot, images)
    if (!front.trim()) { skipped++; continue }
    const card: Card = {
      id: `ak${n.id}`,
      type: map.type || 'standard',
      partition: idOf.get(n.deck) ?? null,
      favorite: false,
      inReview: true,
      front,
      back,
      remark: '',
      images,
      tags: [...n.tags, 'anki'].filter((t, i, a) => t && a.indexOf(t) === i),
      sched: defaultSched(todayStr()),
      created: now,
      updated: now,
      updatedBy: 'anki',
    }
    if (audioSlot.first) card.transform = { audio: audioSlot.first }
    cards.push(card)
  }

  const manifest: PackManifest = {
    format: 'homecards', version: 1, origin: 'external', created: now,
    roots, nodeCount: nodes.length, cardCount: cards.length, assetCount: media.size,
    include: { includeAssets: opts.includeMedia, includePresets: true, includeProgress: false },
  }
  const tree: Tree = { version: 1, nodes }
  const noteTypes: NoteTypes | undefined = undefined
  const parsed: ParsedImport = {
    kind: 'pack', manifest, tree, cards, assets: media, noteTypes,
  }
  return { parsed, missing, noteCount: notes.length, skipped }
}

/**
 * 给界面的默认字段猜测：Anki 的常见模型基本就是 Front/Back；
 * 挖空模型用 Text/Text2，牌型直接定成 cloze。
 */
export function guessAnkiMap(model: string, fieldNames: string[]): AnkiFieldMap {
  const lower = (s: string) => s.toLowerCase()
  const find = (...cands: string[]) =>
    fieldNames.find((f) => cands.some((c) => lower(f) === c)) ??
    fieldNames.find((f) => cands.some((c) => lower(f).includes(c))) ?? ''
  if (/cloze/i.test(model) || fieldNames.some((f) => /^(text|text2)$/i.test(f))) {
    const text = find('text', 'front', '正面')
    return { front: text || fieldNames[0] || '', back: find('back extra', 'extra', '背面'), type: 'cloze' }
  }
  if (/image occlusion/i.test(model)) {
    return { front: find('header', 'image'), back: find('back extra', 'comments'), type: 'front_only' }
  }
  return {
    front: find('front', 'question', '正面', '问题', '汉字', 'word', '单词') || fieldNames[0] || '',
    back: find('back', 'answer', '背面', '答案', '释义', '拼音') || fieldNames[1] || '',
    type: 'standard',
  }
}
