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

import { Capacitor, CapacitorHttp } from '@capacitor/core'

/**
 * 访问本机 Syncthing 的 HTTP 层。
 *
 * 为什么不能直接用 fetch：Syncthing 的 REST 接口**不返回 CORS 头**（实测无 Access-Control-Allow-Origin）。
 * 手机端页面跑在 https://localhost，访问 http://127.0.0.1:8384 属跨源，浏览器会直接抛 TypeError，
 * 于是「服务明明在跑」也被判成「没在运行」。桌面端装载的是 file:// 页面（Electron 不做 CORS 检查）才能通。
 * 所以原生平台一律走 CapacitorHttp（由原生层发请求，绕开 CORS 与明文流量限制）。
 */
async function httpText(
  url: string,
  method: 'GET' | 'POST',
  headers?: Record<string, string>,
): Promise<{ status: number; text: string }> {
  // 手机端优先走 Vault 插件的原生 HTTP：Syncthing 无 CORS 头，且 Syncthing-Fork 默认把 GUI 重定向到
  // 自签证书的 https://127.0.0.1:8384，只有原生层能同时处理这两件事。
  const native = window.homeCardsAPI?.httpRequest
  if (native) {
    try {
      const r = await native({ url, method, headers })
      return { status: r.status, text: r.body ?? '' }
    } catch (e) {
      return { status: 0, text: e instanceof Error ? e.message : String(e) }
    }
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.request({
        url,
        method,
        headers,
        responseType: 'text',
        connectTimeout: 2500,
        readTimeout: 8000,
      })
      const data = res.data
      return { status: res.status, text: typeof data === 'string' ? data : JSON.stringify(data ?? '') }
    } catch (e) {
      // 原生层连不上时是 reject（如 "Failed to connect to /127.0.0.1:8384"），统一成 status 0 交给上层给友好文案
      return { status: 0, text: e instanceof Error ? e.message : String(e) }
    }
  }
  const res = await fetch(url, { method, headers })
  return { status: res.status, text: await res.text() }
}

async function api<T>(cfg: SyncConfig, path: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const res = await httpText(`${cfg.host.replace(/\/$/, '')}${path}`, method, { 'X-API-Key': cfg.apiKey })
  if (res.status === 403) {
    throw new Error('403：API Key 不正确。注意「设备 ID」不是 API Key —— 请到 Syncthing 网页「操作 → 显示 API 密钥」复制本机那一串随机字符')
  }
  if (res.status === 0) {
    throw new Error(`连不上本机 Syncthing（${res.text || '连接被拒'}）：服务没启动，或它的网页界面没监听 127.0.0.1:8384`)
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`Syncthing ${res.status}：请确认已启动且 API Key 正确`)
  return (res.text ? JSON.parse(res.text) : {}) as T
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
    const conn = await api<{ connections?: Record<string, { connected?: boolean; address?: string; type?: string }> }>(
      cfg, '/rest/system/connections',
    )
    const entries = Object.values(conn.connections ?? {})
    const connected = entries.filter((c) => c?.connected)
    // address 形如 192.168.1.7:22000（局域网直连）或 relay://xxx（中继）；type 亦为 tcp/relay 等
    const relay = connected.some((c) => /^relay/i.test(c.address ?? '') || c.type === 'relay' || (c.address ?? '').includes('relay://'))
    const peer = connected.length
      ? `已连接 ${connected.length} 台${relay ? '（走中继，慢且易断）' : '（直连）'}`
      : entries.length
        ? `等待 ${entries.length} 台设备上线`
        : '还没配对其他设备'
    const folderId = await resolveFolderId(cfg)
    const st = await api<FolderState>(cfg, `/rest/db/status?folder=${encodeURIComponent(folderId)}`)
    const state = st.state || 'unknown'
    const needKb = Math.round((st.needSize ?? 0) / 1024)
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
    const res = await httpText(`${cfg.host.replace(/\/$/, '')}/rest/noauth/health`, 'GET')
    // 3xx 也算「服务活着」：Syncthing-Fork 默认把 HTTP 重定向到 https，跟随失败时仍能据此判断
    return res.status > 0 && res.status < 400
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
