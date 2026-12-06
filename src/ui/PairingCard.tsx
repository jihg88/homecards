import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { getMyDeviceId, probeService, resolveLocalConfig, type SyncConfig } from '../storage/sync'
import { PRESET_ANDROID_PATH } from '../storage/sync'
import { IS_ANDROID } from '../storage/androidBridge'

interface Props {
  cfg: SyncConfig
  onClose: () => void
}

const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

/** 配对卡：把电脑端设备 ID 做成二维码，手机扫一下就完成配对，省掉手抄那串 ID */
export default function PairingCard({ cfg, onClose }: Props) {
  const [myId, setMyId] = useState('')
  const [qr, setQr] = useState('')
  const [err, setErr] = useState('')
  const [tip, setTip] = useState('')

  useEffect(() => {
    let alive = true
    ;(async () => {
      // 电脑端能自动从本机 Syncthing 配置补出 API Key，用户不用手填
      const merged = await resolveLocalConfig(cfg)
      if (!(await probeService(merged))) {
        if (alive) setErr('本机同步服务没在运行，先把 Syncthing 起来再打开这张卡')
        return
      }
      if (!merged.apiKey) {
        if (alive) setErr('还没填本机 API Key，读不到设备 ID（Syncthing 网页 → 操作 → 显示 API 密钥）')
        return
      }
      try {
        const id = await getMyDeviceId(merged)
        if (!alive || !id) { if (alive) setErr('没读到设备 ID'); return }
        setMyId(id)
        const url = await QRCode.toDataURL(id, {
          margin: 1,
          width: 260,
          errorCorrectionLevel: 'M',
          color: { dark: '#000000', light: '#ffffff' },
        })
        if (alive) setQr(url)
      } catch (e) {
        if (alive) setErr(`读取失败：${e instanceof Error ? e.message : String(e)}`)
      }
    })()
    return () => { alive = false }
  }, [cfg])

  const doCopy = async (text: string, what: string) => {
    setTip((await copy(text)) ? `${what}已复制` : '复制失败，请长按手动选择')
    window.setTimeout(() => setTip(''), 2200)
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ width: 520 }}>
        <div className="modal-head">
          <span>📇 配对卡</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {err ? (
            <p className="hint" style={{ color: '#c2410c', marginTop: 0 }}>{err}</p>
          ) : (
            <>
              <p className="hint" style={{ marginTop: 0 }}>
                {IS_ANDROID ? (
                  <>把这台手机的 ID 交给电脑用：电脑 Syncthing 网页右下角 <b>添加远程设备</b> → 点 ID 输入框旁的<b>扫码按钮</b>扫下面这张码，
                    或直接粘贴 ID。扫完记得在<b>这台手机</b>上确认「新设备」请求。</>
                ) : (
                  <>在孩子的手机上打开 <b>Syncthing-Fork</b> → 「设备」→ 右上角 <b>+</b> → 点设备 ID 输入框旁的<b>扫码按钮</b>，扫下面这张码即可，
                    不用手抄那串带连字符的 ID。</>
                )}
              </p>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{
                  width: 176, height: 176, background: '#ffffff', borderRadius: 10, padding: 8,
                  border: '1px solid var(--border)', display: 'grid', placeItems: 'center', flex: '0 0 auto',
                }}>
                  {qr ? <img src={qr} alt="设备 ID 二维码" style={{ width: 160, height: 160, display: 'block' }} /> : <span className="hint" style={{ color: '#666' }}>生成中…</span>}
                </div>
                <div style={{ minWidth: 240, flex: 1 }}>
                  <div className="field-label">{IS_ANDROID ? '这台手机的设备 ID' : '这台电脑的设备 ID'}</div>
                  <div className="pair-id">{myId}</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <button className="btn sm" onClick={() => void doCopy(myId, '设备 ID ')}>📋 复制设备 ID</button>
                    <button className="btn sm" onClick={() => void doCopy(PRESET_ANDROID_PATH, '手机路径 ')}>📋 复制手机文件夹路径</button>
                  </div>
                </div>
              </div>

              <div className="field-label" style={{ marginTop: 18 }}>{IS_ANDROID ? '两端要填的两处' : '手机端要填的两处'}</div>
              <table className="pair-table">
                <tbody>
                  <tr><td>设备 ID</td><td>扫上面的码，或粘贴 <code>{myId || '…'}</code></td></tr>
                  <tr><td>文件夹 ID</td><td><code>{cfg.folderId || 'homecards'}</code>（接受共享时保持默认即可）</td></tr>
                  <tr><td>文件夹路径</td><td><code>{PRESET_ANDROID_PATH}</code></td></tr>
                </tbody>
              </table>

              <div className="field-label" style={{ marginTop: 14 }}>顺序（只需做一次）</div>
              <ol className="pair-steps">
                {IS_ANDROID ? (
                  <>
                    <li>电脑网页「添加远程设备」扫码或粘贴这个 ID。</li>
                    <li>这台手机收到「新设备」请求 → 接受。</li>
                    <li>电脑把「HomeCards 知识库」共享给这台手机。</li>
                    <li>手机接受文件夹邀请，<b>路径选</b> <code>{PRESET_ANDROID_PATH}</code>，等同步到 100%。</li>
                  </>
                ) : (
                  <>
                    <li>手机扫码添加这台电脑 → <b>回到电脑</b>的 Syncthing 网页，弹出的「新设备」点接受。</li>
                    <li>电脑网页打开「HomeCards 知识库」→ 选项 → 共享 → 勾选那台手机。</li>
                    <li>手机收到「文件夹邀请」→ 接受，<b>路径务必选</b> <code>{PRESET_ANDROID_PATH}</code>，别用默认路径。</li>
                    <li>等手机同步到 100%，再打开 HomeCards。</li>
                  </>
                )}
              </ol>
              <p className="hint">
                设备 ID 相当于公钥标识，不是密码；但发到群里或截图前最好打码。
                这张卡只在本地生成二维码，不会把 ID 发给任何第三方。
              </p>
            </>
          )}
          {tip && <p className="hint" style={{ color: 'var(--primary)' }}>{tip}</p>}
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
        </div>
      </div>
    </div>
  )
}
