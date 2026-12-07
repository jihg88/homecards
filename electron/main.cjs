const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const syncthing = require('./syncthing.cjs')

const configPath = path.join(app.getPath('userData'), 'homecards-config.json')

let mainWindow = null

/**
 * 原子写：先写同目录临时文件再 rename 覆盖。
 * 直接 writeFileSync 会先截断原文件，而 Syncthing 的扫描可能正好落在"已经截断、还没写完"的窗口里，
 * 于是把半截 JSON 当成新版本推给手机 —— 对端读不出来，卡片就"消失"了（还要靠人肉找冲突副本）。
 */
function writeFileAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tmp, data)
    fs.renameSync(tmp, p)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* 临时文件可能没建成功 */ }
    throw e
  }
}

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
  mainWindow = win
  win.on('closed', () => { mainWindow = null })
}

// 单实例：双开会是两个窗口同时读写同一个知识库（后写覆盖，还会读到对方写了一半的文件），
// 而且第二个实例并不拥有真正在跑的那个 Syncthing，关掉它只会让人误以为"同步停了"。
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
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
    writeFileAtomic(p, data)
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

  // 批量读文本：卡片目录一次 IPC 取回，避免几百次往返
  ipcMain.handle('hc:readMany', async (_event, paths) => {
    const out = {}
    for (const p of paths || []) {
      try { out[p] = fs.readFileSync(p, 'utf8') } catch { /* 缺失跳过 */ }
    }
    return out
  })

  ipcMain.handle('hc:writeBinary', async (_event, p, base64) => {
    writeFileAtomic(p, Buffer.from(base64, 'base64'))
  })

  ipcMain.handle('hc:pickImportFile', async () => {
    const r = await dialog.showOpenDialog({
      title: '选择要导入的牌组包 / CSV / JSON',
      properties: ['openFile'],
      filters: [{ name: '牌组与表格', extensions: ['homecards', 'zip', 'csv', 'json', 'txt'] }, { name: '全部文件', extensions: ['*'] }],
    })
    if (r.canceled || !r.filePaths.length) return null
    const p = r.filePaths[0]
    return { name: path.basename(p), base64: fs.readFileSync(p).toString('base64') }
  })

  ipcMain.handle('hc:saveExportFile', async (_event, o) => {
    const r = await dialog.showSaveDialog({
      title: '保存 HomeCards 牌组包',
      defaultPath: o?.name || 'deck.homecards',
      filters: [{ name: 'HomeCards 牌组包', extensions: ['homecards'] }],
    })
    if (r.canceled || !r.filePath) return false
    fs.writeFileSync(r.filePath, Buffer.from(o.base64, 'base64'))
    return true
  })

  ipcMain.handle('hc:openFolder', async (_event, p) => {
    if (p && fs.existsSync(p)) await shell.openPath(p)
  })

  // 主进程抓取网络资源：带浏览器 UA，绕开渲染层 CORS/UA 拦截（词典、发音音频）
  const httpGet = (url) => new Promise((resolve, reject) => {
    try {
      const u = new URL(url)
      const mod = u.protocol === 'http:' ? require('http') : require('https')
      const req = mod.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 'Accept': '*/*' },
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          resolve(httpGet(new URL(res.headers.location, u).toString()))
          return
        }
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, buffer: Buffer.concat(chunks) }))
      })
      req.on('error', reject)
      req.setTimeout(15000, () => { req.destroy(new Error('请求超时')) })
    } catch (e) { reject(e) }
  })

  ipcMain.handle('hc:httpJson', async (_event, url) => {
    const r = await httpGet(url)
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`)
    return r.buffer.toString('utf8')
  })

  ipcMain.handle('hc:httpBinary', async (_event, url) => {
    const r = await httpGet(url)
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`)
    return r.buffer.toString('base64')
  })

  createWindow()

  // 电脑端：随 App 拉起 Syncthing（已在运行则不重复启动，也不接管）
  syncthing.ensure(loadConfig()).then((r) => {
    if (r.owned && r.home) {
      const cfg = loadConfig()
      cfg.syncthingHome = r.home
      saveConfig(cfg)
    }
    global.__syncthingStart = r
  }).catch(() => { /* 缺 syncthing 不影响主功能 */ })

  ipcMain.handle('hc:syncthingEnsure', async () => syncthing.ensure(loadConfig()))
  ipcMain.handle('hc:syncthingInfo', async () => syncthing.info(loadConfig()))

  // 开机自启：开机后 App 自己起来，同步服务就会跟着被拉起 ——
  // 以前只有 Syncthing 自己那份自启（装成服务才有），用户重启电脑后常常忘了开 App，
  // 另一边就一直同步不到。装机版/绿色版都走同一个 loginItem。
  ipcMain.handle('hc:getAutoStart', () => app.getLoginItemSettings().openAtLogin)
  ipcMain.handle('hc:setAutoStart', (_event, flag) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(flag) })
    return app.getLoginItemSettings().openAtLogin
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 退出前先等服务把改动送出去，再关掉本次启动的 Syncthing
let quitDone = false
app.on('before-quit', (event) => {
  if (quitDone) return
  quitDone = true
  event.preventDefault()
  syncthing.stopOwned(30000)
    .catch(() => { /* 关不掉也要退出 */ })
    .finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
