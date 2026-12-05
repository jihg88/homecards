import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_SYNC_CONFIG, loadSyncConfig, saveSyncConfig, syncStatus, triggerSync, type SyncConfig,
} from '../storage/sync'

interface Props {
  onClose: () => void
  onSynced?: () => void   // 同步后刷新数据
}

export default function SyncPanel({ onClose, onSynced }: Props) {
  const [cfg, setCfg] = useState<SyncConfig>(() => loadSyncConfig())
  const [status, setStatus] = useState<Awaited<ReturnType<typeof syncStatus>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // 防呆：设备 ID 是 8 段 Base32（形如 XXXXXXX-XXXXXXX-...），API Key 是随机字符串
  const looksLikeDeviceId = /^[A-Z2-7]{7}(-[A-Z2-7]{7}){7}$/i.test(cfg.apiKey.replace(/\s/g, ''))

  const refresh = useCallback(async () => {
    setStatus(await syncStatus(cfg))
  }, [cfg])

  useEffect(() => { void refresh() }, [refresh])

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
          {status?.syncing && <div className="progress" style={{ margin: '10px 0' }}><div style={{ width: '45%' }} /></div>}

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
              <li>电脑运行项目里的「5-配置Syncthing.bat」，生成的 <code>syncthing-info.txt</code> 里有<b>电脑设备 ID</b> 和电脑的 API Key。</li>
              <li>手机安装 <b>Syncthing-Fork</b> → 「设备」→ 添加远程设备 → 粘贴/扫码电脑设备 ID；电脑网页 <code>http://127.0.0.1:8384</code> 会弹出新设备 → 点接受。<b>这一步用的是设备 ID，不是 API Key。</b></li>
              <li>电脑网页把「HomeCards 知识库」共享给手机；手机 Syncthing-Fork 会弹出「新文件夹」→ 点接受，路径填 <code>/storage/emulated/0/HomeCards/vault</code>（即内部存储根目录下的 HomeCards/vault，手机 App 也固定用这个目录）。文件夹 ID 保持 <code>homecards</code>。</li>
              <li>各设备填<b>自己</b>的 API Key：电脑填上面那个；手机在 Syncthing-Fork 的「☰ → 设置 → Syncthing 选项 → Syncthing API key」点一下复制。服务地址两端都保持默认 <code>127.0.0.1:8384</code>。</li>
              <li>两端都点「刷新状态」确认「已连接 1 台设备」，之后点「立即同步」即可。</li>
            </ol>
            <p className="hint">首次配对后 Syncthing 会自动后台同步；App 里的按钮只是手动触发和看进度。<b>设备数量没有限制</b>——自己的手机、电脑、孩子手机，以后再加 NAS 或更多安卓设备都可以，每台都用同一套「加设备 ID + 共享文件夹」流程即可。跨 WiFi / 跨互联网也能同步（走中继时速度会慢些）。</p>
          </div>
          {msg && <p className="hint" style={{ color: 'var(--primary)' }}>{msg}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={refresh}>刷新状态</button>
          <button className="btn" onClick={() => { saveSyncConfig(cfg); setMsg('设置已保存') }}>保存设置</button>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={doSync} disabled={busy}>{busy ? '同步中…' : '🔄 立即同步'}</button>
        </div>
      </div>
    </div>
  )
}
