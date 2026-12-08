import type { UpdateStatus } from '../storage/updates'

interface Props {
  /** 本机当前版本 */
  version: string
  isAndroid: boolean
  status: UpdateStatus | null
  checking: boolean
  installing: boolean
  msg?: string
  onCheck: () => void
  onInstall: () => void
}

const mb = (n?: number) => (n && n > 0 ? `${(n / 1048576).toFixed(1)} MB` : '大小未知')

/**
 * 局域网更新分发（0.5.6）
 *
 * 不连 GitHub：家长把新包丢进知识库的 `updates/`，Syncthing 一同步，
 * 每台设备打开 App 就能自动发现「有新版本」，手机上点一下直接调起系统安装器。
 */
export default function UpdateCard({
  version, isAndroid, status, checking, installing, msg, onCheck, onInstall,
}: Props) {
  const latest = status?.manifest?.version
  const ready = Boolean(status?.hasUpdate)

  return (
    <>
      <div className="field-label">版本与更新</div>
      <div className="settings-row">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="desc" style={{ marginBottom: 6 }}>
            当前版本 <b>v{version}</b>
            {status?.manifest ? (
              ready ? (
                <> · 知识库里有新版本 <b>v{latest}</b></>
              ) : (
                <> · 已是最新</>
              )
            ) : (
              <> · 知识库里没有更新包</>
            )}
          </div>
          {ready && (
            <div className="desc" style={{ marginBottom: 8 }}>
              {status?.manifest?.notes ? <>{status.manifest.notes}<br /></> : null}
              {isAndroid
                ? <>安装包 {mb(status?.apkSize)}{status?.apkPath ? ` · ${status.apkPath.split('/').pop()}` : ''}；点击安装后，系统会弹确认，需要手动点「继续安装」（国产 ROM 不允许程序代点）。</>
                : <>updates/ 里放的是<b>手机包</b>（电脑安装包一个 80MB，放进去会让每台手机多背一份）。电脑端请运行发布产物里的 Setup / Portable；下面是包所在目录。</>}
              {status?.manifest?.publishedAt ? <><br />发布于 {status.manifest.publishedAt}</> : null}
            </div>
          )}
          {status?.error && (
            <div className="desc" style={{ color: '#b45309', marginBottom: 8 }}>⚠ {status.error}</div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {ready && (
              <button className="btn primary sm" disabled={installing} onClick={onInstall}>
                {installing ? '准备安装…' : isAndroid ? `安装 v${latest}` : `打开安装包目录`}
              </button>
            )}
            <button className="btn sm" disabled={checking} onClick={onCheck}>
              {checking ? '检查中…' : '重新检查'}
            </button>
            <span className="desc">更新包放在知识库 <code>updates/</code> 里，跟着 Syncthing 走，不用连外网</span>
          </div>
          {msg && <p className="hint" style={{ color: 'var(--primary)', marginTop: 8 }}>{msg}</p>}
        </div>
      </div>
    </>
  )
}
