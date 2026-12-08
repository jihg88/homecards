// 电脑端 Syncthing 托管：App 启动时顺手拉起，退出时等同步完成再收掉。
// 只管理「本次由 App 启动」的实例；如果 Syncthing 本来就在跑（系统服务/开机自启），
// 一律不动它，退出时也不会去关。
const fs = require('fs')
const path = require('path')
const http = require('http')
const { spawn } = require('child_process')

const HOST = '127.0.0.1'
const PORT = 8384

let child = null          // 本次启动的子进程；null 表示不归我们管
let homedir = null
let stopping = false

/** 探活：/rest/noauth/health 不需要 API Key */
function probe(timeout = 1200) {
  return new Promise((resolve) => {
    const req = http.request({ host: HOST, port: PORT, path: '/rest/noauth/health', timeout }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.end()
  })
}

function rest(apiKey, apiPath, method = 'GET', timeout = 4000) {
  return new Promise((resolve) => {
    const req = http.request({ host: HOST, port: PORT, path: apiPath, method, timeout, headers: { 'X-API-Key': apiKey } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        try { resolve({ status: res.statusCode, json: text ? JSON.parse(text) : {} }) } catch { resolve({ status: res.statusCode, json: null }) }
      })
    })
    req.on('error', () => resolve({ status: 0, json: null }))
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, json: null }) })
    req.end()
  })
}

/** 从 config.xml 里取 API Key 与第一个文件夹 ID（本机文件，不出网） */
function readConfig(home) {
  try {
    const xml = fs.readFileSync(path.join(home, 'config.xml'), 'utf8')
    const key = /<apikey>([^<]+)<\/apikey>/.exec(xml)?.[1]?.trim() || ''
    const folder = /<folder[^>]*\sid="([^"]*)"/.exec(xml)?.[1] || ''
    return { apiKey: key, folderId: folder }
  } catch {
    return { apiKey: '', folderId: '' }
  }
}

/** 找可用的 Syncthing：优先配置里的，其次知识库同级目录，最后常见安装位置 */
function locate(cfg) {
  const dirs = []
  if (cfg.syncthingHome) dirs.push(cfg.syncthingHome)
  if (cfg.vaultPath) dirs.push(path.join(path.dirname(cfg.vaultPath), '.syncthing'))
  dirs.push(path.join(process.cwd(), '.syncthing'))
  // 绿色版：exe 是解压到临时目录跑的，得用 PORTABLE_EXECUTABLE_DIR 找用户真实存放位置
  if (process.env.PORTABLE_EXECUTABLE_DIR) dirs.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.syncthing'))
  dirs.push(path.join(path.dirname(process.execPath), '.syncthing'))
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Syncthing'))
  dirs.push('C:\\Program Files\\Syncthing')
  dirs.push('C:\\Program Files (x86)\\Syncthing')

  for (const d of dirs) {
    const exe = path.join(d, 'syncthing.exe')
    if (!fs.existsSync(exe)) continue
    // 有的装法把配置放在子目录 config/ 里（本项目就是）
    const home = fs.existsSync(path.join(d, 'config', 'config.xml')) ? path.join(d, 'config') : d
    return { exe, home }
  }
  return null
}

/**
 * 确保同步服务在跑，运行的话不重复启动。
 * @returns {{running:boolean, owned:boolean, exe?:string, home?:string, message:string}}
 */
async function ensure(cfg) {
  if (await probe()) {
    homedir = locate(cfg)?.home || null
    return { running: true, owned: false, home: homedir || '', message: '同步服务已在运行（由系统或其他方式启动，App 不会去关它）' }
  }
  const found = locate(cfg)
  if (!found) {
    return { running: false, owned: false, message: '没找到 syncthing.exe，可在设置里指定，或手动启动一次' }
  }
  homedir = found.home
  try {
    child = spawn(found.exe, ['serve', `--home=${found.home}`, '--no-browser'], {
      cwd: path.dirname(found.exe),
      windowsHide: true,
      stdio: 'ignore',
    })
    child.on('exit', () => { child = null })
  } catch (e) {
    return { running: false, owned: false, message: `启动失败：${e.message}` }
  }
  // 首次启动要生成证书/索引，多等一会儿
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await probe(600)) {
      return { running: true, owned: true, exe: found.exe, home: found.home, message: '同步服务已随 App 启动' }
    }
  }
  return { running: false, owned: true, exe: found.exe, home: found.home, message: '同步服务启动超时' }
}

/** 等服务把待传的字节送完（needFiles==0 且状态 idle），最多等 maxMs */
async function waitIdle(apiKey, folderId, maxMs) {
  const deadline = Date.now() + maxMs
  while (Date.now() < deadline) {
    const { status, json } = await rest(apiKey, `/rest/db/status?folder=${encodeURIComponent(folderId)}`)
    if (status === 200 && json) {
      const need = (json.needFiles ?? 0) + (json.needDeletes ?? 0)
      if (need === 0 && (json.state === 'idle' || json.state === 'paused')) return true
    } else if (status === 403) {
      return true   // 没配 API Key 就不等了，直接关
    }
    await new Promise((r) => setTimeout(r, 700))
  }
  return false
}

/** 优雅关闭：REST shutdown → 兜底 kill */
async function stopOwned(maxWaitMs = 30000) {
  if (!child || stopping) return { stopped: false }
  stopping = true
  const { apiKey, folderId } = homedir ? readConfig(homedir) : { apiKey: '', folderId: '' }
  let synced = true
  if (apiKey && folderId) synced = await waitIdle(apiKey, folderId, maxWaitMs)
  if (apiKey) await rest(apiKey, '/rest/system/shutdown', 'POST', 2000)
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (!child) break
    if (await probe(500) === false) break
  }
  if (child) { try { child.kill() } catch { /* 已退出 */ } }
  child = null
  stopping = false
  return { stopped: true, synced }
}

/** 供界面显示的当前状态；顺带把本机 API Key / 文件夹 ID / 设备 ID 交给界面，省掉手工粘贴 */
async function info(cfg = {}) {
  const up = await probe()
  const home = homedir || locate(cfg)?.home || null
  const conf = home ? readConfig(home) : { apiKey: '', folderId: '' }
  let myID = ''
  if (up && conf.apiKey) {
    const { json } = await rest(conf.apiKey, '/rest/system/status')
    myID = (json?.myID || '').replace(/\s/g, '').toUpperCase()
  }
  return {
    running: up,
    owned: Boolean(child),
    home: home || '',
    apiKey: conf.apiKey,
    folderId: conf.folderId,
    myID,
  }
}

module.exports = { ensure, stopOwned, info, probe, locate }
