// 从本机 Anki 导入（阶段 6）。
// 走 AnkiConnect：Anki 自己负责解码库、模板、媒体，我们只拿「字段原文」，
// 因此不需要在 App 里塞 SQLite，也不会因为 Anki 版本换库格式而崩。
// 全程只读：不建牌组、不改笔记、不动 Anki 的调度。
import { useEffect, useMemo, useState } from 'react'
import type { AnkiSetting, Card, NoteType, Tree } from '../core/model'
import {
  ankiDeckNames, ankiFindNotes, ankiFriendlyError, ankiModelFieldNames, ankiVersion, deckQuery,
  type AnkiDeck, type AnkiNote,
} from '../core/ankiConnect'
import { ankiCollectNotes } from '../core/ankiConnect'
import { buildAnkiImport, guessAnkiMap, type AnkiFieldMap } from '../storage/ankiImport'
import { applyImport, type ImportResult } from '../storage/pack'
import type { VaultStorage } from '../storage/VaultStorage'
import type { DeckDefaults, DeckStateFile } from '../storage/decks'
import { partitionRankMap } from '../core/filter'
import { IS_ANDROID } from '../storage/androidBridge'

interface Props {
  tree: Tree
  cards: Card[]
  noteTypes: NoteType[]
  storage: VaultStorage
  root: string
  userId: string
  deviceId: string
  deckState: DeckStateFile
  deckDefaults: DeckDefaults
  ankiSetting: AnkiSetting
  defaultNode: string | null
  onSaveSetting: (s: AnkiSetting) => void
  onClose: () => void
  onImported: () => void
}

type Phase = 'idle' | 'checking' | 'ok' | 'fail'

const CARD_TYPES: { id: string; label: string }[] = [
  { id: 'standard', label: '标准正反面' },
  { id: 'word', label: '英语单词/短语' },
  { id: 'front_only', label: '仅正面' },
  { id: 'cloze', label: '文字挖空' },
  { id: 'recite', label: '全文背诵' },
]

export default function AnkiImportDialog(props: Props) {
  const {
    tree, cards, storage, root, userId, deviceId, deckState, deckDefaults,
    ankiSetting, defaultNode, onSaveSetting, onClose, onImported,
  } = props

  const [baseUrl, setBaseUrl] = useState(ankiSetting.baseUrl)
  const [apiKey, setApiKey] = useState(ankiSetting.apiKey)
  const [phase, setPhase] = useState<Phase>('idle')
  const [connMsg, setConnMsg] = useState('')
  const [decks, setDecks] = useState<AnkiDeck[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [counting, setCounting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [notes, setNotes] = useState<AnkiNote[] | null>(null)
  const [mapping, setMapping] = useState<Record<string, AnkiFieldMap>>({})
  const [fields, setFields] = useState<Record<string, string[]>>({})
  const [impMedia, setImpMedia] = useState(true)
  const [duplicate, setDuplicate] = useState<'skip' | 'overwrite' | 'merge'>('skip')
  const [target, setTarget] = useState<string | null>(defaultNode)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const setting = (): AnkiSetting => ({ baseUrl: baseUrl.trim() || ankiSetting.baseUrl, apiKey: apiKey.trim() })

  // 打开就试一次连接：设置存过地址的，通常一眼就能看到牌组
  useEffect(() => {
    void checkConn(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const checkConn = async (silent = false) => {
    const s = setting()
    setPhase('checking')
    setConnMsg(silent ? '正在连接 Anki…' : '正在测试连接…')
    try {
      const v = await ankiVersion(s)
      setPhase('ok')
      setConnMsg(`已连上 AnkiConnect（接口版本 ${v}）`)
      onSaveSetting(s)
      await loadDecks(s)
    } catch (e) {
      setPhase('fail')
      setConnMsg(ankiFriendlyError(e, s))
      setDecks([])
    }
  }

  const loadDecks = async (s: AnkiSetting) => {
    try {
      const list = await ankiDeckNames(s)
      setDecks(list)
      // 数量按需统计：单个牌组的 findNotes 很快，但牌组一多就是几十次往返
      setCounting(true)
      setCounts({})
      const next: Record<string, number> = {}
      let done = 0
      for (const d of list) {
        try {
          const ids = await ankiFindNotes(s, deckQuery(d.name))
          next[d.name] = ids.length
        } catch { next[d.name] = -1 }
        done++
        setCounts({ ...next })
        setConnMsg(`已连上 Anki · 正在统计牌组 ${done}/${list.length}`)
      }
      setConnMsg(`已连上 Anki · 共 ${list.length} 个牌组`)
    } catch (e) {
      setPhase('fail')
      setConnMsg(ankiFriendlyError(e, s))
    } finally {
      setCounting(false)
    }
  }

  const depthOf = (name: string) => name.split('::').length - 1

  /** 勾了父牌组就把子牌组一起带上 —— Anki 的 deck:"X" 搜索不含子牌组 */
  const expandedPicked = useMemo(() => {
    const out = new Set<string>()
    for (const name of picked) {
      out.add(name)
      for (const d of decks) if (d.name.startsWith(`${name}::`)) out.add(d.name)
    }
    return out
  }, [picked, decks])

  const pickedNoteHint = useMemo(() => {
    if (!picked.size) return ''
    const n = [...expandedPicked].reduce((sum, name) => sum + Math.max(0, counts[name] ?? 0), 0)
    return `将读取 ${expandedPicked.size} 个牌组、约 ${n} 条笔记（含子牌组）`
  }, [picked, expandedPicked, counts])

  const toggleDeck = (name: string) => {
    setNotes(null)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const readNotes = async () => {
    if (!picked.size) { setMsg('先勾选要导入的牌组'); return }
    setBusy(true)
    setMsg('正在读取牌组里的笔记…')
    try {
      const s = setting()
      const list = await ankiCollectNotes(s, [...expandedPicked], {
        onDeck: (name) => setMsg(`正在读取牌组「${name}」…`),
        onNotes: (done, total) => setMsg(`读取笔记 ${done}/${total}…`),
      })
      if (!list.length) { setNotes([]); setMsg('这些牌组里没有笔记。'); return }
      const models = [...new Set(list.map((n) => n.model))]
      const fieldMap: Record<string, string[]> = {}
      const guessed: Record<string, AnkiFieldMap> = {}
      for (const m of models) {
        const fs = await ankiModelFieldNames(s, m)
        fieldMap[m] = fs
        guessed[m] = guessAnkiMap(m, fs)
      }
      setFields(fieldMap)
      setMapping(guessed)
      setNotes(list)
      setMsg(`已读取 ${list.length} 条笔记，涉及 ${models.length} 个模型。核对字段映射后点「开始导入」。`)
    } catch (e) {
      setNotes(null)
      setMsg(ankiFriendlyError(e, setting()))
    } finally {
      setBusy(false)
    }
  }

  const modelStat = useMemo(() => {
    const out: Record<string, number> = {}
    for (const n of notes ?? []) out[n.model] = (out[n.model] ?? 0) + 1
    return out
  }, [notes])

  const doImport = async () => {
    if (!notes?.length) { setMsg('还没有读到的笔记'); return }
    const missingFront = Object.entries(mapping).filter(([m, map]) => modelStat[m] && !map.front)
    if (missingFront.length) { setMsg(`模型「${missingFront[0][0]}」没有选正面字段，先用它做题面才能导入。`); return }
    setBusy(true)
    setMsg('正在转换并写入知识库…')
    try {
      const s = setting()
      const built = await buildAnkiImport(s, notes, {
        mapping, includeMedia: impMedia,
        onProgress: (t) => setMsg(t),
      })
      const r: ImportResult = await applyImport(storage, root, built.parsed, {
        targetParent: target, duplicate,
        includeAssets: impMedia, includeProgress: false,
        deviceId, userId,
      }, { tree, cards, deckDefaults, deckState })
      const parts = [
        `新增 ${r.added} 张`, `覆盖 ${r.overwritten} 张`, `跳过 ${r.skipped} 张`,
        `分区 ${r.nodes} 个`, `媒体 ${r.assets} 个`,
      ]
      if (built.skipped) parts.push(`缺字段跳过 ${built.skipped} 条`)
      if (built.missing.length) parts.push(`媒体缺失 ${built.missing.length} 个（${built.missing.slice(0, 3).join('、')}${built.missing.length > 3 ? '…' : ''}）`)
      setMsg(`完成：${parts.join(' · ')}${r.messages.length ? `。${r.messages.join('')}` : ''}`)
      if (r.added || r.overwritten) window.setTimeout(onImported, 600)
    } catch (e) {
      setMsg(`导入失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const nodes = useMemo(() => {
    const rank = partitionRankMap(tree)
    return [...tree.nodes].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  }, [tree])
  const nodeDepth = (id: string) => {
    let d = 0, cur = nodes.find((n) => n.id === id)?.parent ?? null
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) { guard.add(cur); d++; cur = nodes.find((n) => n.id === cur)?.parent ?? null }
    return d
  }

  const canImport = Boolean(notes?.length) && phase === 'ok' && !busy

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="modal" style={{ width: 820, maxWidth: '97vw' }}>
        <div className="modal-head">
          <span>🅰 从本机 Anki 导入</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} disabled={busy}>✕</button>
        </div>
        <div className="modal-body">
          <div className="filter-rules" style={{ marginBottom: 12 }}>
            <label className="field-label" style={{ width: '100%' }}>AnkiConnect 地址</label>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:8765"
              style={{ flex: 1, minWidth: 200, padding: '7px 9px', border: '1px solid var(--border)', borderRadius: 6 }}
            />
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API Key（没设就留空）"
              style={{ width: 180, padding: '7px 9px', border: '1px solid var(--border)', borderRadius: 6 }}
            />
            <button className="btn sm" onClick={() => void checkConn()} disabled={busy || phase === 'checking'}>
              {phase === 'checking' ? '连接中…' : '测试连接'}
            </button>
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            需要电脑上开着 Anki，并装好 <b>AnkiConnect</b> 插件（Anki → 工具 → 插件 → 获取插件，代码 <code>2055492159</code>，装完重启 Anki）。
            本功能只读取 Anki 的数据，不会修改你的 Anki 库。
            {IS_ANDROID && ' 手机上要连同局域网的电脑，需把 AnkiConnect 配置里的 webBindAddress 改成 0.0.0.0 并允许防火墙。'}
          </p>
          {connMsg && (
            <p className="hint" style={{ color: phase === 'fail' ? '#b91c1c' : undefined, fontWeight: phase === 'fail' ? 600 : undefined }}>
              {connMsg}
            </p>
          )}

          {decks.length > 0 && (
            <>
              <p className="field-label" style={{ marginTop: 14 }}>选择牌组（勾父牌组会连子牌组一起导入）</p>
              <div className="filter-list" style={{ maxHeight: 220 }}>
                {decks.map((d) => (
                  <label className="filter-item" key={d.name} style={{ paddingLeft: 12 + depthOf(d.name) * 18 }}>
                    <input type="checkbox" checked={picked.has(d.name)} onChange={() => toggleDeck(d.name)} disabled={busy} />
                    <span>{d.name.split('::').pop()}</span>
                    <div className="spacer" />
                    <small>{counts[d.name] == null ? (counting ? '…' : '') : counts[d.name] < 0 ? '?' : `${counts[d.name]} 条`}</small>
                  </label>
                ))}
              </div>
              <div className="import-row">
                <button className="btn sm" onClick={() => void readNotes()} disabled={busy || !picked.size}>
                  {busy ? '处理中…' : '读取笔记'}
                </button>
                <span className="hint">{pickedNoteHint}</span>
              </div>
            </>
          )}

          {notes && notes.length > 0 && (
            <>
              <p className="field-label" style={{ marginTop: 14 }}>字段映射</p>
              {Object.keys(mapping).map((model) => (
                <div className="anki-model" key={model}>
                  <div className="anki-model-head">
                    <b>{model}</b>
                    <small>{modelStat[model] ?? 0} 条</small>
                  </div>
                  <div className="import-row" style={{ margin: '6px 0 0' }}>
                    <label className="field-label" style={{ margin: 0 }}>正面
                      <select
                        value={mapping[model].front}
                        onChange={(e) => setMapping((m) => ({ ...m, [model]: { ...m[model], front: e.target.value } }))}
                      >
                        {(fields[model] ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </label>
                    <label className="field-label" style={{ margin: 0 }}>背面
                      <select
                        value={mapping[model].back}
                        onChange={(e) => setMapping((m) => ({ ...m, [model]: { ...m[model], back: e.target.value } }))}
                      >
                        <option value="">（不用）</option>
                        {(fields[model] ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </label>
                    <label className="field-label" style={{ margin: 0 }}>牌型
                      <select
                        value={mapping[model].type}
                        onChange={(e) => setMapping((m) => ({ ...m, [model]: { ...m[model], type: e.target.value } }))}
                      >
                        {CARD_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
              ))}

              <div className="filter-rules" style={{ marginTop: 14 }}>
                <label className="field-label" style={{ width: '100%' }}>导入到</label>
                <select value={target ?? ''} onChange={(e) => setTarget(e.target.value || null)}>
                  <option value="">（顶层 / 按 Anki 牌组分层建）</option>
                  {nodes.map((n) => <option key={n.id} value={n.id}>{'　'.repeat(nodeDepth(n.id))}{n.name}</option>)}
                </select>
                <label className="field-label" style={{ margin: 0 }}>重复卡片
                  <select value={duplicate} onChange={(e) => setDuplicate(e.target.value as typeof duplicate)}>
                    <option value="skip">跳过（已导过的不会再进）</option>
                    <option value="overwrite">覆盖（Anki 改过就重导）</option>
                    <option value="merge">合并（保留本地编辑）</option>
                  </select>
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={impMedia} onChange={(e) => setImpMedia(e.target.checked)} />
                  导入图片 / 音频
                </label>
              </div>
            </>
          )}

          {notes && notes.length === 0 && <p className="hint">勾选的牌组里没有笔记。</p>}
          {msg && <p className="hint" style={{ marginTop: 12 }}>{msg}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn primary" onClick={() => void doImport()} disabled={!canImport}>
            {busy ? '处理中…' : `开始导入${notes?.length ? `（${notes.length} 条）` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}
