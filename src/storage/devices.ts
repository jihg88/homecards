// 设备名录：让「最后修改：PC-4735」变成「最后修改：neo7」。
//
// 为什么单独拆文件：设备名是给人看的，但卡片里存的 updatedBy 必须保持稳定的设备 id
// （复习日志 / 流水 / 今日计数都按 id 分文件，改名不能改文件名）。
// 所以 label 只写进 devices/<id>.json，读的时候按 id 查名字。
// 每台设备只写自己那份 → 永远不会同步冲突。
import { join, type VaultStorage } from './VaultStorage'

export interface DeviceInfo {
  id: string
  /** 显示名（用户可改，例如 neo7 / z9t / 家里的电脑） */
  label: string
  platform: 'pc' | 'android' | 'browser'
  /** 最后在线时间（ISO） */
  seen: string
}

const pathOf = (id: string) => `devices/${id}.json`

/** 设备 id 前缀：一眼能看出是哪一类设备，也方便日后按前缀分组统计 */
export function devicePrefix(platform: DeviceInfo['platform']): string {
  return platform === 'android' ? 'PH' : platform === 'browser' ? 'WB' : 'PC'
}

export function defaultDeviceLabel(id: string, platform: DeviceInfo['platform']): string {
  const tail = id.includes('-') ? id.split('-').pop() ?? id : id
  const kind = platform === 'android' ? '手机' : platform === 'browser' ? '预览' : '电脑'
  return `${kind}-${tail}`
}

export async function loadDevices(storage: VaultStorage, root: string): Promise<Record<string, DeviceInfo>> {
  let names: string[] = []
  try { names = await storage.list(join(root, 'devices')) } catch { return {} }
  const paths = names.filter((n) => n.endsWith('.json')).map((n) => join(root, 'devices', n))
  if (!paths.length) return {}
  const raw = storage.readMany
    ? await storage.readMany(paths)
    : Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await storage.read(p)] as const)))
  const out: Record<string, DeviceInfo> = {}
  for (const p of paths) {
    const text = raw[p]
    if (!text) continue
    try {
      const d = JSON.parse(text) as DeviceInfo
      if (d?.id) out[d.id] = d
    } catch { /* 坏文件跳过，名字退化成 id 显示 */ }
  }
  return out
}

/**
 * 登记本机（启动时调一次）。只在「名字/平台变了」或「超过一天没记」时写盘，
 * 避免每次刷新都让 Syncthing 重传一个几乎不变的小文件。
 */
export async function registerDevice(
  storage: VaultStorage, root: string, id: string, label: string, platform: DeviceInfo['platform'],
): Promise<DeviceInfo> {
  const now = new Date().toISOString()
  const prev = await (async (): Promise<DeviceInfo | null> => {
    try { return JSON.parse(await storage.read(join(root, pathOf(id)))) as DeviceInfo } catch { return null }
  })()
  const next: DeviceInfo = { id, label: label || defaultDeviceLabel(id, platform), platform, seen: now }
  const stale = !prev || prev.label !== next.label || prev.platform !== next.platform
    || Date.parse(now) - Date.parse(prev.seen ?? '') > 24 * 3600 * 1000
  if (stale) await storage.write(join(root, pathOf(id)), JSON.stringify(next))
  return next
}

export async function renameDevice(
  storage: VaultStorage, root: string, id: string, label: string, platform: DeviceInfo['platform'],
): Promise<DeviceInfo> {
  const next: DeviceInfo = { id, label: label.trim() || defaultDeviceLabel(id, platform), platform, seen: new Date().toISOString() }
  await storage.write(join(root, pathOf(id)), JSON.stringify(next))
  return next
}
