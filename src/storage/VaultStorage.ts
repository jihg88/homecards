// 存储适配层接口（交接指引 §3.6 / §7.3）：core 与 UI 只依赖此接口
export interface VaultStorage {
  readonly kind: 'electron' | 'browser'
  list(dir: string): Promise<string[]>
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  append(path: string, line: string): Promise<void>
  exists(path: string): Promise<boolean>
  remove(path: string): Promise<void>
  readBinary(path: string): Promise<string> // base64
  writeBinary(path: string, base64: string): Promise<void>
  /** 只取文件字节数，不读内容（判断更新包是否同步完、有多大） */
  fileSize?(path: string): Promise<number>
  /** 批量读文本：手机上一次桥接往返读一个文件太慢，卡片目录可整批读回（缺失的键直接不出现在结果里） */
  readMany?(paths: string[]): Promise<Record<string, string>>
  selectVault(): Promise<string | null>
  getVaultPath(): Promise<string | null>
  setVaultPath(path: string): Promise<void>
  openFolder(path: string): Promise<void>
}

export interface HomeCardsAPI {
  selectVault(): Promise<string | null>
  openAppSettings?: () => Promise<void>
  getVaultPath(): Promise<string | null>
  setVaultPath(path: string): Promise<boolean>
  list(dir: string): Promise<string[]>
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  append(path: string, line: string): Promise<void>
  exists(path: string): Promise<boolean>
  remove(path: string): Promise<void>
  readBinary(path: string): Promise<string>
  writeBinary(path: string, base64: string): Promise<void>
  fileSize?(path: string): Promise<number>
  readMany?(paths: string[]): Promise<Record<string, string>>
  openFolder(path: string): Promise<void>
  httpJson?(url: string): Promise<string>
  httpBinary?(url: string): Promise<string>
  /** 电脑端：开机自启（App 起来会顺带拉起 Syncthing） */
  getAutoStart?(): Promise<boolean>
  setAutoStart?(flag: boolean): Promise<boolean>
  /** 电脑端：确保本机 Syncthing 在跑（App 启动时主进程已自动调用） */
  syncthingEnsure?(): Promise<{ running: boolean; owned: boolean; home?: string; exe?: string; message: string }>
  syncthingInfo?(): Promise<{
    running: boolean; owned: boolean; home?: string
    apiKey?: string; folderId?: string; myID?: string
  }>
  /** 手机端：唤起 Syncthing-Fork（用户点了才会跳，系统不允许后台拉起） */
  launchSyncthing?(): Promise<{ launched: boolean; packageName?: string }>
  isSyncthingInstalled?(): Promise<boolean>
  /** 牌组包：调起系统文件选择器 / 保存对话框，返回原始字节（base64） */
  pickImportFile?(): Promise<{ name: string; base64: string } | null>
  saveExportFile?(o: { name: string; base64: string }): Promise<boolean>
  /** 桌面端：选一个纯文本文件并直接读成字符串（AI 制卡台用） */
  pickTextFile?(): Promise<{ name: string; text: string } | null>
  /** 安卓端：列出 Download 目录里的可导入文件（系统文件选择器回调在部分 ROM 上不可靠） */
  listDownloads?(): Promise<{ files: { name: string; path: string; size: number }[] }>
  /** 手机端：用系统浏览器打开链接 */
  openUrl?(url: string): Promise<void>
  /** 手机端：安装知识库 updates/ 里的新版本包（走系统安装器，用户要点确认） */
  installApk?(path: string): Promise<{ launched: boolean; needsPermission?: boolean }>
  /** 手机端：安装内置的 Syncthing-Fork（打包在 APK 里，不依赖外网） */
  installSyncApp?(): Promise<{ installed: boolean; needsPermission: boolean; launched?: boolean }>
  /** 原生发 HTTP（绕过 CORS；桌面走主进程，手机走 OkHttp/URLConnection）。AI 制卡台的模型请求走这里 */
  httpRequest?(o: {
    url: string
    method?: string
    headers?: Record<string, string>
    body?: string
    timeoutMs?: number        // 仅桌面端生效；手机上固定 8 秒读超时
  }): Promise<{ status: number; body: string; finalUrl?: string }>
}

declare global {
  interface Window {
    homeCardsAPI?: HomeCardsAPI
  }
}

/** 统一用正斜杠拼路径；Windows 的 Node fs 与浏览器 localStorage 都能接受 */
export function join(...parts: string[]): string {
  return parts
    .map((p, i) => (i === 0 ? p.replace(/\\/g, '/').replace(/\/$/, '') : p.replace(/^\/+|\/+$/g, '')))
    .filter(Boolean)
    .join('/')
}

export function getStorage(): VaultStorage {
  if (typeof window !== 'undefined' && window.homeCardsAPI) {
    return new ElectronStorage()
  }
  return new BrowserStorage()
}

// —— Electron 实现 ——
class ElectronStorage implements VaultStorage {
  readonly kind = 'electron' as const
  private api(): HomeCardsAPI {
    if (!window.homeCardsAPI) throw new Error('Electron 桥接未就绪')
    return window.homeCardsAPI
  }
  list(dir: string) { return this.api().list(dir) }
  read(path: string) { return this.api().read(path) }
  write(path: string, data: string) { return this.api().write(path, data) }
  append(path: string, line: string) { return this.api().append(path, line) }
  exists(path: string) { return this.api().exists(path) }
  remove(path: string) { return this.api().remove(path) }
  readBinary(path: string) { return this.api().readBinary(path) }
  writeBinary(path: string, base64: string) { return this.api().writeBinary(path, base64) }
  async fileSize(path: string): Promise<number> {
    const api = this.api()
    if (!api.fileSize) return 0
    return api.fileSize(path)
  }
  async readMany(paths: string[]): Promise<Record<string, string>> {
    const api = this.api()
    if (api.readMany) return api.readMany(paths)
    const out: Record<string, string> = {}
    await Promise.all(paths.map(async (p) => {
      try { out[p] = await api.read(p) } catch { /* 缺失跳过 */ }
    }))
    return out
  }
  selectVault() { return this.api().selectVault() }
  getVaultPath() { return this.api().getVaultPath() }
  async setVaultPath(path: string) { await this.api().setVaultPath(path) }
  openFolder(path: string) { return this.api().openFolder(path) }
}

// —— 浏览器降级实现（仅用于开发预览，不用于正式数据）——
class BrowserStorage implements VaultStorage {
  readonly kind = 'browser' as const
  private static readonly INDEX = 'hc:__index'
  private static readonly VAULT = 'hc:__vault'

  private index(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem(BrowserStorage.INDEX) || '[]') as string[])
    } catch {
      return new Set()
    }
  }

  private saveIndex(set: Set<string>) {
    localStorage.setItem(BrowserStorage.INDEX, JSON.stringify([...set]))
  }

  async list(dir: string): Promise<string[]> {
    const prefix = dir.replace(/\/$/, '') + '/'
    const out = new Set<string>()
    for (const p of this.index()) {
      if (!p.startsWith(prefix)) continue
      const rest = p.slice(prefix.length)
      if (rest && !rest.includes('/')) out.add(rest)
    }
    return [...out]
  }

  async read(path: string): Promise<string> {
    const v = localStorage.getItem(`hc:${path}`)
    if (v === null) throw new Error(`文件不存在: ${path}`)
    return v
  }

  async write(path: string, data: string): Promise<void> {
    const idx = this.index()
    idx.add(path)
    this.saveIndex(idx)
    localStorage.setItem(`hc:${path}`, data)
  }

  async append(path: string, line: string): Promise<void> {
    const old = await this.exists(path) ? await this.read(path) : ''
    await this.write(path, old + (old.endsWith('\n') || !old ? '' : '\n') + line + '\n')
  }

  async exists(path: string): Promise<boolean> {
    return this.index().has(path)
  }

  async remove(path: string): Promise<void> {
    const idx = this.index()
    idx.delete(path)
    this.saveIndex(idx)
    localStorage.removeItem(`hc:${path}`)
  }

  async readBinary(path: string): Promise<string> { return this.read(path) }
  async writeBinary(path: string, base64: string): Promise<void> { return this.write(path, base64) }
  async fileSize(path: string): Promise<number> {
    const v = localStorage.getItem(`hc:${path}`)
    return v ? v.length : 0
  }
  async readMany(paths: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const p of paths) { const v = localStorage.getItem(`hc:${p}`); if (v !== null) out[p] = v }
    return out
  }

  async selectVault(): Promise<string | null> {
    return await this.getVaultPath()
  }

  async getVaultPath(): Promise<string | null> {
    return localStorage.getItem(BrowserStorage.VAULT) || 'browser-vault'
  }

  async setVaultPath(path: string): Promise<void> {
    localStorage.setItem(BrowserStorage.VAULT, path)
  }

  async openFolder(): Promise<void> {
    alert('浏览器预览模式不支持打开本地文件夹，请使用 Electron 桌面版。')
  }
}
