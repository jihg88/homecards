const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('homeCardsAPI', {
  selectVault: () => ipcRenderer.invoke('hc:selectVault'),
  getVaultPath: () => ipcRenderer.invoke('hc:getVaultPath'),
  setVaultPath: (p) => ipcRenderer.invoke('hc:setVaultPath', p),
  list: (dir) => ipcRenderer.invoke('hc:list', dir),
  read: (p) => ipcRenderer.invoke('hc:read', p),
  write: (p, data) => ipcRenderer.invoke('hc:write', p, data),
  append: (p, line) => ipcRenderer.invoke('hc:append', p, line),
  exists: (p) => ipcRenderer.invoke('hc:exists', p),
  remove: (p) => ipcRenderer.invoke('hc:remove', p),
  readBinary: (p) => ipcRenderer.invoke('hc:readBinary', p),
  readMany: (paths) => ipcRenderer.invoke('hc:readMany', paths),
  writeBinary: (p, base64) => ipcRenderer.invoke('hc:writeBinary', p, base64),
  openFolder: (p) => ipcRenderer.invoke('hc:openFolder', p),
  pickImportFile: () => ipcRenderer.invoke('hc:pickImportFile'),
  saveExportFile: (o) => ipcRenderer.invoke('hc:saveExportFile', o),
  httpJson: (url) => ipcRenderer.invoke('hc:httpJson', url),
  httpBinary: (url) => ipcRenderer.invoke('hc:httpBinary', url),
  syncthingEnsure: () => ipcRenderer.invoke('hc:syncthingEnsure'),
  syncthingInfo: () => ipcRenderer.invoke('hc:syncthingInfo'),
})
