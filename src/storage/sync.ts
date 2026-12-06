// 本地点对点同步：调用「本机」Syncthing 的 REST API。
// 注意：host 与 apiKey 都指向当前这台设备上运行的 Syncthing 实例（PC 与 Syncthing Android 均监听 127.0.0.1:8384），
// 仅用于 App 触发扫描 / 查看状态；设备之间的配对与数据传输靠「设备 ID」，与这里的配置无关。
// 数据不经云端；冲突由 Syncthing 按版本向量处理，自动保留冲突副本。

export interface SyncConfig {
  enabled: boolean
  host: string       // 本机 Syncthing Web/API 地址，固定 127.0.0.1，不要改成局域网或公网地址
  apiKey: string     // 本机 Syncthing 的 API Key（每台设备各不相同，不是配对凭据）
  folderId: string   // 共享文件夹 ID；填错或留空时自动识别本机第一个文件夹
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  enabled: false,
  host: 'http://127.0.0.1:8384',
  apiKey: '',
  folderId: 'homecards',
}

/** 手机端知识库路径（公开信息，用于提示 Syncthing-Fork 接受共享时填写） */
export const PRESET_ANDROID_PATH = '/storage/emulated/0/HomeCards/vault'

const KEY = 'hc:syncConfig'
export function loadSyncConfig(): SyncConfig {
  try {
    return { ...DEFAULT_SYNC_CONFIG, ...JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<SyncConfig> }
  } catch { return { ...DEFAULT_SYNC_CONFIG } }
}
export function saveSyncConfig(c: SyncConfig): void {
  localStorage.setItem(KEY, JSON.stringify(c))
}

async function api<T>(cfg: SyncConfig, path: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const res = await fetch(`${cfg.host.replace(/\/$/, '')}${path}`, {
    method,
    headers: { 'X-API-Key': cfg.apiKey },
  })
  if (res.status === 403) {
    throw new Error('403：API Key 不正确。注意「设备 ID」不是 API Key —— 请到 Syncthing 网页「操作 → 显示 API 密钥」复制本机那一串随机字符')
  }
  if (!res.ok) throw new Error(`Syncthing ${res.status}：请确认已启动且 API Key 正确`)
  const text = await res.text()
  return (text ? JSON.parse(text) : {}) as T
}

interface FolderState {
  state: string            // idle / syncing / scanning / error
  needSize?: number
}

/** 取本机实际共享文件夹 ID：优先用配置值，填错或留空时自动回退到第一个文件夹 */
async function resolveFolderId(cfg: SyncConfig): Promise<string> {
  const folders = await api<Array<{ id: string; label?: string }>>(cfg, '/rest/config/folders')
  if (!folders.length) throw new Error('Syncthing 里还没有共享文件夹，请先配对并共享 vault 目录')
  return (folders.find((f) => f.id === cfg.folderId) ?? folders[0]).id
}

/** 查询同步状态 */
export async function syncStatus(cfg: SyncConfig): Promise<{ online: boolean; state: string; syncing: boolean; detail: string }> {
  if (!cfg.apiKey) return { online: false, state: '未配置', syncing: false, detail: '请填写本机 Syncthing 的 API Key' }
  try {
    const conn = await api<{ connections?: Record<string, { connected?: boolean }> }>(cfg, '/rest/system/connections')
    const connected = Object.values(conn.connections ?? {}).filter((c) => c?.connected).length
    const folderId = await resolveFolderId(cfg)
    const st = await api<FolderState>(cfg, `/rest/db/status?folder=${encodeURIComponent(folderId)}`)
    const state = st.state || 'unknown'
    const needKb = Math.round((st.needSize ?? 0) / 1024)
    const peer = connected ? `已连接 ${connected} 台设备` : '等待配对设备上线'
    const pending = needKb ? `待同步 ${needKb} KB` : '已同步'
    return {
      online: true,                 // 能调通 REST 说明本机 Syncthing 服务正常
      state,
      syncing: state === 'syncing' || state === 'scanning',
      detail: `${peer} · ${pending}`,
    }
  } catch (e) {
    return { online: false, state: '离线', syncing: false, detail: e instanceof Error ? e.message : String(e) }
  }
}

/** 触发一次立即扫描（等价于手动同步），随后 Syncthing 自动与配对设备交换 */
export async function triggerSync(cfg: SyncConfig): Promise<void> {
  const id = await resolveFolderId(cfg)
  await api(cfg, `/rest/db/scan?folder=${encodeURIComponent(id)}`, 'POST')
}

/**
 * 本机同步服务是否活着。用不需要 API Key 的 /rest/noauth/health 探活，
 * 这样没配置过 API Key 的机器也能判断「服务没开」还是「Key 填错了」。
 */
export async function probeService(cfg: SyncConfig): Promise<boolean> {
  try {
    const res = await fetch(`${cfg.host.replace(/\/$/, '')}/rest/noauth/health`, { method: 'GET' })
    return res.ok
  } catch {
    return false
  }
}

/** 本机设备 ID（用于配对卡，只在本地显示，不外传） */
export async function getMyDeviceId(cfg: SyncConfig): Promise<string> {
  const st = await api<{ myID?: string }>(cfg, '/rest/system/status')
  return (st.myID ?? '').replace(/\s/g, '').toUpperCase()
}

/**
 * 电脑端自动补全：App 与 Syncthing 在同一台机器上，API Key 和文件夹 ID 能直接从
 * 本机 config.xml 读出来，用户不用再去网页里复制粘贴。手机端拿不到，原样返回。
 */
export async function resolveLocalConfig(cfg: SyncConfig): Promise<SyncConfig> {
  if (cfg.apiKey) return cfg
  const info = await window.homeCardsAPI?.syncthingInfo?.()
  if (!info?.apiKey) return cfg
  return {
    ...cfg,
    enabled: true,
    apiKey: info.apiKey,
    folderId: cfg.folderId || info.folderId || 'homecards',
  }
}

/** 统计当前已连接的设备数，配对完成后用来确认「真的连上了」 */
export async function countConnectedPeers(cfg: SyncConfig): Promise<number> {
  const conn = await api<{ connections?: Record<string, { connected?: boolean }> }>(cfg, '/rest/system/connections')
  return Object.values(conn.connections ?? {}).filter((c) => c?.connected).length
}
