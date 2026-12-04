// 本地点对点同步：调用 Syncthing REST API（PC 与 Syncthing Android 均监听 127.0.0.1:8384）
// 数据不经云端；版本由 Syncthing 按修改时间+版本向量决定，冲突自动保留冲突副本。

export interface SyncConfig {
  enabled: boolean
  host: string       // 如 http://127.0.0.1:8384
  apiKey: string
  folderId: string   // Syncthing 里共享的文件夹标签，默认 'default'
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  enabled: false,
  host: 'http://127.0.0.1:8384',
  apiKey: '',
  folderId: 'default',
}

const KEY = 'hc:syncConfig'
export function loadSyncConfig(): SyncConfig {
  try {
    return { ...DEFAULT_SYNC_CONFIG, ...JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<SyncConfig> }
  } catch { return { ...DEFAULT_SYNC_CONFIG } }
}
export function saveSyncConfig(c: SyncConfig): void {
  localStorage.setItem(KEY, JSON.stringify(c))
}

async function api<T>(cfg: SyncConfig, path: string): Promise<T> {
  const res = await fetch(`${cfg.host.replace(/\/$/, '')}${path}`, {
    headers: { 'X-API-Key': cfg.apiKey },
  })
  if (!res.ok) throw new Error(`Syncthing ${res.status}：请确认已启动且 API Key 正确`)
  return res.json() as Promise<T>
}

interface FolderState {
  id: string
  state: string            // idle / syncing / scanning / error
  needSize?: number
  completion?: number
}

/** 查询同步状态 */
export async function syncStatus(cfg: SyncConfig): Promise<{ online: boolean; state: string; syncing: boolean; detail: string }> {
  if (!cfg.apiKey) return { online: false, state: '未配置', syncing: false, detail: '请在设置里填写 Syncthing API Key' }
  try {
    const conn = await api<{ connected: boolean }>(cfg, '/rest/system/connected')
    const folders = await api<Record<string, FolderState>>(cfg, '/rest/db/status')
    const target = folders[cfg.folderId] ?? Object.values(folders)[0]
    const state = target?.state ?? 'unknown'
    return {
      online: conn.connected,
      state,
      syncing: state === 'syncing' || state === 'scanning',
      detail: target ? `${state} · 待同步 ${Math.round((target.needSize ?? 0) / 1024)} KB` : state,
    }
  } catch (e) {
    return { online: false, state: '离线', syncing: false, detail: e instanceof Error ? e.message : String(e) }
  }
}

/** 触发一次立即扫描（等价于手动同步），随后Syncthing 自动与配对设备交换 */
export async function triggerSync(cfg: SyncConfig): Promise<void> {
  await api(cfg, `/rest/db/scan?folder=${encodeURIComponent(cfg.folderId)}`)
}
