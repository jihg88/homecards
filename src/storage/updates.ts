import { join, type VaultStorage } from './VaultStorage'

/**
 * 局域网更新分发（0.5.6）
 *
 * 背景：GitHub 在国内时通时不通，孩子手机更不可能自己上去下新包。
 * 做法是家长把新包丢进**知识库自己**的 `updates/` 目录，Syncthing 一同步，
 * 每台设备上的 App 就能读到「有新版本」并一键调起系统安装器 —— 全程不出局域网。
 *
 * 目录约定（相对知识库根）：
 *   updates/version.json          清单，见 UpdateManifest
 *   updates/HomeCards-v0.5.6.apk  安卓包（手机用）
 *   updates/HomeCards-Setup-0.5.6.exe  电脑安装包（电脑端只提示，不自动装）
 *
 * 为什么只放「最新一份」：Syncthing 是全量镜像，攒着历史版本会让每台手机都多背几百 MB。
 */
export const UPDATES_DIR = 'updates'
export const MANIFEST_NAME = 'version.json'

export interface UpdateManifest {
  /** 语义化版本，如 0.5.6（用来和本机版本比） */
  version: string
  /** 安卓 versionCode，比版本号更可靠（同版本号重打包时靠它区分） */
  versionCode?: number
  /** 相对知识库根的 apk 路径；缺省时自动在 updates/ 里找最新的 HomeCards-*.apk */
  apk?: string
  /** 电脑安装包文件名（电脑端只用它显示「有新版本」） */
  exe?: string
  /** 一句话更新说明，显示在提示里 */
  notes?: string
  /** 发布人 + 时间，方便孩子问「这是哪来的」 */
  publishedAt?: string
}

export interface UpdateStatus {
  current: string
  manifest: UpdateManifest | null
  hasUpdate: boolean
  /** 解析出来的 apk 绝对路径（不存在/没找到为 undefined） */
  apkPath?: string
  apkSize?: number
  /** 读清单或探测文件时的错误（不打断界面，只用于回报） */
  error?: string
}

/** 逐段数字比较：0.5.10 > 0.5.9（字符串比较会判反） */
export function compareVersion(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[.+-]/)
  const pb = b.replace(/^v/i, '').split(/[.+-]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number(pa[i] ?? 0)
    const y = Number(pb[i] ?? 0)
    if (Number.isNaN(x) || Number.isNaN(y)) {
      // 含非数字段（如 0.5.6-beta）时退回字符串比较，至少不会永远判"没更新"
      const s = String(pa[i] ?? '') .localeCompare(String(pb[i] ?? ''))
      if (s !== 0) return s > 0 ? 1 : -1
      continue
    }
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/** 从 `HomeCards-v0.5.6.apk` 这类文件名里抠出版本号 */
export function versionFromFileName(name: string): string | null {
  const m = name.match(/(\d+\.\d+(?:\.\d+)?)/)
  return m ? m[1] : null
}

export async function readUpdateManifest(
  storage: VaultStorage,
  root: string,
): Promise<UpdateManifest | null> {
  const p = join(root, UPDATES_DIR, MANIFEST_NAME)
  if (!(await storage.exists(p))) return null
  const raw = await storage.read(p)
  const d = JSON.parse(raw) as Partial<UpdateManifest>
  if (!d || typeof d.version !== 'string' || !d.version.trim()) {
    throw new Error('updates/version.json 缺少 version 字段')
  }
  return {
    version: d.version.trim().replace(/^v/i, ''),
    versionCode: typeof d.versionCode === 'number' ? d.versionCode : undefined,
    apk: typeof d.apk === 'string' ? d.apk : undefined,
    exe: typeof d.exe === 'string' ? d.exe : undefined,
    notes: typeof d.notes === 'string' ? d.notes : undefined,
    publishedAt: typeof d.publishedAt === 'string' ? d.publishedAt : undefined,
  }
}

/** 清单里没写 apk 时，去 updates/ 里挑版本号最大的那个包 */
async function findApk(storage: VaultStorage, root: string): Promise<{ path: string; size: number } | null> {
  const dir = join(root, UPDATES_DIR)
  let names: string[] = []
  try { names = await storage.list(dir) } catch { return null }
  const apks = names.filter((n) => /\.apk$/i.test(n) && !n.includes('.sync-conflict-'))
  if (!apks.length) return null
  // 按文件名里的版本号排序，取最新
  apks.sort((a, b) => compareVersion(versionFromFileName(a) ?? '0', versionFromFileName(b) ?? '0'))
  const path = join(dir, apks[apks.length - 1])
  try {
    // 只读长度：读 20MB 内容进内存毫无意义
    const size = await storage.fileSize?.(path)
    return { path, size: size ?? 0 }
  } catch {
    return { path, size: 0 }
  }
}

/**
 * 查一次更新。**任何失败都返回 hasUpdate=false + error**，绝不抛：
 * 这会在每次打开知识库时静默跑一遍，没有 updates 目录是最常见情况。
 */
export async function checkUpdate(
  storage: VaultStorage,
  root: string,
  current: { version: string; versionCode?: number },
  opts: { platform: 'android' | 'desktop' } = { platform: 'desktop' },
): Promise<UpdateStatus> {
  const base: UpdateStatus = { current: current.version, manifest: null, hasUpdate: false }
  let m: UpdateManifest | null = null
  try {
    m = await readUpdateManifest(storage, root)
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e) }
  }
  if (!m) return base

  const newer =
    typeof m.versionCode === 'number' && typeof current.versionCode === 'number'
      ? m.versionCode > current.versionCode
      : compareVersion(m.version, current.version) > 0
  if (!newer) return { ...base, manifest: m }

  if (opts.platform === 'android') {
    if (m.apk) {
      const p = join(root, m.apk)
      // 清单里写了包名，但文件还没同步过来（Syncthing 传 20MB 要一会儿）：
      // 这时候点"安装"只会拿到一个空文件，所以先在这里拦住并说清楚
      if (!(await storage.exists(p))) {
        return { ...base, manifest: m, error: `清单指向 ${m.apk}，但这个文件还没同步到本机，等同步完成再试` }
      }
      const size = (await storage.fileSize?.(p)) ?? 0
      return { ...base, manifest: m, hasUpdate: true, apkPath: p, apkSize: size || undefined }
    }
    const found = await findApk(storage, root)
    if (!found) return { ...base, manifest: m, error: '清单说有新版本，但 updates/ 里没找到 apk' }
    return { ...base, manifest: m, hasUpdate: true, apkPath: found.path, apkSize: found.size || undefined }
  }
  return { ...base, manifest: m, hasUpdate: true }
}

export interface InstallResult {
  launched: boolean
  needsPermission?: boolean
  message: string
}

/**
 * 触发安装。手机上交给原生（复制进 cache → FileProvider → 系统安装器），
 * 电脑上只把包在资源管理器里定位出来（运行中的 exe 无法自替换，让用户自己关掉再装最稳）。
 */
export async function installUpdate(
  status: UpdateStatus,
  platform: 'android' | 'desktop',
): Promise<InstallResult> {
  const api = window.homeCardsAPI
  if (platform === 'android') {
    if (!status.apkPath) return { launched: false, message: '没找到安装包，先在电脑上把新包放进 updates/ 并等同步完成' }
    if (!api?.installApk) return { launched: false, message: '当前版本不支持自助安装，请到文件管理里手动点开安装包' }
    const r = await api.installApk(status.apkPath)
    if (r.needsPermission) {
      return { launched: false, needsPermission: true, message: '已打开「安装未知应用」授权页，允许后回来再点一次安装' }
    }
    return {
      launched: Boolean(r.launched),
      needsPermission: false,
      message: r.launched ? '已调起系统安装器，按提示点「继续安装」' : '系统没接受这次安装，请到文件管理里手动点开安装包',
    }
  }
  const exe = status.manifest?.exe
  const dir = status.apkPath ? status.apkPath.replace(/\/[^/]+$/, '') : null
  if (api?.openFolder) {
    await api.openFolder(dir ?? '')
    return { launched: true, message: exe ? `安装包 ${exe} 已在资源管理器里打开，关掉 HomeCards 后再运行它` : '已打开 updates 目录' }
  }
  return { launched: false, message: '请手动打开知识库的 updates 目录' }
}
