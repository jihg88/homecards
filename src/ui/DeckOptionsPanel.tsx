import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DeckOption, Tree, TreeNode } from '../core/model'
import { todayStr, uid } from '../core/model'
import {
  dailyCountOf, effectiveLimits, effectiveOption, isDeckPaused, optionSource, shareRoot,
  type DeckDefaults, type DeckStateFile,
} from '../storage/decks'
import { useDialog } from './Dialogs'

interface Props {
  node: TreeNode
  tree: Tree
  deckState: DeckStateFile
  /** 知识库级分区默认方案（所有用户共用） */
  shared?: DeckDefaults
  onClose: () => void
  onSetPreset: (nodeId: string, presetId: string) => void
  onClearPreset: (nodeId: string) => void
  onSavePreset: (opt: DeckOption) => void
  onMakeSharedDefault?: (nodeId: string, opt: DeckOption) => void
  onSetSharedDefault?: (nodeId: string, presetId: string | null) => void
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
  node, tree, deckState, shared, onClose, onSetPreset, onClearPreset, onSavePreset,
  onMakeSharedDefault, onSetSharedDefault,
  onSetDeckLimits, onSetTodayLimits, onTogglePause, onToggleSubscribe, onFillAudio, onClearToday, onResetProgress, subEffective,
}: Props) {
  const dialog = useDialog()
  const opt = useMemo(() => effectiveOption(deckState, tree, node.id, shared), [deckState, tree, node.id, shared])
  const src = useMemo(() => optionSource(deckState, tree, node.id, shared), [deckState, tree, node.id, shared])
  /**
   * 每日上限属于「共用池」，不属于单个分区。
   * 英语(共用) → 单词(共用) → 各年级 这条链上，池根是最上面的「英语」，
   * 所以额度只能由「英语」的方案/覆盖决定；在「单词」上写的 deckLimits 以前完全不生效，
   * 用户看到的就是「怎么改都改不动」。现在面板统一读写池根，并把这件事明说。
   */
  const poolRoot = useMemo(() => shareRoot(deckState, tree, node.id, shared), [deckState, tree, node.id, shared])
  const isPoolChild = poolRoot !== node.id
  const poolName = tree.nodes.find((n) => n.id === poolRoot)?.name ?? ''
  /** 池根自己的方案：本池上限"没被覆盖时"就看它 */
  const poolOpt = useMemo(() => effectiveOption(deckState, tree, poolRoot, shared), [deckState, tree, poolRoot, shared])
  const [draft, setDraft] = useState<DeckOption>({ ...opt, learningSteps: [...opt.learningSteps] })
  const [presetId, setPresetId] = useState<string>(deckState.deckPreset[node.id] ?? shared?.defaults[node.id] ?? opt.id)
  const [tab, setTab] = useState<Tab>('preset')
  const lim = effectiveLimits(deckState, tree, poolRoot, todayStr(), shared)
  const dl = deckState.deckLimits[poolRoot] ?? {}
  const tl = deckState.todayLimits[poolRoot] ?? {}
  const [deckNew, setDeckNew] = useState<string>(dl.dailyNew != null ? String(dl.dailyNew) : '')
  const [deckRev, setDeckRev] = useState<string>(dl.dailyReview != null ? String(dl.dailyReview) : '')
  const [todayNew, setTodayNew] = useState<string>(tl.dailyNew != null ? String(tl.dailyNew) : '')
  const [todayRev, setTodayRev] = useState<string>(tl.dailyReview != null ? String(tl.dailyReview) : '')
  const counters = dailyCountOf(deckState, poolRoot)

  const myPresets = Object.values(deckState.presets)
  // 知识库默认方案里，和「我的」同 id 的不重复列（我的优先）
  const sharedPresets = Object.values(shared?.presets ?? {}).filter((p) => !deckState.presets[p.id])
  const presetOf = (pid: string) => deckState.presets[pid] ?? shared?.presets[pid]
  const nodeName = (id: string | null) => (id ? tree.nodes.find((n) => n.id === id)?.name ?? '' : '')

  const set = <K extends keyof DeckOption>(k: K, v: DeckOption[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const num = (v: string, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }

  /**
   * 写本池额度。留空 = 去掉覆盖、回到池根方案的数字。
   * 输入框失焦和「应用到本池」按钮都走这里，免得填了数字忘了点按钮。
   */
  const applyDeckLimits = () => {
    onSetDeckLimits(poolRoot, {
      dailyNew: deckNew.trim() === '' ? undefined : num(deckNew, poolOpt.dailyNew),
      dailyReview: deckRev.trim() === '' ? undefined : num(deckRev, poolOpt.dailyReview),
    })
  }

  const choosePreset = (pid: string) => {
    setPresetId(pid)
    const p = presetOf(pid)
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

  /** 保存当前方案：如果选中的是知识库默认方案，另存成「我的副本」，别顺带改掉所有人的默认 */
  const saveCurrent = async () => {
    if (!deckState.presets[presetId] && shared?.presets[presetId]) {
      const id = uid('opt')
      const np = { ...draft, id, name: `${draft.name}（我的）` }
      await Promise.resolve(onSavePreset(np))
      await Promise.resolve(onSetPreset(node.id, id))
      setPresetId(id)
      setDraft({ ...np, learningSteps: [...np.learningSteps] })
      return
    }
    await Promise.resolve(onSavePreset({ ...draft, id: presetId }))
  }

  /** 把当前方案写成这个分区的默认，供以后所有用户订阅时自动采用 */
  const makeSharedDefault = async () => {
    if (!onMakeSharedDefault) return
    const ok = await dialog.confirm(
      `把「${draft.name}」设为分区「${node.name}」的默认学习方案？\n\n以后新用户（以及没单独设置过的用户）订阅这个分区时会自动采用；已经自己调过的用户不受影响。`,
      '设为分区默认',
    )
    if (!ok) return
    await Promise.resolve(onMakeSharedDefault(node.id, { ...draft, id: presetId }))
  }

  /** 清除本分区在知识库里的默认绑定 */
  const clearSharedDefault = async () => {
    if (!onSetSharedDefault || !shared?.defaults[node.id]) return
    const ok = await dialog.confirm(
      `取消分区「${node.name}」的默认方案？\n\n没有单独设置过方案的账户会回到继承上级 / 内置默认。`,
      '取消分区默认',
    )
    if (!ok) return
    await Promise.resolve(onSetSharedDefault(node.id, null))
  }

  /** 放弃我的自定义，回到跟随分区默认（reload 后由下面的 effect 同步面板内容） */
  const followSharedDefault = async () => {
    await Promise.resolve(onClearPreset(node.id))
  }

  // 生效方案变了（切方案 / 跟随默认 / 别处改了分区默认）：同步下拉与草稿
  const effectiveId = opt.id
  const userBind = deckState.deckPreset[node.id]
  const sharedBind = shared?.defaults[node.id]
  useEffect(() => {
    setPresetId(userBind ?? sharedBind ?? effectiveId)
    setDraft({ ...opt, learningSteps: [...opt.learningSteps] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, userBind, sharedBind])

  // 换分区 / 换池时把限额输入框切到该池的实际值（打字过程中不要被 reload 打断）
  useEffect(() => {
    const d = deckState.deckLimits[poolRoot] ?? {}
    const t = deckState.todayLimits[poolRoot] ?? {}
    setDeckNew(d.dailyNew != null ? String(d.dailyNew) : '')
    setDeckRev(d.dailyReview != null ? String(d.dailyReview) : '')
    setTodayNew(t.dailyNew != null ? String(t.dailyNew) : '')
    setTodayRev(t.dailyReview != null ? String(t.dailyReview) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, poolRoot])

  const sourceText = src.source === 'user'
    ? (src.nodeId === node.id ? '我的自定义（本分区）' : `继承上级「${nodeName(src.nodeId)}」的方案`)
    : src.source === 'shared'
      ? (src.nodeId === node.id ? '分区默认（知识库，所有用户共用）' : `继承上级「${nodeName(src.nodeId)}」的分区默认`)
      : '内置默认'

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

        {isPoolChild && (
          <div className="opt-pool-note">
            <span>
              ⚠ 每日上限是<b>共用</b>的：「{node.name}」和它的兄弟分区都算在「<b>{poolName}</b>」这一个池里
              （{opt.dailyNew}/{opt.dailyReview}）。
              在这里改上限会写到「{poolName}」，整池一起变——这是有意的，否则各分区各拿一份额度，就不是"竞争"了。
              只想改「{node.name}」自己的话，得先给它选一个<b>不与子分区共用</b>的方案。
            </span>
          </div>
        )}

        <div className="opt-preset-row">
          <label className="field-label" style={{ margin: 0 }}>方案</label>
          <select value={presetId} onChange={(e) => choosePreset(e.target.value)}>
            {!presetOf(presetId) && <option value={presetId}>{draft.name}</option>}
            <optgroup label="我的方案">
              {myPresets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
            {sharedPresets.length > 0 && (
              <optgroup label="分区默认方案（知识库）">
                {sharedPresets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            )}
          </select>
          <button className="btn sm" onClick={saveAsNew}>另存为新方案</button>
          <div className="spacer" />
          <button className="btn primary sm" onClick={saveCurrent}>保存方案</button>
        </div>

        <div className="opt-source-row">
          <span className="hint">当前来源：<b>{sourceText}</b></span>
          <div className="spacer" />
          {onMakeSharedDefault && (
            <button className="btn sm" onClick={makeSharedDefault}>📌 设为分区默认</button>
          )}
          {deckState.deckPreset[node.id] && (
            <button className="btn sm" onClick={followSharedDefault}>跟随分区默认</button>
          )}
          {onSetSharedDefault && shared?.defaults[node.id] && (
            <button className="btn sm" onClick={clearSharedDefault}>取消此分区的默认</button>
          )}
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
                  {t === 'preset' ? '预设配置' : t === 'deck' ? '本池限额' : '仅限今日'}
                </button>
              ))}
            </div>
            {tab === 'preset' && (
              <>
                {/* 共用池的子分区：额度只由池根决定，这里只读展示，避免"改了有显示但不生效" */}
                {isPoolChild ? (
                  <>
                    <Row label="每日新卡片上限（张/天）">
                      <span className="opt-ro-value">{lim.dailyNew}</span>
                    </Row>
                    <Row label="每日复习上限（张/天）">
                      <span className="opt-ro-value">{lim.dailyReview}</span>
                    </Row>
                    <p className="hint" style={{ margin: '2px 0 0' }}>
                      这两个数属于共用池「<b>{poolName}</b>」，由池根的方案/限额决定。
                      在「{node.name}」里改数字<b>不会生效</b>，所以这里只显示实际值。
                    </p>
                    <div className="opt-actions">
                      <button className="btn sm" onClick={() => setTab('deck')}>去「本池限额」调额度</button>
                    </div>
                  </>
                ) : (
                  <>
                    <Row label="每日新卡片上限（张/天）">
                      <NumInput value={draft.dailyNew} onChange={(v) => set('dailyNew', v)} />
                    </Row>
                    <Row label="每日复习上限（张/天）">
                      <NumInput value={draft.dailyReview} onChange={(v) => set('dailyReview', v)} />
                    </Row>
                  </>
                )}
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
                  <br />
                  子分区自己也绑了「共用」方案时，仍归到最上面那个共用池，不会各算一份。
                </p>
                <p className="hint">今日已学：新卡 {counters.new} · 复习 {counters.review}；本日剩余：新卡 {Math.max(0, lim.dailyNew - counters.new)} · 复习 {Math.max(0, lim.dailyReview - counters.review)}</p>
                {(dl.dailyNew != null || dl.dailyReview != null) && (
                  <p className="hint">
                    ⚠ 本池在「本池限额」里有一层覆盖（{dl.dailyNew ?? poolOpt.dailyNew}/{dl.dailyReview ?? poolOpt.dailyReview}），
                    优先级高于方案里的数字。要让它重新由方案决定，就到「本池限额」把这两个框清空。
                  </p>
                )}
              </>
            )}
            {tab === 'deck' && (
              <>
                <p className="hint" style={{ margin: '0 0 8px' }}>
                  这里的值写进<b>「{poolName}」</b>（本池根），{isPoolChild ? `不是「${node.name}」自己——共用池只有一个额度。` : '本分区就是池根。'}
                  留空 = 跟随该池的方案（{poolOpt.dailyNew}/{poolOpt.dailyReview}）。只在方案之上临时压一档，改方案时仍然保留。
                  <br />
                  <b>填完离开输入框就自动保存</b>，不用再点按钮。
                </p>
                <Row label="每日新卡片上限（留空=跟随方案）">
                  <TextInput value={deckNew} placeholder={String(poolOpt.dailyNew)} onChange={setDeckNew} onBlur={applyDeckLimits} />
                </Row>
                <Row label="每日复习上限（留空=跟随方案）">
                  <TextInput value={deckRev} placeholder={String(poolOpt.dailyReview)} onChange={setDeckRev} onBlur={applyDeckLimits} />
                </Row>
                <div className="opt-actions">
                  <button className="btn sm" onClick={applyDeckLimits}>应用到本池（{poolName}）</button>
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
                  <button className="btn sm" onClick={() => onSetTodayLimits(poolRoot, {
                    dailyNew: todayNew.trim() === '' ? undefined : num(todayNew, lim.dailyNew),
                    dailyReview: todayRev.trim() === '' ? undefined : num(todayRev, lim.dailyReview),
                  })}>仅限今日生效（本池）</button>
                  <button className="btn sm" onClick={() => onSetTodayLimits(poolRoot, {})}>清除今日临时设置</button>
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
          <span className="hint">本方案作用于该分区<b>直属卡片</b>；子分区未绑定则继承上级（先看我的绑定，再看分区默认）。</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={saveCurrent}>保存</button>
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

function TextInput({ value, placeholder, onChange, onBlur }: {
  value: string; placeholder: string; onChange: (v: string) => void; onBlur?: () => void
}) {
  return <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { v: string; t: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
    </select>
  )
}
