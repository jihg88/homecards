// 牌组包：导出/导入的纯数据层。
// .homecards = 免压缩 ZIP；CSV/JSON = 简单字段映射导入。
// 所有写盘都只走 VaultStorage，不碰 UI 状态；调用方导入完再 reload。
import type { Card, DeckOption, NoteTypes, Sched, Tree, TreeNode } from '../core/model'
import { defaultDeckOption, defaultSched, todayStr, uid } from '../core/model'
import { plainText } from '../core/quiz'
import { bytesOf, fromBase64, textOf, unzipFiles, zipFiles, type ZipFile } from '../core/zip'
import { join, type VaultStorage } from './VaultStorage'
import { assetPathsOf, saveTree } from './vault'
import { makeSharedDefault, applySharedDefaults, applyImportedDeckConfig, sharedPresetId, type DeckDefaults, type DeckStateFile, type LimitsOverride } from './decks'
import { saveUserCardState } from './users'

export interface ExportOptions {
  rootIds: string[]
  includeAssets: boolean
  includePresets: boolean
  includeProgress: boolean
  userId: string
  deviceId: string
}

export interface PackManifest {
  format: 'homecards'
  version: 1
  created: string
  roots: string[]
  nodeCount: number
  cardCount: number
  assetCount: number
  /**
   * 包来源。app = 本应用导出的自有牌组，导入时按分区还原「分区默认学习方案」；
   * 缺省/旧包 = 外部牌组（CSV/Anki 风格），导入时整棵子树共用一个方案。
   */
  origin?: 'app' | 'external'
  include: Pick<ExportOptions, 'includeAssets' | 'includePresets' | 'includeProgress'>
}

/** 包里的「当前用户配置」（deck-options.json），导入时按新分区 id 还原 */
export interface ImportedDeckConfig {
  presets?: Record<string, DeckOption>
  deckPreset?: Record<string, string>
  deckLimits?: Record<string, LimitsOverride>
  pausedDecks?: string[]
}

export interface PackData {
  tree: Tree
  noteTypes: NoteTypes
  cards: Card[]
  deckState: DeckStateFile
  deckDefaults: DeckDefaults
}

function assetZipName(p: string): string {
  return p.startsWith('assets/') ? p : `assets/${p}`
}

function descendantsOfIds(tree: Tree, roots: string[]): Set<string> {
  const out = new Set<string>(roots)
  let changed = true
  while (changed) {
    changed = false
    for (const n of tree.nodes) {
      if (n.parent && out.has(n.parent) && !out.has(n.id)) { out.add(n.id); changed = true }
    }
  }
  return out
}

/** 保留从根到选中分区的父链（只作结构占位，父链上的卡片不导出） */
function ancestorIds(tree: Tree, ids: Set<string>): Set<string> {
  const out = new Set(ids)
  const byId = new Map(tree.nodes.map((n) => [n.id, n]))
  for (const id of ids) {
    let cur = byId.get(id)?.parent ?? null
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) {
      guard.add(cur)
      out.add(cur)
      cur = byId.get(cur)?.parent ?? null
    }
  }
  return out
}

export async function buildPack(storage: VaultStorage, root: string, data: PackData, opts: ExportOptions): Promise<Uint8Array> {
  const own = descendantsOfIds(data.tree, opts.rootIds)
  const includedIds = ancestorIds(data.tree, own)
  const nodes = data.tree.nodes.filter((n) => includedIds.has(n.id))
  const cards = data.cards.filter((c) => c.partition && own.has(c.partition))
  const entries: ZipFile[] = []

  const manifest: PackManifest = {
    format: 'homecards', version: 1, origin: 'app', created: new Date().toISOString(),
    roots: opts.rootIds, nodeCount: own.size, cardCount: cards.length, assetCount: 0,
    include: {
      includeAssets: opts.includeAssets,
      includePresets: opts.includePresets,
      includeProgress: opts.includeProgress,
    },
  }

  entries.push({ name: 'manifest.json', data: bytesOf(JSON.stringify(manifest, null, 2)) })
  entries.push({ name: 'tree.json', data: bytesOf(JSON.stringify({ version: data.tree.version, nodes } as Tree, null, 2)) })
  entries.push({ name: 'note-types.json', data: bytesOf(JSON.stringify(data.noteTypes, null, 2)) })

  for (const c of cards) entries.push({ name: `cards/${c.id}.json`, data: bytesOf(JSON.stringify(c)) })

  if (opts.includeAssets) {
    const paths = new Set<string>()
    for (const c of cards) for (const p of assetPathsOf(c)) paths.add(p)
    let count = 0
    for (const p of paths) {
      try {
        const b64 = await storage.readBinary(join(root, p))
        entries.push({ name: assetZipName(p), data: fromBase64(b64) })
        count++
      } catch { /* 缺图/缺音频就跳过，不让整包失败 */ }
    }
    manifest.assetCount = count
    entries[0] = { name: 'manifest.json', data: bytesOf(JSON.stringify(manifest, null, 2)) }
  }

  if (opts.includePresets) {
    const bound = new Set(own)
    // 知识库级「分区默认」：只带这次导出的子树，避免把别人分区的配置也塞进包里
    const sharedPresets: Record<string, DeckOption> = {}
    const sharedDefaults: Record<string, string> = {}
    for (const [nodeId, pid] of Object.entries(data.deckDefaults.defaults)) {
      if (!bound.has(nodeId) || !pid) continue
      sharedDefaults[nodeId] = pid
      const p = data.deckDefaults.presets[pid]
      if (p) sharedPresets[pid] = p
    }
    entries.push({
      name: 'deck-presets.json',
      data: bytesOf(JSON.stringify({ version: 1, presets: sharedPresets, defaults: sharedDefaults }, null, 2)),
    })

    // 当前用户在这个子树里的个人绑定与额度覆盖（优先级高于分区默认）
    const userPresets: Record<string, DeckOption> = {}
    const userDeckPreset: Record<string, string> = {}
    for (const [nodeId, pid] of Object.entries(data.deckState.deckPreset)) {
      if (!bound.has(nodeId) || !pid) continue
      userDeckPreset[nodeId] = pid
      const p = data.deckState.presets[pid]
      if (p) userPresets[pid] = p
    }
    const deckLimits: Record<string, LimitsOverride> = {}
    for (const [nodeId, lim] of Object.entries(data.deckState.deckLimits)) {
      if (bound.has(nodeId)) deckLimits[nodeId] = lim
    }
    entries.push({
      name: 'deck-options.json',
      data: bytesOf(JSON.stringify({
        presets: userPresets,
        deckPreset: userDeckPreset,
        deckLimits,
        pausedDecks: data.deckState.pausedDecks.filter((id) => bound.has(id)),
      }, null, 2)),
    })
  }

  if (opts.includeProgress) {
    const progress: Record<string, { favorite: boolean; inReview: boolean; sched: Sched }> = {}
    for (const c of cards) progress[c.id] = { favorite: c.favorite, inReview: c.inReview, sched: c.sched }
    entries.push({ name: `progress/${opts.userId}.json`, data: bytesOf(JSON.stringify({ userId: opts.userId, cards: progress }, null, 2)) })
  }

  return zipFiles(entries)
}

// —— 解析 ——

export type ParsedImport =
  | { kind: 'pack'; manifest: PackManifest; tree: Tree; noteTypes?: NoteTypes; cards: Card[]; assets: Map<string, Uint8Array>; presets?: DeckDefaults; deckOptions?: ImportedDeckConfig; progress?: Record<string, { favorite: boolean; inReview: boolean; sched: Sched }> }
  | { kind: 'table'; headers: string[]; rows: Record<string, string>[] }

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',' || ch === '\t') { row.push(field); field = ''; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
      continue
    }
    field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((v) => v.trim()))
}

export function parseImported(_name: string, bytes: Uint8Array): ParsedImport {
  const text = textOf(bytes)
  const lower = _name.toLowerCase()
  if (lower.endsWith('.json')) {
    const obj = JSON.parse(text) as unknown
    const rows = Array.isArray(obj) ? obj : (obj as { cards?: unknown[] }).cards
    if (!Array.isArray(rows)) throw new Error('JSON 需要是对象数组')
    const headers = new Set<string>()
    const list = rows.map((r) => {
      const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(o)) {
        headers.add(k)
        out[k] = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
      }
      return out
    })
    return { kind: 'table', headers: [...headers], rows: list }
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const table = parseCsv(text)
    if (table.length < 2) throw new Error('CSV 至少要有表头和一行数据')
    const headers = table[0].map((h) => h.trim())
    const rows = table.slice(1).map((r) => {
      const o: Record<string, string> = {}
      headers.forEach((h, i) => { o[h] = (r[i] ?? '').trim() })
      return o
    })
    return { kind: 'table', headers, rows }
  }

  const files = unzipFiles(bytes)
  const raw = files.get('manifest.json')
  if (!raw) throw new Error('包里缺少 manifest.json')
  const manifest = JSON.parse(textOf(raw)) as PackManifest
  if (manifest.format !== 'homecards' || manifest.version !== 1) throw new Error('不是本版本支持的 .homecards 包')
  const tree = JSON.parse(textOf(files.get('tree.json'))) as Tree
  const cards: Card[] = []
  for (const [name, data] of files) {
    if (name.startsWith('cards/') && name.endsWith('.json')) {
      const c = JSON.parse(textOf(data)) as Card
      if (c?.id) cards.push(c)
    }
  }
  const progressFile = [...files.keys()].find((n) => n.startsWith('progress/') && n.endsWith('.json'))
  return {
    kind: 'pack', manifest, tree,
    noteTypes: files.has('note-types.json') ? JSON.parse(textOf(files.get('note-types.json'))) as NoteTypes : undefined,
    cards,
    assets: new Map([...files].filter(([n]) => n.startsWith('assets/')).map(([n, d]) => [n, d])),
    presets: files.has('deck-presets.json') ? JSON.parse(textOf(files.get('deck-presets.json'))) as DeckDefaults : undefined,
    deckOptions: files.has('deck-options.json') ? JSON.parse(textOf(files.get('deck-options.json'))) as ImportedDeckConfig : undefined,
    progress: progressFile ? (JSON.parse(textOf(files.get(progressFile))) as { cards: Record<string, { favorite: boolean; inReview: boolean; sched: Sched }> }).cards : undefined,
  }
}

// —— 写入 ——

export interface ImportOptions {
  targetParent: string | null
  duplicate: 'merge' | 'overwrite' | 'skip'
  includeAssets: boolean
  includeProgress: boolean
  /** 表格字段映射：标准字段 -> 源文件列 */
  map?: Record<string, string>
  cardType?: string
  deviceId: string
  userId: string
}

export interface ImportResult {
  added: number
  skipped: number
  overwritten: number
  assets: number
  nodes: number
  messages: string[]
}

function html(value: string): string {
  const v = (value ?? '').trim()
  if (!v) return ''
  return /[<>]/.test(v) ? v : `<p>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`
}

export async function applyImport(
  storage: VaultStorage, root: string, parsed: ParsedImport, opts: ImportOptions,
  ctx: { tree: Tree; cards: Card[]; deckDefaults?: DeckDefaults; deckState?: DeckStateFile },
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, skipped: 0, overwritten: 0, assets: 0, nodes: 0, messages: [] }
  const existingIds = new Set(ctx.cards.map((c) => c.id))
  const existingNodes = new Map(ctx.tree.nodes.map((n) => [n.id, n]))

  if (parsed.kind === 'table') {
    const map = opts.map ?? {}
    const type = opts.cardType || 'standard'
    const seen = new Set<string>()
    for (const row of parsed.rows) {
      const front = html(row[map.front ?? ''] ?? '')
      const back = html(row[map.back ?? ''] ?? '')
      if (!front) { result.skipped++; continue }
      const key = `${plainText(front)}||${plainText(back)}`
      if (seen.has(key) || ctx.cards.some((c) => plainText(c.front) === plainText(front) && plainText(c.back) === plainText(back))) {
        if (opts.duplicate !== 'skip') {
          const dup = ctx.cards.find((c) => plainText(c.front) === plainText(front) && plainText(c.back) === plainText(back))
          if (dup && opts.duplicate === 'overwrite') {
            await storage.write(join(root, 'cards', `${dup.id}.json`), JSON.stringify({ ...dup, front, back }))
            result.overwritten++
            continue
          }
        }
        result.skipped++
        continue
      }
      seen.add(key)
      const now = new Date().toISOString()
      const card: Card = {
        id: uid('c'), type, partition: opts.targetParent, favorite: false, inReview: true,
        front, back,
        remark: html(row[map.remark ?? ''] ?? ''),
        images: [], tags: (row[map.tags ?? ''] ?? '').split(/[,，;；]/).map((s) => s.trim()).filter(Boolean),
        sched: defaultSched(todayStr()), created: now, updated: now, updatedBy: opts.deviceId,
      }
      await storage.write(join(root, 'cards', `${card.id}.json`), JSON.stringify(card))
      existingIds.add(card.id)
      result.added++
    }
    return result
  }

  // —— .homecards 包 ——
  const packNodes = parsed.tree.nodes ?? []
  const rootIds = (parsed.manifest.roots ?? []).filter((id) => packNodes.some((n) => n.id === id))
  // 同名同父的分区视为同一个：重复导入同一包不该再长出一棵空树。
  const existingByKey = new Map<string, string>()
  for (const n of ctx.tree.nodes) existingByKey.set(`${n.parent ?? ''}|${n.name}`, n.id)
  const idMap = new Map<string, string>()
  const newNodes: TreeNode[] = []
  for (const n of packNodes) {
    const isRoot = rootIds.includes(n.id)
    const parent = isRoot ? opts.targetParent : (n.parent ? idMap.get(n.parent) ?? opts.targetParent : opts.targetParent)
    const key = `${parent ?? ''}|${n.name}`
    const sameId = existingNodes.get(n.id)
    // 复用顺序：同父同名 → 同一个分区；否则 id 相同且名字一致也视为同一个（包里的根节点可能挂在别的父级下）。
    // 只有 id 撞车但名字不同时，才生成新 id，避免把两张不同的分区合成一个。
    const reuse = existingByKey.get(key) ?? (sameId && sameId.name === n.name ? n.id : undefined)
    const mapped = reuse ?? (sameId ? uid('n') : n.id)
    idMap.set(n.id, mapped)
    if (!reuse) {
      existingByKey.set(key, mapped)
      newNodes.push({ ...n, id: mapped, parent: parent ?? null })
    }
  }
  const maxOrder = Math.max(0, ...ctx.tree.nodes.map((n) => n.order ?? 0))
  newNodes.forEach((n, i) => { n.order = maxOrder + 1 + i })
  // 没有任何新分区时不要重写 tree.json：重复导入会造成无谓的文件变更，Syncthing 又要传一遍
  if (newNodes.length) {
    const tree: Tree = { version: ctx.tree.version, nodes: [...ctx.tree.nodes, ...newNodes] }
    await saveTree(storage, root, tree, opts.deviceId)
  }
  result.nodes = newNodes.length

  for (const c of parsed.cards) {
    const id = c.id
    const partition = c.partition ? idMap.get(c.partition) ?? c.partition : opts.targetParent
    const next: Card = { ...c, id, partition, updatedBy: opts.deviceId }
    if (existingIds.has(id)) {
      if (opts.duplicate === 'skip') { result.skipped++; continue }
      if (opts.duplicate === 'merge') {
        const old = ctx.cards.find((x) => x.id === id)
        next.front = old?.front || next.front
        next.back = old?.back || next.back
        next.sched = old?.sched ?? next.sched
      }
      result.overwritten++
    } else {
      result.added++
      existingIds.add(id)
    }
    await storage.write(join(root, 'cards', `${id}.json`), JSON.stringify(next))
    if (opts.includeProgress && parsed.progress?.[c.id]) {
      const p = parsed.progress[c.id]
      await saveUserCardState(storage, root, opts.userId, {
        ...next, favorite: p.favorite, inReview: p.inReview, sched: p.sched ?? next.sched,
      }, opts.deviceId)
    }
  }

  if (opts.includeAssets) {
    for (const [path, data] of parsed.assets) {
      const clean = assetZipName(path.replace(/^assets\//, ''))
      if (opts.duplicate !== 'overwrite' && await storage.exists(join(root, clean))) continue
      await storage.writeBinary(join(root, clean), b64Of(data))
      result.assets++
    }
  }

  /**
   * 学习方案的处理（0.5.3 起区分包来源）：
   * - app 自有牌组：分区本来就带「分区默认」，导入时按新节点 id 原样还原，不强行合并；
   * - 外部牌组（CSV / Anki / 旧包）：沿用 Anki 语义，整棵子树共用一个方案，额度落在池根。
   */
  if (rootIds.length) {
    const isAppPack = parsed.manifest.origin === 'app'
    const samePreset = (a: DeckOption, b: DeckOption) =>
      a.name === b.name
      && JSON.stringify({ ...a, id: '', name: '' }) === JSON.stringify({ ...b, id: '', name: '' })

    if (isAppPack && parsed.presets) {
      const presetIdMap = new Map<string, string>()
      const addPresets: Record<string, DeckOption> = {}
      for (const [pid, opt] of Object.entries(parsed.presets.presets ?? {})) {
        // 幂等：目标库里已有同名且参数一致的共享方案就复用，重复导入不会不断长出副本
        const exist = Object.entries(ctx.deckDefaults?.presets ?? {}).find(([, p]) => samePreset(p, opt))
        if (exist) { presetIdMap.set(pid, exist[0]); continue }
        const target = sharedPresetId(uid('import-opt'))
        addPresets[target] = { ...opt, id: target }
        presetIdMap.set(pid, target)
      }
      const addDefaults: Record<string, string> = {}
      for (const [nodeId, pid] of Object.entries(parsed.presets.defaults ?? {})) {
        const mappedNode = idMap.get(nodeId)
        const mappedPreset = presetIdMap.get(pid)
        if (mappedNode && mappedPreset) addDefaults[mappedNode] = mappedPreset
      }
      if (Object.keys(addPresets).length || Object.keys(addDefaults).length) {
        await applySharedDefaults(storage, root, addPresets, addDefaults)
      }
      if (Object.keys(addDefaults).length) {
        result.messages.push(`已还原 ${Object.keys(addDefaults).length} 个分区的默认学习方案。`)
      }

      // 导出者在这个子树里的个人微调与额度覆盖，也按新节点 id 落到当前用户
      if (parsed.deckOptions) {
        const userPresetMap = new Map<string, string>()
        const addUserPresets: Record<string, DeckOption> = {}
        for (const [pid, opt] of Object.entries(parsed.deckOptions.presets ?? {})) {
          const exist = Object.entries(ctx.deckState?.presets ?? {}).find(([, p]) => samePreset(p, opt))
          if (exist) { userPresetMap.set(pid, exist[0]); continue }
          const target = uid('imp-opt')
          addUserPresets[target] = { ...opt, id: target }
          userPresetMap.set(pid, target)
        }
        const userBind: Record<string, string> = {}
        for (const [nodeId, pid] of Object.entries(parsed.deckOptions.deckPreset ?? {})) {
          const mappedNode = idMap.get(nodeId)
          // 绑定到内置方案（opt-*）时直接沿用；绑定共享默认的等价于"跟随分区默认"，跳过
          const mappedPreset = userPresetMap.get(pid) ?? (pid.startsWith('opt-') ? pid : undefined)
          if (mappedNode && mappedPreset) userBind[mappedNode] = mappedPreset
        }
        const userLimits: Record<string, LimitsOverride> = {}
        for (const [nodeId, lim] of Object.entries(parsed.deckOptions.deckLimits ?? {})) {
          const mappedNode = idMap.get(nodeId)
          if (mappedNode) userLimits[mappedNode] = lim
        }
        const paused = (parsed.deckOptions.pausedDecks ?? [])
          .map((id) => idMap.get(id))
          .filter((id): id is string => Boolean(id))
        if (Object.keys(addUserPresets).length || Object.keys(userBind).length || Object.keys(userLimits).length || paused.length) {
          await applyImportedDeckConfig(storage, root, opts.userId, {
            presets: addUserPresets, deckPreset: userBind, deckLimits: userLimits, pausedDecks: paused,
          })
        }
      }
    } else if (newNodes.length) {
      const source = parsed.presets
      const base: DeckOption = { ...defaultDeckOption(), id: uid('import-opt'), shareChildren: true, name: `导入牌组（${new Date().toLocaleDateString('zh-CN')}）` }
      const sample = source?.presets ? Object.values(source.presets)[0] : undefined
      if (sample) Object.assign(base, sample, { id: base.id, name: base.name, shareChildren: true })
      await makeSharedDefault(storage, root, idMap.get(rootIds[0])!, base)
      result.messages.push('已为导入的牌组建立共用方案，每日上限在牌组根节点调整。')
    }
  }

  return result
}

function b64Of(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

/** 给 UI 用的字段猜测：常见 Anki / CSV 表头 */
export function guessMap(headers: string[]): Record<string, string> {
  const find = (...names: string[]) => headers.find((h) => names.some((n) => h.toLowerCase().includes(n))) ?? ''
  return {
    front: find('front', '正面', 'question', '问题', '单词', 'word'),
    back: find('back', '背面', 'answer', '答案', '释义', 'meaning'),
    remark: find('remark', '备注', 'note', '例句', 'example'),
    tags: find('tags', '标签'),
  }
}

