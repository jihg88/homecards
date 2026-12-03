// vault 读写助手：初始化、加载、保存
import type { Card, NoteTypes, ReviewLog, Settings, Tree } from '../core/model'
import { DEFAULT_SETTINGS } from '../core/model'
import { join, type VaultStorage } from './VaultStorage'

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
    { id: 'standard', name: '标准题', fields: ['front', 'back', 'remark'] },
    { id: 'front_only', name: '仅正面', fields: ['front', 'remark'] },
    { id: 'qa', name: '问答', fields: ['front', 'back'] },
    { id: 'blank', name: '空白自由', fields: ['front'] },
  ],
}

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
    if (!names.some((n) => n.endsWith('.json'))) {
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
}

export async function loadVault(storage: VaultStorage, root: string): Promise<VaultData> {
  await ensureVault(storage, root)
  const tree = JSON.parse(await storage.read(join(root, 'tree.json'))) as Tree
  const noteTypes = JSON.parse(await storage.read(join(root, 'note-types.json'))) as NoteTypes
  const names = await storage.list(join(root, 'cards'))
  const cards = await Promise.all(
    names
      .filter((n) => n.endsWith('.json'))
      .map(async (n) => JSON.parse(await storage.read(join(root, 'cards', n))) as Card),
  )
  // 旧数据迁移：无 inReview 字段时按原 favorite 推断；无 tags 时补空数组
  const migrated = cards.map((c) => ({
    ...c,
    inReview: typeof c.inReview === 'boolean' ? c.inReview : c.favorite,
    tags: Array.isArray(c.tags) ? c.tags : [],
  }))
  migrated.sort((a, b) => a.updated.localeCompare(b.updated))
  return { tree, noteTypes, cards: migrated, settings: await loadSettings(storage, root) }
}

export async function saveCard(storage: VaultStorage, root: string, card: Card, deviceId: string): Promise<Card> {
  const next: Card = { ...card, updated: new Date().toISOString(), updatedBy: deviceId }
  await storage.write(join(root, 'cards', `${next.id}.json`), JSON.stringify(next, null, 2))
  return next
}

export async function deleteCard(storage: VaultStorage, root: string, id: string): Promise<void> {
  await storage.remove(join(root, 'cards', `${id}.json`))
}

export async function saveTree(storage: VaultStorage, root: string, tree: Tree, deviceId: string): Promise<void> {
  await storage.write(join(root, 'tree.json'), JSON.stringify({ ...tree, updated: new Date().toISOString(), updatedBy: deviceId }, null, 2))
}

export async function appendReview(storage: VaultStorage, root: string, deviceId: string, log: ReviewLog): Promise<void> {
  await storage.append(join(root, 'reviews', `${deviceId}.jsonl`), JSON.stringify(log))
}

export async function loadAssetUrls(storage: VaultStorage, root: string, cards: Card[]): Promise<Record<string, string>> {
  const paths = new Set<string>()
  for (const c of cards) for (const p of c.images) paths.add(p)
  const out: Record<string, string> = {}
  for (const p of paths) {
    try {
      const b64 = await storage.readBinary(join(root, p))
      out[p] = `data:image/webp;base64,${b64}`
    } catch {
      // 图片缺失时跳过
    }
  }
  return out
}

export function resolveHtml(html: string, assetUrls: Record<string, string>): string {
  return html.replace(/src="(assets\/[^"]+)"/g, (_m, p: string) => {
    const url = assetUrls[p]
    return url ? `src="${url}"` : `src=""`
  })
}

export async function loadSettings(storage: VaultStorage, root: string): Promise<Settings> {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(await storage.read(join(root, 'settings.json'))) as Partial<Settings> }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(storage: VaultStorage, root: string, settings: Settings): Promise<void> {
  await storage.write(join(root, 'settings.json'), JSON.stringify(settings, null, 2))
}

/** 汇总所有设备的追加式复习日志，供全局统计 */
export async function loadReviewLogs(storage: VaultStorage, root: string): Promise<ReviewLog[]> {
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
