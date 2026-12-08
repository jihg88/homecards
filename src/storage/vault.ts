// vault 读写助手：初始化、加载、保存
import type { Card, NoteTypes, ReviewLog, Settings, Tree } from '../core/model'
import { DEFAULT_AI, DEFAULT_ANKI_SETTING, DEFAULT_AUTO_SWAP, DEFAULT_CLIPS, DEFAULT_FUN, DEFAULT_QUIZ, DEFAULT_SETTINGS, defaultSched } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'
import {
  appendUserReview, dropUserCardState, loadUserReviewLogs, loadUserStates, migrateDefaultUser, saveUserCardState,
} from './users'
import { isConflictName } from './conflicts'

export const DEFAULT_TREE: Tree = {
  version: 1,
  nodes: [
    { id: 'n1', parent: null, name: '小学', order: 0 },
    { id: 'n2', parent: 'n1', name: '数学', order: 0 },
    { id: 'n3', parent: 'n2', name: '六年级下-分数除法', order: 0 },
    { id: 'n4', parent: 'n1', name: '语文', order: 1 },
  ],
}

export const DEFAULT_NOTE_TYPES: NoteTypes = {
  types: [
    { id: 'standard', name: '标准正反面', fields: ['front', 'back', 'remark'] },
    { id: 'word', name: '英语单词/短语', fields: ['front', 'back', 'remark'], word: true },
    { id: 'front_only', name: '仅正面', fields: ['front', 'remark'] },
    { id: 'doodle', name: '涂鸦挖空', fields: ['front', 'back', 'remark'], doodle: true },
    { id: 'cloze', name: '文字挖空', fields: ['front', 'remark'] },
    { id: 'recite', name: '全文背诵', fields: ['front', 'remark'] },
  ],
}

/** 旧牌组类型迁移：问答→标准正反面，空白自由→仅正面 */
export const LEGACY_TYPE_MAP: Record<string, string> = { qa: 'standard', blank: 'front_only' }

const SAMPLE_CARDS: Card[] = [
  {
    id: 'c-demo1', type: 'standard', partition: 'n3', favorite: true, inReview: true,
    front: '<p>甲数是乙数的 3/4，乙数是 24，甲数是多少？</p>',
    back: '<p>24 × 3/4 = <strong>18</strong></p>',
    remark: '<ul><li>易错点：单位“1”找错</li></ul>',
    images: [], sched: { ease: 2.5, interval: 0, due: '2020-01-01', reps: 0, lapses: 0, lastReviewed: null },
    updated: '2026-12-03T00:00:00Z', updatedBy: 'SAMPLE',
  },
  {
    id: 'c-demo2', type: 'qa', partition: 'n3', favorite: true, inReview: true,
    front: '<p>分数除法的计算法则是什么？</p>',
    back: '<p>除以一个不为零的数，等于乘这个数的<strong>倒数</strong>。</p>',
    remark: '', images: [],
    sched: { ease: 2.5, interval: 0, due: '2020-01-01', reps: 0, lapses: 0, lastReviewed: null },
    updated: '2026-12-03T00:00:00Z', updatedBy: 'SAMPLE',
  },
  {
    id: 'c-demo3', type: 'standard', partition: 'n4', favorite: false, inReview: false,
    front: '<p>“床前明月光”的下一句是？</p>',
    back: '<p>疑是地上霜。</p>', remark: '', images: [],
    sched: { ease: 2.5, interval: 0, due: '2026-12-03', reps: 0, lapses: 0, lastReviewed: null },
    updated: '2026-12-03T00:00:00Z', updatedBy: 'SAMPLE',
  },
]

export async function ensureVault(storage: VaultStorage, root: string): Promise<void> {
  // 快路径：初始化完成后每次加载都省掉 8 次 exists 桥接往返（手机上每条往返都是百毫秒级开销）
  if (await storage.exists(join(root, 'initialized.flag'))) {
    if (await storage.exists(join(root, 'tree.json'))) return
  }
  if (!(await storage.exists(join(root, 'tree.json')))) {
    await storage.write(join(root, 'tree.json'), JSON.stringify(DEFAULT_TREE, null, 2))
  }
  if (!(await storage.exists(join(root, 'note-types.json')))) {
    await storage.write(join(root, 'note-types.json'), JSON.stringify(DEFAULT_NOTE_TYPES, null, 2))
  }
  if (!(await storage.exists(join(root, 'settings.json')))) {
    await storage.write(join(root, 'settings.json'), JSON.stringify(DEFAULT_SETTINGS, null, 2))
  }
  for (const dir of ['cards', 'assets', 'reviews', 'sync']) {
    // 目录由首次写入自动创建；这里确保父目录存在即可
    if (!(await storage.exists(join(root, dir, '.keep')))) {
      await storage.write(join(root, dir, '.keep'), '')
    }
  }
  // 仅在全新库写入一次示例卡片；用标记文件避免删光后被重新塞回
  if (!(await storage.exists(join(root, 'initialized.flag')))) {
    const names = await storage.list(join(root, 'cards'))
    if (!names.some((n) => n.endsWith('.json') && !isConflictName(n))) {
      for (const card of SAMPLE_CARDS) {
        await storage.write(join(root, 'cards', `${card.id}.json`), JSON.stringify(card, null, 2))
      }
    }
    await storage.write(join(root, 'initialized.flag'), new Date().toISOString())
  }
}

export interface VaultData {
  tree: Tree
  noteTypes: NoteTypes
  cards: Card[]
  settings: Settings
  /** 解析失败 / 被同步写坏而读不出来的卡片文件名（界面上提示，不静默丢弃） */
  broken: string[]
}

export async function loadVault(storage: VaultStorage, root: string, userId = 'u-default'): Promise<VaultData> {
  await ensureVault(storage, root)
  const tree = JSON.parse(await storage.read(join(root, 'tree.json'))) as Tree
  const noteTypesRaw = JSON.parse(await storage.read(join(root, 'note-types.json'))) as NoteTypes
  // 迁移：去掉重复的「问答」「空白自由」，标准题改名「标准正反面」，并补齐新增类型
  const cleaned = noteTypesRaw.types
    .filter((t) => !LEGACY_TYPE_MAP[t.id])
    .map((t) => (t.id === 'standard' ? { ...t, name: '标准正反面' } : t))
  const noteTypes: NoteTypes = {
    ...noteTypesRaw,
    types: [
      ...cleaned,
      ...DEFAULT_NOTE_TYPES.types.filter((t) => !cleaned.some((x) => x.id === t.id)),
    ],
  }
  const names = await storage.list(join(root, 'cards'))
  // 跳过 Syncthing 冲突副本：它们与正式卡片同 id，读进来会变成重复卡片
  const paths = names
    .filter((n) => n.endsWith('.json') && !isConflictName(n))
    .map((n) => join(root, 'cards', n))
  // 整目录批量读：手机桥接按文件往返，300 多张卡逐个读要好几秒
  const raw = storage.readMany
    ? await storage.readMany(paths)
    : Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await storage.read(p)] as const)))
  const cards: Card[] = []
  const broken: string[] = []
  for (const p of paths) {
    const text = raw[p]
    if (text == null) { broken.push(p.split('/').pop() ?? p); continue }
    try {
      const parsed = JSON.parse(text) as Card
      if (!parsed || !parsed.id) throw new Error('缺少 id')
      cards.push(parsed)
    } catch {
      // 半截 JSON（同步扫描撞上写入）或人工改坏的卡片：记下来给界面提示
      broken.push(p.split('/').pop() ?? p)
    }
  }
  // 旧数据迁移：无 inReview 字段时按原 favorite 推断；无 tags 时补空数组；旧牌型映射
  const compat = cards.map((c) => ({
    ...c,
    type: LEGACY_TYPE_MAP[c.type] ?? c.type,
    inReview: typeof c.inReview === 'boolean' ? c.inReview : c.favorite,
    tags: Array.isArray(c.tags) ? c.tags : [],
  }))
  // 默认用户首次使用时，把卡片里原有的收藏/背诵/调度状态迁进个人状态文件
  if (userId === 'u-default') await migrateDefaultUser(storage, root, compat)
  // 套用当前用户的个人状态。
  // 没有记录的卡：默认用户沿用卡片文件里的状态（兼容旧数据）；其他用户一律按「未学习」处理 ——
  // 卡片文件里的 sched 是上一次保存它的那个人的进度，新用户直接继承会出现「刚订阅就一堆到期复习」。
  const states = await loadUserStates(storage, root, userId)
  const migrated = compat.map((c) => {
    const s = states[c.id]
    if (s) return { ...c, favorite: s.favorite, inReview: s.inReview, sched: s.sched }
    return userId === 'u-default' ? c : { ...c, favorite: false, inReview: false, sched: defaultSched() }
  })
  migrated.sort((a, b) => (a.updated ?? '').localeCompare(b.updated ?? ''))
  return { tree, noteTypes, cards: migrated, settings: await loadSettings(storage, root), broken }
}

export async function saveCard(storage: VaultStorage, root: string, card: Card, deviceId: string, userId = 'u-default'): Promise<Card> {
  const next: Card = { ...card, updated: new Date().toISOString(), updatedBy: deviceId }
  // 卡片文件保留一份状态作为基准（兼容旧版/其他设备），运行时以用户状态为准。
  // 不缩进：7000 张卡时 pretty-print 会白白多出 2~3 倍体积（桥上传输、Syncthing 重传都吃亏）
  await storage.write(join(root, 'cards', `${next.id}.json`), JSON.stringify(next))
  await saveUserCardState(storage, root, userId, next, deviceId)
  return next
}

export async function deleteCard(
  storage: VaultStorage, root: string, id: string, userId = 'u-default', deviceId = 'unknown',
): Promise<void> {
  await storage.remove(join(root, 'cards', `${id}.json`))
  await dropUserCardState(storage, root, userId, id, deviceId)
}

export async function saveTree(storage: VaultStorage, root: string, tree: Tree, deviceId: string): Promise<void> {
  await storage.write(join(root, 'tree.json'), JSON.stringify({ ...tree, updated: new Date().toISOString(), updatedBy: deviceId }, null, 2))
}

export async function appendReview(storage: VaultStorage, root: string, deviceId: string, log: ReviewLog, userId = 'u-default'): Promise<void> {
  // 同时写全局日志（兼容旧统计）与用户独立日志
  await storage.append(join(root, 'reviews', `${deviceId}.jsonl`), JSON.stringify(log))
  await appendUserReview(storage, root, userId, deviceId, log)
}

/**
 * 资源（图片/音频）data URL 缓存。
 * 手机上每读一个二进制都要走一次 JSBridge + base64 编码，全库资源重读一次就是好几秒；
 * 资源文件名带时间戳+随机串、写完即不变，因此按 路径 缓存是安全的。
 * 但卡库会越攒越大（7000 个单词音频 + 几百张题图），缓存必须有上限，
 * 否则 WebView 的 JS 堆会被 base64 撑爆 —— 超了按"最久未用"淘汰。
 */
const assetCache = new Map<string, string>()
const ASSET_CACHE_MAX = 48 * 1024 * 1024   // 约 48 MB（base64 后的字符数）
let assetCacheBytes = 0

function cacheGet(key: string): string | undefined {
  const v = assetCache.get(key)
  if (v === undefined) return undefined
  // 命中后移到队尾，实现 LRU
  assetCache.delete(key)
  assetCache.set(key, v)
  return v
}

function cacheSet(key: string, url: string): void {
  if (assetCache.has(key)) {
    const old = assetCache.get(key)!.length
    assetCache.delete(key)
    assetCacheBytes -= old
  }
  assetCache.set(key, url)
  assetCacheBytes += url.length
  while (assetCacheBytes > ASSET_CACHE_MAX && assetCache.size > 1) {
    const oldest = assetCache.keys().next().value as string
    assetCacheBytes -= assetCache.get(oldest)!.length
    assetCache.delete(oldest)
  }
}

/** 清空缓存：资源被覆盖写（极少见）或切换知识库时调用 */
export function clearAssetCache(root?: string): void {
  if (!root) { assetCache.clear(); assetCacheBytes = 0; return }
  const prefix = `${root}|`
  for (const k of [...assetCache.keys()]) {
    if (!k.startsWith(prefix)) continue
    assetCacheBytes -= assetCache.get(k)!.length
    assetCache.delete(k)
  }
}

/** 一张卡引用到的所有本地资源路径（含涂鸦遮罩与发音音频） */
export function assetPathsOf(c: Card): string[] {
  const out: string[] = []
  for (const p of c.images ?? []) out.push(p)
  for (const p of Object.values(c.doodleMasks ?? {})) out.push(p)
  const audio = c.transform?.audio
  if (audio && !/^https?:/i.test(audio)) out.push(audio)
  return out
}

export async function loadAssetUrls(storage: VaultStorage, root: string, cards: Card[]): Promise<Record<string, string>> {
  const paths = new Set<string>()
  for (const c of cards) for (const p of assetPathsOf(c)) paths.add(p)
  const out: Record<string, string> = {}
  const todo: string[] = []
  for (const p of paths) {
    const hit = cacheGet(`${root}|${p}`)
    if (hit) out[p] = hit
    else todo.push(p)
  }
  // 首次加载才有真实 IO：并发读，别再一个一个排队
  await Promise.all(todo.map(async (p) => {
    try {
      const b64 = await storage.readBinary(join(root, p))
      const url = `${mimeOf(p)};base64,${b64}`
      cacheSet(`${root}|${p}`, url)
      out[p] = url
    } catch {
      // 资源缺失时跳过
    }
  }))
  return out
}

/** 按扩展名推断 data URL 的 MIME（图片/音频） */
export function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'mp3') return 'data:audio/mpeg'
  if (ext === 'ogg') return 'data:audio/ogg'
  if (ext === 'wav') return 'data:audio/wav'
  if (ext === 'm4a') return 'data:audio/mp4'
  if (ext === 'png') return 'data:image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'data:image/jpeg'
  return 'data:image/webp'
}

/** 音频资源解析：本地资产转 data URL，远程 URL 原样返回 */
export function resolveAudio(audio: string | undefined, assetUrls: Record<string, string>): string | null {
  if (!audio) return null
  if (/^https?:/i.test(audio)) return audio
  return assetUrls[audio] ?? null
}

export function resolveHtml(html: string, assetUrls: Record<string, string>): string {
  return html.replace(/src="(assets\/[^"]+)"/g, (_m, p: string) => {
    const url = assetUrls[p]
    return url ? `src="${url}"` : `src=""`
  })
}

export async function loadSettings(storage: VaultStorage, root: string): Promise<Settings> {
  try {
    const raw = JSON.parse(await storage.read(join(root, 'settings.json'))) as Partial<Settings>
    // autoSwap 是后加字段，旧库可能缺失或字段不全，逐项补默认
    const quiz = { ...DEFAULT_QUIZ, ...(raw.quiz ?? {}) }
    // 0.5.2：新学快测改为固定 4 轮。旧库里存的是老默认 3，静默升级到 4；
    // 用户若自己改成别的值（含再次改成 3 以上）则不再动。
    if (quiz.passTarget === 3) quiz.passTarget = 4
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      quiz,
      fun: { ...DEFAULT_FUN, ...(raw.fun ?? {}) },
      ai: { ...DEFAULT_AI, ...(raw.ai ?? {}) },
      anki: { ...DEFAULT_ANKI_SETTING, ...(raw.anki ?? {}) },
      clips: { ...DEFAULT_CLIPS, ...(raw.clips ?? {}) },
      autoSwap: { ...DEFAULT_AUTO_SWAP, ...(raw.autoSwap ?? {}) },
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(storage: VaultStorage, root: string, settings: Settings): Promise<void> {
  await storage.write(join(root, 'settings.json'), JSON.stringify(settings, null, 2))
}

/** 汇总所有设备的追加式复习日志，供全局统计 */
export async function loadReviewLogs(storage: VaultStorage, root: string, userId = 'u-default'): Promise<ReviewLog[]> {
  return loadUserReviewLogs(storage, root, userId)
}

/** 兼容旧版：读取全局 reviews 目录下所有日志 */
export async function loadAllReviewLogs(storage: VaultStorage, root: string): Promise<ReviewLog[]> {
  const names = await storage.list(join(root, 'reviews'))
  const logs: ReviewLog[] = []
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue
    try {
      const text = await storage.read(join(root, 'reviews', n))
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try { logs.push(JSON.parse(line) as ReviewLog) } catch { /* 跳过坏行 */ }
      }
    } catch { /* 跳过坏文件 */ }
  }
  return logs
}
