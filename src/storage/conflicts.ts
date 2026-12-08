import { join, type VaultStorage } from './VaultStorage'

/**
 * Syncthing 的冲突副本命名固定为：
 *   <原名>.sync-conflict-YYYYMMDD-HHMMSS-<设备ID>.<扩展名>
 * 它表示「两台设备离线期间都改过同一个文件」，Syncthing 不敢替你决定谁赢，
 * 就把其中一版改名留下来。这类文件绝不能被当成正常数据读取：
 * 卡片会被读成第二张同名卡，用户状态会被当成第二个用户。
 */
export const CONFLICT_MARK = '.sync-conflict-'

export function isConflictName(name: string): boolean {
  return name.includes(CONFLICT_MARK)
}

export interface ConflictItem {
  /** 相对 vault 的目录，根目录为空串 */
  dir: string
  name: string
  path: string
}

/**
 * 扫描整个库里的冲突副本。
 *
 * 0.5.6 起改成**递归**扫描（层数上限 3）：0.5.4 把配置拆成了
 * `users/<uid>/deck/bind/<分区>.json`、`deck/daily/<设备>.json` 这种三层结构，
 * 原来只手扫 `users/<uid>/` 一层，深处的冲突副本一个都看不见 ——
 * 用户会觉得"冲突文件还在，但清理按钮说没有"。
 */
export const MAX_SCAN_DEPTH = 3

export async function listConflicts(storage: VaultStorage, root: string): Promise<ConflictItem[]> {
  const out: ConflictItem[] = []
  const walk = async (dir: string, depth: number) => {
    let names: string[] = []
    try {
      names = await storage.list(join(root, dir))
    } catch {
      return // 目录不存在 / 没有权限，跳过
    }
    for (const n of names) {
      if (isConflictName(n)) {
        out.push({ dir, name: n, path: join(root, dir, n) })
        continue
      }
      // 素材目录不递归：里面是图片音频，不会有冲突副本以外的东西要扫，递归只会拖慢
      if (dir === 'assets' || depth >= MAX_SCAN_DEPTH) continue
      // 没有扩展名的一律当目录试一次；storage.list 失败就自然跳过
      if (n.includes('.')) continue
      await walk(dir ? `${dir}/${n}` : n, depth + 1)
    }
  }
  await walk('', 0)
  return out
}

const TEXT_EXT = /\.(json|md|txt|csv|tsv|log)$/i

/**
 * 隔离区放在知识库**同级**目录（vault 的上一级 `_conflicts/`），不能放 vault 里面：
 * 放里面会被 Syncthing 当成正常文件同步到每一台设备，越攒越大且谁也删不掉；
 * 而且别的设备上的 App 根本不会扫那个子目录，等于三台机器各存一份看不见的垃圾。
 */
function quarantineRoot(root: string): string {
  const clean = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const cut = clean.lastIndexOf('/')
  // 没有上一级（极少见）就退回知识库内部，至少不会写失败
  if (cut <= 0) return `${clean}/_conflicts`
  return `${clean.slice(0, cut)}/_conflicts`
}

/**
 * 把冲突副本移进隔离区 `_conflicts/<时间戳>/<原路径>`，而不是直接删除。
 * 冲突的另一版往往带着另一台设备上的改动，直接删掉就真的找不回来了。
 */
export async function quarantineConflicts(
  storage: VaultStorage,
  root: string,
): Promise<{ moved: number; failed: number; dir: string }> {
  const items = await listConflicts(storage, root)
  // 用本地时间命名，和文件名里 Syncthing 的写法一致，用户看目录时不会差 8 小时
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const outRoot = quarantineRoot(root)
  const dir = `${outRoot}/${stamp}`
  let moved = 0
  let failed = 0
  for (const it of items) {
    const rel = it.dir ? `${it.dir}/${it.name}` : it.name
    try {
      if (TEXT_EXT.test(it.name)) {
        await storage.write(`${dir}/${rel}`, await storage.read(it.path))
      } else {
        await storage.writeBinary(`${dir}/${rel}`, await storage.readBinary(it.path))
      }
      await storage.remove(it.path)
      moved++
    } catch {
      failed++
    }
  }
  return { moved, failed, dir: `_conflicts/${stamp}` }
}
