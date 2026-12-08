import { useEffect, useMemo, useRef, useState } from 'react'
import type { Card, NoteTypes, Tree } from '../core/model'
import { cardsInBranch, descendantsOf, partitionRankMap } from '../core/filter'
import type { VaultStorage } from '../storage/VaultStorage'
import { listDownloadFiles, pickImportFile, readDownloadFile, saveExportFile, type DownloadFile } from '../storage/fileBridge'
import { IS_ANDROID } from '../storage/androidBridge'
import {
  applyImport, buildPack, guessMap, parseImported,
  type ImportResult, type ParsedImport,
} from '../storage/pack'
import type { DeckDefaults, DeckStateFile } from '../storage/decks'

interface Props {
  tree: Tree
  cards: Card[]
  noteTypes: NoteTypes
  selectedNode: string | null
  storage: VaultStorage
  root: string
  userId: string
  deviceId: string
  deckState: DeckStateFile
  deckDefaults: DeckDefaults
  onClose: () => void
  onImported: () => void
  /** 转到「从 Anki 导入」（0.6.0）；手机端没有 AnkiConnect 入口时可以不传 */
  onOpenAnki?: () => void
}

type Tab = 'export' | 'import'

export default function PackDialog(props: Props) {
  const { tree, cards, selectedNode, storage, root, userId, deviceId, deckState, deckDefaults, noteTypes, onClose, onImported, onOpenAnki } = props
  const [tab, setTab] = useState<Tab>('export')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [roots, setRoots] = useState<Set<string>>(() => new Set(selectedNode ? [selectedNode] : []))
  const [incAssets, setIncAssets] = useState(true)
  const [incPresets, setIncPresets] = useState(true)
  const [incProgress, setIncProgress] = useState(false)
  const [picked, setPicked] = useState<{ name: string; parsed: ParsedImport } | null>(null)
  const [downloads, setDownloads] = useState<DownloadFile[]>([])
  const [target, setTarget] = useState<string | null>(selectedNode)
  const [duplicate, setDuplicate] = useState<'merge' | 'overwrite' | 'skip'>('skip')
  const [impAssets, setImpAssets] = useState(true)
  const [impProgress, setImpProgress] = useState(false)
  const [map, setMap] = useState<Record<string, string>>({})
  const [cardType, setCardType] = useState('standard')
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // 手机上结果提示会落在滚动区底部之外，出现后自动滚过去，省得用户以为没反应
  useEffect(() => {
    if (!msg) return
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msg])

  // 分区列表按树的前序遍历（父在前、子紧随），与侧边栏一致；
  // 0.5.2 用的是全局按名称排序，会出现「小学」排在它的子分区后面的怪顺序。
  const nodes = useMemo(() => {
    const rank = partitionRankMap(tree)
    return [...tree.nodes].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  }, [tree])
  const depthOf = (id: string) => {
    let d = 0, cur = nodes.find((n) => n.id === id)?.parent ?? null
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) { guard.add(cur); d++; cur = nodes.find((n) => n.id === cur)?.parent ?? null }
    return d
  }

  const toggleRoot = (id: string) => {
    setRoots((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const doExport = async () => {
    if (!roots.size) { setMsg('请先勾选至少一个分区'); return }
    setBusy(true); setMsg('正在打包…')
    try {
      const bytes = await buildPack(storage, root, { tree, noteTypes, cards, deckState, deckDefaults }, {
        rootIds: [...roots], includeAssets: incAssets, includePresets: incPresets,
        includeProgress: incProgress, userId, deviceId,
      })
      const name = `HomeCards牌组-${new Date().toISOString().slice(0, 10)}.homecards`
      await saveExportFile(name, bytes)
      // 张数按整棵子树算（含子分区）；只算直属会让「小学」显示 0 张，看着像空包
      const included = new Set<string>()
      for (const r of roots) for (const id of descendantsOf(tree, r)) included.add(id)
      const count = cards.filter((c) => c.partition && included.has(c.partition)).length
      setMsg(`已导出 ${bytes.length.toLocaleString()} 字节 · ${count} 张卡`)
    } catch (e) {
      setMsg(`导出失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const doPick = async () => {
    setBusy(true); setMsg('正在读取文件…')
    try {
      const f = await pickImportFile()
      if (!f) { setMsg('已取消选择'); return }
      const parsed = parseImported(f.name, f.bytes)
      setPicked({ name: f.name, parsed })
      if (parsed.kind === 'table') setMap(guessMap(parsed.headers))
      setMsg(parsed.kind === 'pack'
        ? `已读取牌组包：${parsed.manifest.cardCount} 张卡 · ${parsed.manifest.nodeCount} 个分区`
        : `已读取表格：${parsed.rows.length} 行，请核对字段映射`)
    } catch (e) {
      setPicked(null)
      setMsg(`读取失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const loadDownloads = async () => {
    setBusy(true)
    try { setDownloads(await listDownloadFiles()) }
    catch (e) { setMsg(`读取下载目录失败：${e instanceof Error ? e.message : String(e)}`) }
    finally { setBusy(false) }
  }

  useEffect(() => { if (tab === 'import' && IS_ANDROID) void loadDownloads() }, [tab])

  const pickDownload = async (f: DownloadFile) => {
    setBusy(true); setMsg('正在读取文件…')
    try {
      const bytes = await readDownloadFile(f.path)
      const parsed = parseImported(f.name, bytes)
      setPicked({ name: f.name, parsed })
      if (parsed.kind === 'table') setMap(guessMap(parsed.headers))
      setMsg(parsed.kind === 'pack'
        ? `已读取牌组包：${parsed.manifest.cardCount} 张卡 · ${parsed.manifest.nodeCount} 个分区`
        : `已读取表格：${parsed.rows.length} 行，请核对字段映射`)
    } catch (e) {
      setPicked(null)
      setMsg(`读取失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const doImport = async () => {
    if (!picked) { setMsg('请先选择文件'); return }
    setBusy(true); setMsg('正在导入…')
    try {
      const r: ImportResult = await applyImport(storage, root, picked.parsed, {
        targetParent: target, duplicate, includeAssets: impAssets, includeProgress: impProgress,
        map, cardType, deviceId, userId,
      }, { tree, cards, deckDefaults, deckState })
      setMsg(`完成：新增 ${r.added} 张 · 覆盖 ${r.overwritten} 张 · 跳过 ${r.skipped} 张 · 分区 ${r.nodes} 个 · 媒体 ${r.assets} 个${r.messages.length ? `。${r.messages.join('')}` : ''}`)
      if (r.added || r.overwritten) window.setTimeout(onImported, 500)
    } catch (e) {
      setMsg(`导入失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const parentOptions = (
    <>
      <option value="">（未分区 / 顶层）</option>
      {nodes.map((n) => <option key={n.id} value={n.id}>{'　'.repeat(depthOf(n.id))}{n.name}</option>)}
    </>
  )

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="modal" style={{ width: 760, maxWidth: '97vw' }}>
        <div className="modal-head">
          <span>📦 牌组打包与导入</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} disabled={busy}>✕</button>
        </div>
        <div className="modal-body" ref={bodyRef}>
          <div className="tabs">
            <button className={tab === 'export' ? 'active' : ''} onClick={() => setTab('export')}>导出牌组</button>
            <button className={tab === 'import' ? 'active' : ''} onClick={() => setTab('import')}>导入牌组 / 表格</button>
          </div>

          {tab === 'export' ? (
            <>
              <p className="hint" style={{ marginTop: 0 }}>勾选要打包的分区（含子分区）。包是标准 ZIP，可用系统解压工具查看。</p>
              <div className="filter-list" style={{ maxHeight: 260 }}>
                {nodes.map((n) => (
                  <label className="filter-item" key={n.id} style={{ paddingLeft: 12 + depthOf(n.id) * 18 }}>
                    <input type="checkbox" checked={roots.has(n.id)} onChange={() => toggleRoot(n.id)} />
                    <span>{n.name}</span>
                    <div className="spacer" />
                    <small>{cardsInBranch(cards, tree, n.id).length} 张</small>
                  </label>
                ))}
              </div>
              <div className="filter-rules" style={{ marginTop: 12 }}>
                <label className="checkbox"><input type="checkbox" checked={incAssets} onChange={(e) => setIncAssets(e.target.checked)} /> 包含图片 / 音频</label>
                <label className="checkbox"><input type="checkbox" checked={incPresets} onChange={(e) => setIncPresets(e.target.checked)} /> 包含学习方案 / 分区默认</label>
                <label className="checkbox"><input type="checkbox" checked={incProgress} onChange={(e) => setIncProgress(e.target.checked)} /> 包含当前用户进度</label>
              </div>
            </>
          ) : (
            <>
              <p className="hint" style={{ marginTop: 0 }}>支持 <code>.homecards</code> / <code>.zip</code> / <code>.csv</code> / <code>.json</code>。导入前会先读取并让你确认策略。</p>
              {onOpenAnki && (
                <div className="import-row" style={{ marginTop: 0, marginBottom: 10, gap: 10 }}>
                  <button className="btn sm" onClick={onOpenAnki} disabled={busy}>🅰 从本机 Anki 导入</button>
                  <span className="hint">连着本机 Anki（AnkiConnect）直接取牌组，不用先导出 .apkg</span>
                </div>
              )}
              {IS_ANDROID ? (
                <>
                  <button className="btn sm" onClick={loadDownloads} disabled={busy}>🔄 刷新下载目录</button>
                  {downloads.length === 0 ? (
                    <p className="hint">下载目录里没有找到 .homecards / .zip / .csv / .json 文件。导入前请先把文件放到手机的「下载」目录。</p>
                  ) : (
                    <div className="filter-list" style={{ maxHeight: 180, marginTop: 8 }}>
                      {downloads.map((f) => (
                        <button className="filter-item" key={f.path} style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, cursor: 'pointer' }} onClick={() => void pickDownload(f)} disabled={busy}>
                          <span>{f.name}</span><div className="spacer" /><small>{(f.size / 1024).toFixed(0)} KB</small>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <button className="btn" onClick={doPick} disabled={busy}>📂 选择文件…</button>
              )}
              {picked && (
                <>
                  <p className="hint"><b>{picked.name}</b></p>
                  <div className="import-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <label className="field-label" style={{ margin: 0 }}>导入到</label>
                    <select value={target ?? ''} onChange={(e) => setTarget(e.target.value || null)}>{parentOptions}</select>
                    <label className="field-label" style={{ margin: 0 }}>重复卡片</label>
                    <select value={duplicate} onChange={(e) => setDuplicate(e.target.value as typeof duplicate)}>
                      <option value="skip">跳过重复</option>
                      <option value="merge">合并（保留进度）</option>
                      <option value="overwrite">覆盖</option>
                    </select>
                  </div>
                  {picked.parsed.kind === 'pack' ? (
                    <div className="filter-rules" style={{ marginTop: 10 }}>
                      <label className="checkbox"><input type="checkbox" checked={impAssets} onChange={(e) => setImpAssets(e.target.checked)} /> 导入图片 / 音频</label>
                      <label className="checkbox"><input type="checkbox" checked={impProgress} onChange={(e) => setImpProgress(e.target.checked)} /> 导入包内用户进度</label>
                    </div>
                  ) : (
                    <>
                      <p className="hint" style={{ marginBottom: 6 }}>字段映射（左边是卡片字段，右边选源文件列）：</p>
                      <div className="import-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                        {[
                          ['front', '正面'], ['back', '背面'], ['remark', '备注'], ['tags', '标签'],
                        ].map(([key, label]) => (
                          <label className="field-label" style={{ margin: 0 }} key={key}>
                            {label}
                            <select value={map[key] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [key]: e.target.value }))}>
                              <option value="">（不使用）</option>
                              {picked.parsed.kind === 'table' && picked.parsed.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                            </select>
                          </label>
                        ))}
                        <label className="field-label" style={{ margin: 0 }}>牌型
                          <select value={cardType} onChange={(e) => setCardType(e.target.value)}>
                            <option value="standard">标准正反面</option>
                            <option value="word">英语单词/短语</option>
                            <option value="front_only">仅正面</option>
                          </select>
                        </label>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {msg && <p className="hint" style={{ marginTop: 12 }}>{msg}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn primary" onClick={tab === 'export' ? doExport : doImport} disabled={busy}>
            {busy ? '处理中…' : tab === 'export' ? '下载牌组包' : '开始导入'}
          </button>
        </div>
      </div>
    </div>
  )
}
