// Android(Capacitor) 平台：注入与 Electron 一致的 window.homeCardsAPI，
// 让 App 把知识库写到真实文件夹（/storage/emulated/0/HomeCards/vault），
// 而不是 WebView 的 localStorage —— 后者无法被 Syncthing-Fork 同步。
// 必须在 App 渲染前同步执行（main.tsx 第一行 import）。

import { Capacitor, registerPlugin } from '@capacitor/core'

interface VaultPlugin {
  selectVault(): Promise<{ path: string }>
  getVaultPath(): Promise<{ path: string }>
  setVaultPath(o: { path: string }): Promise<void>
  list(o: { dir: string }): Promise<{ items: string[] }>
  read(o: { path: string }): Promise<{ value: string }>
  write(o: { path: string; data: string }): Promise<void>
  append(o: { path: string; line: string }): Promise<void>
  exists(o: { path: string }): Promise<{ exists: boolean }>
  remove(o: { path: string }): Promise<void>
  readBinary(o: { path: string }): Promise<{ value: string }>
  writeBinary(o: { path: string; base64: string }): Promise<void>
  openFolder(o: { path: string }): Promise<void>
}

function install(): void {
  if (Capacitor.getPlatform() !== 'android') return
  if (window.homeCardsAPI) return
  const V = registerPlugin<VaultPlugin>('Vault')
  window.homeCardsAPI = {
    selectVault: async () => (await V.selectVault()).path,
    getVaultPath: async () => (await V.getVaultPath()).path,
    setVaultPath: async (path) => { await V.setVaultPath({ path }); return true },
    list: async (dir) => (await V.list({ dir })).items,
    read: async (path) => (await V.read({ path })).value,
    write: async (path, data) => { await V.write({ path, data }) },
    append: async (path, line) => { await V.append({ path, line }) },
    exists: async (path) => (await V.exists({ path })).exists,
    remove: async (path) => { await V.remove({ path }) },
    readBinary: async (path) => (await V.readBinary({ path })).value,
    writeBinary: async (path, base64) => { await V.writeBinary({ path, base64 }) },
    openFolder: async (path) => { await V.openFolder({ path }) },
  }
}

install()
