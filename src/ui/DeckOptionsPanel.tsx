import { useMemo, useState, type ReactNode } from 'react'
import type { DeckOption, Tree, TreeNode } from '../core/model'
import { uid } from '../core/model'
import {
  dailyCountOf, effectiveLimits, effectiveOption, isDeckPaused, type DeckStateFile,
} from '../storage/decks'
import { useDialog } from './Dialogs'

interface Props {
  node: TreeNode
  tree: Tree
  deckState: DeckStateFile
  onClose: () => void
  onSetPreset: (nodeId: string, presetId: string) => void
  onSavePreset: (opt: DeckOption) => void
  onSetDeckLimits: (nodeId: string, limits: { dailyNew?: number; dailyReview?: number }) => void
  onSetTodayLimits: (nodeId: string, limits: { dailyNew?: number; dailyReview?: number }) => void
  onTogglePause: (nodeId: string) => void
  onToggleSubscribe: (nodeId: string, on: boolean) => void
  onFillAudio?: (nodeId: string, repairAll: boolean) => void
  onClearToday?: (nodeId: string) => void
  onResetProgress?: (nodeId: string) => void
  subEffective: boolean
}

type Tab = 'preset' | 'deck' | 'today'

export default function DeckOptionsPanel({
  node, tree, deckState, onClose, onSetPreset, onSavePreset, onSetDeckLimits,
  onSetTodayLimits, onTogglePause, onToggleSubscribe, onFillAudio, onClearToday, onResetProgress, subEffective,
}: Props) {
  const dialog = useDialog()
  const opt = useMemo(() => effectiveOption(deckState, tree, node.id), [deckState, tree, node.id])
  const [draft, setDraft] = useState<DeckOption>({ ...opt, learningSteps: [...opt.learningSteps] })
  const [presetId, setPresetId] = useState<string>(deckState.deckPreset[node.id] ?? opt.id)
  const [tab, setTab] = useState<Tab>('preset')
  const lim = effectiveLimits(deckState, tree, node.id)
  const dl = deckState.deckLimits[node.id] ?? {}
  const tl = deckState.todayLimits[node.id] ?? {}
  const [deckNew, setDeckNew] = useState<string>(dl.dailyNew != null ? String(dl.dailyNew) : '')
  const [deckRev, setDeckRev] = useState<string>(dl.dailyReview != null ? String(dl.dailyReview) : '')
  const [todayNew, setTodayNew] = useState<string>(tl.dailyNew != null ? String(tl.dailyNew) : '')
  const [todayRev, setTodayRev] = useState<string>(tl.dailyReview != null ? String(tl.dailyReview) : '')
  const counters = dailyCountOf(deckState, node.id)

  const presets = Object.values(deckState.presets)

  const set = <K extends keyof DeckOption>(k: K, v: DeckOption[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const num = (v: string, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }

  const choosePreset = (pid: string) => {
    setPresetId(pid)
    const p = deckState.presets[pid]
    if (p) setDraft({ ...p, learningSteps: [...p.learningSteps] })
    onSetPreset(node.id, pid)
  }

  const saveAsNew = async () => {
    const name = await dialog.prompt('新方案名称', `${draft.name} 副本`)
    if (!name) return
    const id = uid('opt')
    const np = { ...draft, id, name }
    // 依次写完再切绑定，避免两次读改写 decks.json 相互覆盖
    await Promise.resolve(onSavePreset(np))
    await Promise.resolve(onSetPreset(node.id, id))
    setPresetId(id)
  }

  const stepsText = draft.learningSteps.join('m ') + 'm'

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal deck-options">
        <div className="modal-head">
          <span>⚙ 学习方案 · {node.name}</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>

        <div className="opt-subbar">
          <span className="hint">分区：<b>{node.name}</b> · 状态：{subEffective ? '已订阅' : '未订阅'}</span>
          <div className="spacer" />
          <button className="btn sm" onClick={() => onToggleSubscribe(node.id, !subEffective)}>
            {subEffective ? '取消订阅' : '订阅此分区'}
          </button>
          <button className="btn sm" onClick={() => onTogglePause(node.id)}>
            {isDeckPaused(deckState, node.id) ? '恢复计划' : '暂停计划'}
          </button>
        </div>

        <div className="opt-preset-row">
          <label className="field-label" style={{ margin: 0 }}>方案</label>
          <select value={presetId} onChange={(e) => choosePreset(e.target.value)}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn sm" onClick={saveAsNew}>另存为新方案</button>
          <div className="spacer" />
          <button className="btn primary sm" onClick={() => onSavePreset({ ...draft, id: presetId })}>保存方案</button>
        </div>

        <div className="modal-body opt-body">
          {onFillAudio && (
            <section className="opt-card">
              <h3>单词发音</h3>
              <p className="hint" style={{ margin: '0 0 8px' }}>为本分区（含子分区）的「英语单词/短语」卡片联网获取发音并保存到本地，之后离线也能听，并随知识库一起同步。</p>
              <div className="opt-actions">
                <button className="btn sm" onClick={() => onFillAudio(node.id, false)}>🔊 补齐缺失发音</button>
                <button className="btn sm" onClick={() => onFillAudio(node.id, true)}>🛠 修复全部发音</button>
              </div>
            </section>
          )}

          {/* 每日上限 */}
          <section className="opt-card">
            <h3>每日上限</h3>
            <div className="opt-tabs">
              {(['preset', 'deck', 'today'] as Tab[]).map((t) => (
                <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  {t === 'preset' ? '预设配置' : t === 'deck' ? '当前分区' : '仅限今日'}
                </button>
              ))}
            </div>
            {tab === 'preset' && (
              <>
                <Row label="每日新卡片上限（张/天）">
                  <NumInput value={draft.dailyNew} onChange={(v) => set('dailyNew', v)} />
                </Row>
                <Row label="每日复习上限（张/天）">
                  <NumInput value={draft.dailyReview} onChange={(v) => set('dailyReview', v)} />
                </Row>
                <Row label="与子分区共用每日上限">
                  <label className="checkbox" style={{ width: 'auto' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.shareChildren)}
                      onChange={(e) => set('shareChildren', e.target.checked)}
                    />
                    子分区竞争同一额度
                  </label>
                </Row>
                <p className="hint" style={{ margin: '2px 0 0' }}>
                  开启后，本分区与所有子分区共用这里的每日上限（如「单词」下的各年级互相竞争 30 个新卡名额）；
                  关闭则各子分区独立计算。该选项随方案保存，同方案的分区共享此设置。
                </p>
                <p className="hint">今日已学：新卡 {counters.new} · 复习 {counters.review}；本日剩余：新卡 {Math.max(0, lim.dailyNew - counters.new)} · 复习 {Math.max(0, lim.dailyReview - counters.review)}</p>
              </>
            )}
            {tab === 'deck' && (
              <>
                <Row label="每日新卡片上限（留空=跟随预设）">
                  <TextInput value={deckNew} placeholder={String(draft.dailyNew)} onChange={setDeckNew} />
                </Row>
                <Row label="每日复习上限（留空=跟随预设）">
                  <TextInput value={deckRev} placeholder={String(draft.dailyReview)} onChange={setDeckRev} />
                </Row>
                <div className="opt-actions">
                  <button className="btn sm" onClick={() => onSetDeckLimits(node.id, {
                    dailyNew: deckNew.trim() === '' ? undefined : num(deckNew, draft.dailyNew),
                    dailyReview: deckRev.trim() === '' ? undefined : num(deckRev, draft.dailyReview),
                  })}>应用到当前分区</button>
                </div>
              </>
            )}
            {tab === 'today' && (
              <>
                <Row label="今日新卡片上限（仅限今日生效）">
                  <TextInput value={todayNew} placeholder={String(lim.dailyNew)} onChange={setTodayNew} />
                </Row>
                <Row label="今日复习上限（仅限今日生效）">
                  <TextInput value={todayRev} placeholder={String(lim.dailyReview)} onChange={setTodayRev} />
                </Row>
                <div className="opt-actions">
                  <button className="btn sm" onClick={() => onSetTodayLimits(node.id, {
                    dailyNew: todayNew.trim() === '' ? undefined : num(todayNew, lim.dailyNew),
                    dailyReview: todayRev.trim() === '' ? undefined : num(todayRev, lim.dailyReview),
                  })}>仅限今日生效</button>
                  <button className="btn sm" onClick={() => onSetTodayLimits(node.id, {})}>清除今日临时设置</button>
                </div>
              </>
            )}
          </section>

          {/* 新卡片 */}
          <section className="opt-card">
            <h3>新卡片</h3>
            <Row label="初学间隔（分钟，空格分隔）">
              <input
                value={stepsText}
                onChange={(e) => {
                  const arr = e.target.value.split(/[,\s]+/).map((x) => parseFloat(x)).filter((n) => Number.isFinite(n) && n >= 0)
                  set('learningSteps', arr.length ? arr : [1])
                }}
              />
            </Row>
            <Row label="「毕业」卡片再现间隔（天）"><NumInput value={draft.graduatingInterval} onChange={(v) => set('graduatingInterval', v)} /></Row>
            <Row label="「简单」卡片再现间隔（天）"><NumInput value={draft.easyInterval} onChange={(v) => set('easyInterval', v)} /></Row>
            <Row label="新卡抽取顺序">
              <Select value={draft.newCardOrder} onChange={(v) => set('newCardOrder', v as DeckOption['newCardOrder'])}
                options={[{ v: 'deck', t: '按分区顺序' }, { v: 'random', t: '随机' }]} />
            </Row>
          </section>

          {/* 遗忘 */}
          <section className="opt-card">
            <h3>遗忘</h3>
            <Row label="重学间隔（分钟）"><NumInput value={draft.lapseInterval} onChange={(v) => set('lapseInterval', v)} /></Row>
            <Row label="最小间隔（天）"><NumInput value={draft.minimumInterval} onChange={(v) => set('minimumInterval', v)} /></Row>
            <Row label="记忆难点（leech）阈值"><NumInput value={draft.leechThreshold} onChange={(v) => set('leechThreshold', v)} /></Row>
            <Row label="记忆难点处理">
              <Select value={draft.leechAction} onChange={(v) => set('leechAction', v as DeckOption['leechAction'])}
                options={[{ v: 'tag', t: '仅加标签' }, { v: 'suspend', t: '标记无需记忆' }]} />
            </Row>
          </section>

          {/* 展示顺序 */}
          <section className="opt-card">
            <h3>展示顺序</h3>
            <Row label="学新 / 复习的先后">
              <Select value={draft.newReviewMix} onChange={(v) => set('newReviewMix', v as DeckOption['newReviewMix'])}
                options={[{ v: 'mixed', t: '学新与复习混合' }, { v: 'newFirst', t: '先学新卡' }, { v: 'reviewFirst', t: '先复习' }]} />
            </Row>
            <Row label="复习卡片排列">
              <Select value={draft.reviewOrder} onChange={(v) => set('reviewOrder', v as DeckOption['reviewOrder'])}
                options={[{ v: 'due', t: '按到期日期' }, { v: 'random', t: '随机' }]} />
            </Row>
          </section>

          {/* 高级 */}
          <section className="opt-card">
            <h3>高级</h3>
            <Row label="复习卡片的最大间隔（天）"><NumInput value={draft.maximumInterval} onChange={(v) => set('maximumInterval', v)} /></Row>
            <Row label="初始简单度"><NumInput value={draft.startingEase} step={0.05} onChange={(v) => set('startingEase', v)} /></Row>
            <Row label="「简单」间隔系数"><NumInput value={draft.easyBonus} step={0.05} onChange={(v) => set('easyBonus', v)} /></Row>
            <Row label="「困难」间隔系数"><NumInput value={draft.hardFactor} step={0.05} onChange={(v) => set('hardFactor', v)} /></Row>
            <div className="opt-actions" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--border)' }}>
              {onClearToday && <button className="btn sm" onClick={() => onClearToday(node.id)}>🧹 清空今日学习记录</button>}
              {onResetProgress && <button className="btn sm danger" onClick={() => onResetProgress(node.id)}>↺ 重置本分区学习进度</button>}
            </div>
            <p className="hint" style={{ margin: '6px 0 0' }}>
              清空今日：只清当天新学/复习计数，卡片间隔不变。
              重置进度：把本分区（含子分区）全部卡片置为未学习，并清除「无需记忆」标记，相当于刚订阅。
            </p>
          </section>
        </div>

        <div className="modal-foot">
          <span className="hint">本方案作用于该分区<b>直属卡片</b>；子分区各自独立，未绑定则继承上级。</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={() => onSavePreset({ ...draft, id: presetId })}>保存</button>
        </div>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="opt-row">
      <span className="opt-label">{label}</span>
      {children}
    </div>
  )
}

function NumInput({ value, onChange, step = 1 }: { value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <input
      type="number"
      step={step}
      value={value}
      onChange={(e) => {
        const n = parseFloat(e.target.value)
        onChange(Number.isFinite(n) ? n : 0)
      }}
    />
  )
}

function TextInput({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (v: string) => void }) {
  return <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { v: string; t: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
    </select>
  )
}
