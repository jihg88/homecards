const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('path')
const fs = require('fs')

const configPath = path.join(app.getPath('userData'), 'homecards-config.json')

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch {
    return {}
  }
}

function saveConfig(cfg) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8')
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'HomeCards 家庭卡片库',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const devUrl = process.env.VITE_DEV_URL
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

app.whenReady().then(() => {
  ipcMain.handle('hc:selectVault', async () => {
    const cfg = loadConfig()
    const result = await dialog.showOpenDialog({
      title: '选择知识库文件夹',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return null
    cfg.vaultPath = result.filePaths[0]
    saveConfig(cfg)
    return cfg.vaultPath
  })

  ipcMain.handle('hc:getVaultPath', () => loadConfig().vaultPath || null)

  ipcMain.handle('hc:setVaultPath', (_event, p) => {
    const cfg = loadConfig()
    cfg.vaultPath = p
    saveConfig(cfg)
    return true
  })

  ipcMain.handle('hc:list', async (_event, dir) => {
    try {
      return fs.readdirSync(dir)
    } catch {
      return []
    }
  })

  ipcMain.handle('hc:read', async (_event, p) => fs.readFileSync(p, 'utf8'))

  ipcMain.handle('hc:write', async (_event, p, data) => {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, data, 'utf8')
  })

  ipcMain.handle('hc:append', async (_event, p, line) => {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.appendFileSync(p, line + '\n', 'utf8')
  })

  ipcMain.handle('hc:exists', async (_event, p) => fs.existsSync(p))

  ipcMain.handle('hc:remove', async (_event, p) => {
    try {
      fs.unlinkSync(p)
    } catch {
      // 文件不存在时忽略
    }
  })

  ipcMain.handle('hc:readBinary', async (_event, p) => fs.readFileSync(p).toString('base64'))

  ipcMain.handle('hc:writeBinary', async (_event, p, base64) => {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, Buffer.from(base64, 'base64'))
  })

  ipcMain.handle('hc:openFolder', async (_event, p) => {
    if (p && fs.existsSync(p)) await shell.openPath(p)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
