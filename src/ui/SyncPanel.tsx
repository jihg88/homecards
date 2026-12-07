import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_SYNC_CONFIG, loadSyncConfig, saveSyncConfig, syncStatus, triggerSync, probeService, resolveLocalConfig,
  PRESET_ANDROID_PATH, type SyncConfig,
} from '../storage/sync'
import { IS_ANDROID } from '../storage/androidBridge'
import { getStorage } from '../storage/VaultStorage'
import { listConflicts, quarantineConflicts, type ConflictItem } from '../storage/conflicts'
import PairingCard from './PairingCard'

interface Props {
  onClose: () => void
  onSynced?: () => void   // 同步后刷新数据
}

const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export default function SyncPanel({ onClose, onSynced }: Props) {
  const [cfg, setCfg] = useState<SyncConfig>(() => loadSyncConfig())
  const [status, setStatus] = useState<Awaited<ReturnType<typeof syncStatus>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [serviceUp, setServiceUp] = useState<boolean | null>(null)
  const [installed, setInstalled] = useState<boolean | null>(null)
  const [pairOpen, setPairOpen] = useState(false)
  /** 电脑端：开机自启状态 + 当前同步服务是谁拉起来的 */
  const [autoStart, setAutoStart] = useState<boolean | null>(null)
  const [owner, setOwner] = useState<{ running: boolean; owned: boolean } | null>(null)
  // 防呆：设备 ID 是 8 段 Base32（形如 XXXXXXX-XXXXXXX-...），API Key 是随机字符串
  const looksLikeDeviceId = /^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$/i.test(cfg.apiKey.replace(/\s/g, ''))

  const [conflicts, setConflicts] = useState<ConflictItem[] | null>(null)
  const [cleaning, setCleaning] = useState(false)

  /** 扫描冲突副本：它们不会被当成卡片读，但要让孩子看到「有几份、可以收起来」 */
  const scanConflicts = useCallback(async () => {
    try {
      const st = getStorage()
      const root = await st.getVaultPath()
      if (!root) { setConflicts([]); return }
      setConflicts(await listConflicts(st, root))
    } catch {
      setConflicts(null)
    }
  }, [])

  /** 不做删除：统一移进 vault/.conflicts/<时间戳>/，另一版改动随时能翻回来 */
  const cleanConflicts = async () => {
    setCleaning(true)
    try {
      const st = getStorage()
      const root = await st.getVaultPath()
      if (!root) return
      const r = await quarantineConflicts(st, root)
      setMsg(
        r.moved
          ? `已把 ${r.moved} 个冲突副本收进 ${r.dir}（没删，需要时可以翻回来）${r.failed ? `，${r.failed} 个失败` : ''}`
          : '没有可清理的冲突副本',
      )
      await scanConflicts()
    } finally {
      setCleaning(false)
    }
  }

  const cfgRef = useRef(cfg)
  useEffect(() => { cfgRef.current = cfg }, [cfg])

  const refresh = useCallback(async (c?: SyncConfig) => {
    // 注意：这里读的是"最近一次保存的配置"，不是输入框里的实时内容。
    // 以前 refresh 依赖 cfg，输入 API Key 每敲一个字符就发一轮探测（服务没开时每次等 2.5s 超时），
    // 手机上输入框会明显发涩，请求还越堆越多。
    const cur = c ?? cfgRef.current
    const up = await probeService(cur)
    setServiceUp(up)
    setStatus(await syncStatus(cur))
    void scanConflicts()
  }, [scanConflicts])

  useEffect(() => { void refresh() }, [refresh])

  // 设置即改即存，省掉一个「保存设置」按钮（手机上底部按钮太多会挤成两行）
  useEffect(() => { saveSyncConfig(cfg) }, [cfg])

  // 电脑端：读一次开机自启与同步服务的归属（用户常忘的就是"重启后没人拉起它"）
  useEffect(() => {
    if (IS_ANDROID) return
    let alive = true
    ;(async () => {
      const api = window.homeCardsAPI
      try {
        if (api?.getAutoStart) {
          const v = await api.getAutoStart()
          if (alive) setAutoStart(Boolean(v))
        }
        if (api?.syncthingInfo) {
          const info = await api.syncthingInfo()
          if (alive) setOwner({ running: Boolean(info.running), owned: Boolean(info.owned) })
        }
      } catch { /* 读不到就不显示这一块状态 */ }
    })()
    return () => { alive = false }
  }, [])

  const toggleAutoStart = async () => {
    const api = window.homeCardsAPI
    if (!api?.setAutoStart) { setMsg('当前版本不支持设置开机自启'); return }
    try {
      const next = await api.setAutoStart(!autoStart)
      setAutoStart(Boolean(next))
      setMsg(next
        ? '已设为开机自启：以后开机 App 会自己起来，同步服务跟着跑，不必手动点开'
        : '已取消开机自启：开机后需要你自己打开 App（或让 Syncthing 自己那份服务启动）')
    } catch (e) {
      setMsg(`设置失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 手机上先问清楚：Syncthing-Fork 到底装没装，提示语差别很大
  useEffect(() => {
    if (!IS_ANDROID) return
    let alive = true
    ;(async () => {
      const ok = await window.homeCardsAPI?.isSyncthingInstalled?.()
      if (alive) setInstalled(typeof ok === 'boolean' ? ok : null)
    })()
    return () => { alive = false }
  }, [])

  // 电脑端自动补全 API Key / 文件夹 ID（本机 config.xml 能直接读，不必手工粘贴）
  useEffect(() => {
    if (IS_ANDROID || cfg.apiKey) return
    let alive = true
    ;(async () => {
      const merged = await resolveLocalConfig(cfg)
      if (!alive || !merged.apiKey) return
      setCfg(merged)
      saveSyncConfig(merged)
    })()
    return () => { alive = false }
  }, [cfg])

  /** 启动/唤醒同步服务：电脑端由主进程拉起，手机端只能跳到 Syncthing-Fork（系统不允许后台起服务） */
  const wakeService = async () => {
    setMsg('正在启动同步服务…')
    if (!IS_ANDROID) {
      const r = await window.homeCardsAPI?.syncthingEnsure?.()
      setMsg(r?.message ?? '已尝试启动')
      // 给它几秒钟起来
      for (let i = 0; i < 20; i++) {
        await new Promise((res) => setTimeout(res, 500))
        if (await probeService(cfg)) { setServiceUp(true); break }
      }
      void refresh()
      return
    }
    const r = await window.homeCardsAPI?.launchSyncthing?.()
    if (r?.launched) {
      setMsg('已打开 Syncthing-Fork，等它显示「已连接」后回到这里点刷新')
      for (let i = 0; i < 30; i++) {
        await new Promise((res) => setTimeout(res, 1000))
        if (await probeService(cfg)) { setServiceUp(true); setMsg('同步服务已就绪，可以点「立即同步」了'); break }
      }
    } else {
      setMsg('没找到 Syncthing-Fork，请先安装（F-Droid 或 GitHub Releases）')
    }
  }

  /** 手机端：安装 APK 里内置的 Syncthing-Fork（不依赖外网下载） */
  const installSync = async () => {
    setMsg('正在准备内置安装包…')
    const r = await window.homeCardsAPI?.installSyncApp?.()
    if (!r) { setMsg('这台设备不支持自动安装，请手动装 Syncthing-Fork'); return }
    if (r.needsPermission) {
      setMsg('请先允许「安装未知应用」，回到这里再点一次「安装内置同步组件」')
      return
    }
    setMsg('已调起系统安装器：勾选底部「已了解应用的风险检测结果」，再点「继续安装」')
    // 装完后自动探到并刷新状态，最多等 90 秒
    for (let i = 0; i < 45; i++) {
      await new Promise((res) => setTimeout(res, 2000))
      const ok = await window.homeCardsAPI?.isSyncthingInstalled?.()
      if (ok) {
        setInstalled(true)
        setMsg('同步组件已装好，去 Syncthing-Fork 里配对，然后回来点刷新')
        return
      }
    }
  }

  const doSync = async () => {
    setBusy(true)
    setMsg('正在请求同步…')
    try {
      await triggerSync(cfg)
      setMsg('已触发扫描，正在同步…')
      // 轮询直到空闲（最多 ~12 秒）
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 1000))
        const s = await syncStatus(cfg)
        setStatus(s)
        if (!s.syncing) { setMsg('同步就绪'); break }
      }
      onSynced?.()
    } catch (e) {
      setMsg(`同步失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const copyPresetPath = async () => {
    const ok = await copy(PRESET_ANDROID_PATH)
    setMsg(ok ? '文件夹路径已复制，粘到 Syncthing-Fork 接受共享时的路径框' : '复制失败，请手动输入')
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ width: 560 }}>
        <div className="modal-head">
          <span>🔄 多端同步（本地点对点）</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <p className="hint" style={{ marginTop: 0 }}>
            采用 Syncthing 点对点同步，数据只在你的设备间直传，不经过任何云端。<b>设备之间靠「设备 ID」配对，而不是下面的 API Key</b>——
            API Key 只是让本 App 控制<i>这台设备自己</i>的 Syncthing（触发扫描、看进度），每台设备各不相同。
            两台设备只要各自联网就能同步，<b>不在同一个 WiFi、跨互联网也能传</b>（Syncthing 走全球发现 + 中继）；
            只是点对点没有云端暂存，对方关机时改动会排队，等它下次上线自动补上。
          </p>
          <div className="sync-status">
            <span className={`sync-dot ${status?.online ? 'on' : ''}`} />
            <b>{status?.state ?? '检测中…'}</b>
            <span className="hint">{status?.detail ?? ''}</span>
          </div>
          {serviceUp === false && (
            <div className="sync-offline">
              <b>{IS_ANDROID && installed === false ? '这台手机还没装 Syncthing-Fork' : '同步服务没在运行'}</b>
              <span className="hint">
                {IS_ANDROID
                  ? installed === false
                    ? '安装包已经打包在本 App 里，点一下就地安装，不用联网下载（国内连不上 F-Droid）。'
                    : 'Syncthing-Fork 没在运行（多半被系统清掉了）。点右边唤起它，等它跑起来再同步。'
                  : '电脑上的 Syncthing 没起来，点右边由 App 启动它。'}
              </span>
              {IS_ANDROID && installed === false ? (
                <button
                  className="btn sm primary"
                  onClick={() => void installSync()}
                >
                  安装内置同步组件
                </button>
              ) : (
                <button className="btn sm primary" onClick={() => void wakeService()}>
                  {IS_ANDROID ? '唤醒 Syncthing-Fork' : '启动同步服务'}
                </button>
              )}
            </div>
          )}
          {status?.syncing && <div className="progress" style={{ margin: '10px 0' }}><div style={{ width: '45%' }} /></div>}
          {conflicts && conflicts.length > 0 && (
            <div className="sync-offline conflict">
              <b>{conflicts.length} 个冲突副本</b>
              <span className="hint">
                两台设备离线时都改过同一个文件，Syncthing 就把其中一版改名留成
                <code> .sync-conflict-… </code>。这些副本<b>不会</b>被当成卡片或用户读进来，
                只是占地方。点右边收进隔离区（不删除，随时可翻回来）。
              </span>
              <button className="btn sm primary" onClick={() => void cleanConflicts()} disabled={cleaning}>
                {cleaning ? '处理中…' : '收进隔离区'}
              </button>
            </div>
          )}
          {serviceUp === true && !cfg.apiKey && (
            <div className="sync-offline">
              <b>服务在跑，但还没填这台设备的 API Key</b>
              <span className="hint">
                {IS_ANDROID
                  ? '在 Syncthing-Fork 里「☰ → 设置 → Syncthing 选项 → Syncthing API key」长按复制，回来粘到下面的输入框。'
                  : '电脑端会自动读取，读不到时到 Syncthing 网页「操作 → 显示 API 密钥」复制。'}
              </span>
              {IS_ANDROID && (
                <button className="btn sm primary" onClick={() => void window.homeCardsAPI?.launchSyncthing?.()}>
                  去 Syncthing-Fork 取 Key
                </button>
              )}
            </div>
          )}

          <div className="field-label" style={{ marginTop: 18 }}>本机 Syncthing 连接设置（电脑和手机各填各的，不是共用一份）</div>
          <div className="editor-grid" style={{ marginBottom: 8 }}>
            <label>服务地址（固定为本机，不要改）
              <input
                value={cfg.host}
                onChange={(e) => setCfg({ ...cfg, host: e.target.value })}
                placeholder="http://127.0.0.1:8384"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
            <label>本机的 API Key（Syncthing 网页 → 操作 → 显示 API 密钥）
              <input
                type="password"
                value={cfg.apiKey}
                onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
                placeholder="粘贴这台设备自己的 API Key"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
            <label>文件夹 ID（留空会自动识别）
              <input
                value={cfg.folderId}
                onChange={(e) => setCfg({ ...cfg, folderId: e.target.value })}
                placeholder="homecards"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
          </div>
          {looksLikeDeviceId && (
            <p className="hint" style={{ color: '#c2410c', fontWeight: 600, marginTop: 0 }}>
              ⚠ 这一串是「设备 ID」，不是 API Key！设备 ID 只在 Syncthing 里添加设备时用；
              这里要填的是 Syncthing 网页「操作 → 显示 API 密钥」里那串随机字符（没有连字符）。
            </p>
          )}
          <p className="hint" style={{ marginTop: 0 }}>
            <code>127.0.0.1</code> 是每台设备「自己访问自己」的回环地址：App 通过它控制本机 Syncthing，
            不是设备间传数据的地址，所以不用改成局域网 IP，也不影响远程同步。真正的跨设备传输由 Syncthing 用设备 ID 自己完成。
          </p>

          <div className="sync-guide">
            <div className="field-label">初次连接步骤（家长做一次，孩子以后只点同步）</div>
            <ol>
              <li>手机装 <b>Syncthing-Fork</b> → 「设备」→ 添加远程设备 → 填电脑的设备 ID。
                电脑设备 ID 在电脑 Syncthing 网页 <code>http://127.0.0.1:8384</code>（操作 → 显示 ID）或电脑端本 App 的同步面板里查看，<b>不要预置在代码里</b>。
                电脑网页弹出新设备 → 点接受。<b>这一步用设备 ID，不是 API Key。</b></li>
              <li>电脑网页把「HomeCards 知识库」共享给手机；手机 Syncthing-Fork 弹「新文件夹」→ 接受。
                <b>路径必须选</b> <code>{PRESET_ANDROID_PATH}</code>（文件管理器里显示为「内部存储/HomeCards/vault」），
                <b>不要点弹窗里的「使用默认路径」</b>——那是电脑的 Windows 路径，手机上没有。文件夹 ID 保持 <code>homecards</code>。</li>
              <li>等手机端同步到 100%（电脑上全部文件到位），再打开 HomeCards App。App 检测到空目录会停在「等待电脑端同步」，
                不会自己造空库。确认同步完点「重新检查」即可进入。</li>
              <li>各设备填<b>自己</b>的 API Key（每台设备都不一样，在各自 Syncthing 的「操作 → 显示 API 密钥」或 Syncthing-Fork「☰ → 设置 → Syncthing 选项 → Syncthing API key」里复制）。
                服务地址两端保持 <code>127.0.0.1:8384</code>。</li>
              <li>点「刷新状态」确认「已连接 1 台设备」，之后点「立即同步」；手机端也可以直接在页面顶部下拉同步。</li>
            </ol>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0 4px' }}>
              <button className="btn sm" onClick={() => void copyPresetPath()}>📋 复制手机文件夹路径</button>
            </div>
            <p className="hint">首次配对后 Syncthing 会自动后台同步；App 里的按钮只是手动触发和看进度。<b>设备数量没有限制</b>——自己的手机、电脑、孩子手机，以后再加 NAS 或更多安卓设备都可以，每台都用同一套「加设备 ID + 共享文件夹」流程即可。跨 WiFi / 跨互联网也能同步（走中继时速度会慢些）。</p>
          </div>
          <div className="field-label" style={{ marginTop: 18 }}>让同步自己跑起来（自启与后台）</div>
          {IS_ANDROID ? (
            <ul className="hint" style={{ margin: '0 0 10px 18px', lineHeight: 1.9 }}>
              <li>Syncthing-Fork → ☰ → 设置 → 运行条件：打开「开机启动」和「保持后台运行」（有的版本叫「始终在后台运行」）。</li>
              <li>系统设置 → 应用 → Syncthing-Fork → 电池：改成「无限制」；再到各家的「自启动管理 / 权限管理」里允许它自启
                （vivo、OPPO、小米、华为都要单独开一次，否则熄屏一会儿就被清掉）。</li>
              <li>最近任务列表里给 Syncthing-Fork 加锁，别让「一键清理」顺手清掉。</li>
              <li>被清掉也不怕：在 App 里下拉同步会自动把它唤起（系统不允许 App 在后台直接起服务，只能唤起）。</li>
            </ul>
          ) : (
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={Boolean(autoStart)}
                    disabled={autoStart === null}
                    onChange={() => void toggleAutoStart()}
                  />
                  开机自动启动 HomeCards（顺带拉起本机 Syncthing）
                </label>
                <div className="desc">
                  开机后不用手动点开 App，同步就会自己开始跑。当前同步服务：
                  {owner == null
                    ? '检测中…'
                    : owner.owned
                      ? '由本 App 启动（关掉 App 时会把这次启动的实例一起收好）'
                      : owner.running
                        ? '外部已有实例在跑（可能是系统服务或你自己开的，App 不会去关它）'
                        : '没在运行'}
                </div>
              </div>
            </div>
          )}
          {msg && <p className="hint" style={{ color: 'var(--primary)' }}>{msg}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => void refresh()}>刷新状态</button>
          <button className="btn" onClick={() => setPairOpen(true)}>📇 配对卡</button>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={doSync} disabled={busy}>{busy ? '同步中…' : '🔄 立即同步'}</button>
        </div>
      </div>
      {pairOpen && <PairingCard cfg={cfg} onClose={() => { setPairOpen(false); void refresh() }} />}
    </div>
  )
}
