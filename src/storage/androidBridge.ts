// Android(Capacitor) 平台：注入与 Electron 一致的 window.homeCardsAPI，
// 让 App 把知识库写到真实文件夹（/storage/emulated/0/HomeCards/vault），
// 而不是 WebView 的 localStorage —— 后者无法被 Syncthing-Fork 同步。
// 必须在 App 渲染前同步执行（main.tsx 第一行 import）。

import { Capacitor, registerPlugin } from '@capacitor/core'

/** 当前是否运行在 Android APK 内（Electron / 浏览器预览均为 false） */
export const IS_ANDROID = Capacitor.getPlatform() === 'android'

interface VaultPlugin {
  selectVault(): Promise<{ path: string }>
  openAppSettings(): Promise<void>
  getVaultPath(): Promise<{ path: string }>
  setVaultPath(o: { path: string }): Promise<void>
  list(o: { dir: string }): Promise<{ items: string[] }>
  read(o: { path: string }): Promise<{ value: string }>
  write(o: { path: string; data: string }): Promise<void>
  append(o: { path: string; line: string }): Promise<void>
  exists(o: { path: string }): Promise<{ exists: boolean }>
  fileSize(o: { path: string }): Promise<{ size: number }>
  installApk(o: { path: string }): Promise<{ launched: boolean; needsPermission?: boolean }>
  remove(o: { path: string }): Promise<void>
  readBinary(o: { path: string }): Promise<{ value: string }>
  writeBinary(o: { path: string; base64: string }): Promise<void>
  readMany(o: { paths: string[] }): Promise<{ files: Record<string, string> }>
  launchSyncthing(): Promise<{ launched: boolean; packageName?: string }>
  isSyncthingInstalled(): Promise<{ installed: boolean }>
  openUrl(o: { url: string }): Promise<void>
  pickImportFile(): Promise<{ name: string; base64: string } | null>
  saveExportFile(o: { name: string; base64: string }): Promise<{ ok: boolean; path?: string }>
  listDownloads(): Promise<{ files: { name: string; path: string; size: number }[] }>
  installSyncApp(): Promise<{ installed: boolean; needsPermission: boolean; launched?: boolean }>
  httpRequest(o: { url: string; method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string; finalUrl?: string }>
  openFolder(o: { path: string }): Promise<void>
}

function install(): void {
  if (Capacitor.getPlatform() !== 'android') return
  if (window.homeCardsAPI) return
  const V = registerPlugin<VaultPlugin>('Vault')
  window.homeCardsAPI = {
    selectVault: async () => (await V.selectVault()).path,
    openAppSettings: async () => { await V.openAppSettings() },
    getVaultPath: async () => (await V.getVaultPath()).path,
    setVaultPath: async (path) => { await V.setVaultPath({ path }); return true },
    list: async (dir) => (await V.list({ dir })).items,
    read: async (path) => (await V.read({ path })).value,
    write: async (path, data) => { await V.write({ path, data }) },
    append: async (path, line) => { await V.append({ path, line }) },
    exists: async (path) => (await V.exists({ path })).exists,
    fileSize: async (path) => (await V.fileSize({ path })).size,
    installApk: async (path) => V.installApk({ path }),
    remove: async (path) => { await V.remove({ path }) },
    readBinary: async (path) => (await V.readBinary({ path })).value,
    writeBinary: async (path, base64) => { await V.writeBinary({ path, base64 }) },
    readMany: async (paths) => (await V.readMany({ paths })).files,
    launchSyncthing: async () => V.launchSyncthing(),
    isSyncthingInstalled: async () => (await V.isSyncthingInstalled()).installed,
    openUrl: async (url) => { await V.openUrl({ url }) },
    pickImportFile: async () => (await V.pickImportFile()) ?? null,
    saveExportFile: async (o) => (await V.saveExportFile(o)).ok,
    listDownloads: async () => V.listDownloads(),
    installSyncApp: async () => V.installSyncApp(),
    httpRequest: async (o) => V.httpRequest({ method: 'GET', ...o }),
    openFolder: async (path) => { await V.openFolder({ path }) },
  }
}

install()
