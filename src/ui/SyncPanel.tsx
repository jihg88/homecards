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
            采用 Syncthing 点对点同步，数据只在你的设备间直传，不经过任何云端。<b>点对点的前提是两端设备都开着且联网</b>——
            比如手机想同步，电脑（或手机）上的 Syncthing 也要在线，它才能把改动传过去；电脑关机时手机端会等下次电脑上线再自动补上。
            家长在电脑和手机上各配置一次配对后，孩子以后只需打开 App 点「立即同步」。
          </p>
          <div className="sync-status">
            <span className={`sync-dot ${status?.online ? 'on' : ''}`} />
            <b>{status?.state ?? '检测中…'}</b>
            <span className="hint">{status?.detail ?? ''}</span>
          </div>
          {status?.syncing && <div className="progress" style={{ margin: '10px 0' }}><div style={{ width: '45%' }} /></div>}

          <div className="field-label" style={{ marginTop: 18 }}>Syncthing 连接设置（电脑和手机各填一次）</div>
          <div className="editor-grid" style={{ marginBottom: 8 }}>
            <label>服务地址
              <input
                value={cfg.host}
                onChange={(e) => setCfg({ ...cfg, host: e.target.value })}
                placeholder="http://127.0.0.1:8384"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
            <label>API Key（在 Syncthing Web 界面 → 操作 → 显示 API 密钥 获取）
              <input
                type="password"
                value={cfg.apiKey}
                onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
                placeholder="粘贴 API Key"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
            <label>共享文件夹标签
              <input
                value={cfg.folderId}
                onChange={(e) => setCfg({ ...cfg, folderId: e.target.value })}
                placeholder="default"
                style={{ padding: 7, border: '1px solid var(--border)', borderRadius: 6 }}
              />
            </label>
          </div>

          <div className="sync-guide">
            <div className="field-label">懒人配置步骤（家长做一次，孩子以后只点同步）</div>
            <ol>
              <li>电脑运行项目里的「5-配置Syncthing.bat」，自动生成配置并显示电脑的设备 ID / 二维码。</li>
              <li>手机安装 <b>Syncthing-Fork</b> APK，打开后点「显示设备 ID」，让电脑扫码添加手机；手机端也扫码添加电脑。</li>
              <li>电脑端把知识库文件夹共享给手机，手机端接受并选择同一目录（建议手机存到 <code>Android/data/.../vault</code> 或内部存储根目录）。</li>
              <li>在下面填入两端 Syncthing 的 API Key（Web 界面 → 操作 → 显示 API 密钥），即可在本 App 点「立即同步」。</li>
            </ol>
            <p className="hint">首次配对后，以后 Syncthing 会自动后台同步；App 里的按钮用于手动触发和查看状态。<b>设备数量没有限制</b>——自己的手机、电脑、孩子手机，以后再加 NAS 或更多安卓设备都可以。未来接家庭 NAS 时，只需把 NAS 加为第三个设备，这套设置不用改。</p>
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
