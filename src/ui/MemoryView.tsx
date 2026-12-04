import { useMemo, useState } from 'react'
import type { Card, DeckOption, Tree, TreeNode } from '../core/model'
import { DEFAULT_DECK_OPTIONS, defaultDeckOption, todayStr } from '../core/model'
import { countForNode, deckStats, descendantsOf, sortedNodes } from '../core/filter'
import type { DeckStateFile } from '../storage/decks'
import { useDialog } from './Dialogs'

interface Props {
  tree: Tree
  cards: Card[]                    // 已按用户订阅/override 套用 inReview
  deckState: DeckStateFile
  onStudy: (nodeId: string | null) => void
  onToggleSubscribe: (nodeId: string, on: boolean) => void
  onSetOption: (nodeId: string, opt: DeckOption) => void
  onTogglePause: (nodeId: string) => void
  onExit: () => void
}

interface Row { node: TreeNode; depth: number; stat: ReturnType<typeof deckStats> }

const LS_KEY = 'hc:memoryExpanded'

export default function MemoryView({
  tree, cards, deckState, onStudy, onToggleSubscribe, onSetOption, onTogglePause, onExit,
}: Props) {
  const dialog = useDialog()
  const today = todayStr()
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(LS_KEY) || '[]') as string[]) } catch { return new Set() }
  })
  const [detail, setDetail] = useState<TreeNode | null>(null)

  const statOf = (id: string) => deckStats(cards, tree, id, today, Boolean(deckState.options[id]?.paused))
  const allStat = useMemo(() => {
    const inReview = cards.filter((c) => c.inReview)
    return {
      newCount: inReview.filter((c) => c.sched.reps === 0).length,
      dueCount: inReview.filter((c) => c.sched.reps > 0 && c.sched.due <= today).length,
      total: inReview.length,
    }
  }, [cards, today])

  // 只显示该用户有背诵任务的分区：分区及子孙中有 inReview 卡片才显示
  const activeIds = useMemo(() => {
    const ids = new Set<string>()
    for (const c of cards) {
      if (!c.inReview || !c.partition) continue
      for (const p of [c.partition, ...descendantsOf(tree, c.partition)]) void p
      // 把祖孙链上所有节点都标记为活跃
      let cur: string | null = c.partition
      const guard = new Set<string>()
      while (cur && !guard.has(cur)) {
        guard.add(cur)
        ids.add(cur)
        cur = tree.nodes.find((n) => n.id === cur)?.parent ?? null
      }
    }
    return ids
  }, [cards, tree])

  const rows = useMemo(() => {
    const result: Row[] = []
    const walk = (parentId: string | null, depth: number, ancestorActive: boolean) => {
      for (const n of sortedNodes(tree).filter((x) => (x.parent ?? null) === parentId)) {
        const stat = statOf(n.id)
        const active = ancestorActive || activeIds.has(n.id) || stat.total > 0 || deckState.subscribed.includes(n.id)
        if (!active) continue
        result.push({ node: n, depth, stat })
        if (expanded.has(n.id)) walk(n.id, depth + 1, active)
      }
    }
    walk(null, 0, false)
    return result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, cards, deckState, expanded, activeIds, today])

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      localStorage.setItem(LS_KEY, JSON.stringify([...next]))
      return next
    })
  }

  const resetView = () => {
    const first = new Set(tree.nodes.filter((n) => n.parent === null).map((n) => n.id))
    // 默认只展开到两级：根 + 根的子节点
    const two = new Set(first)
    for (const root of first) for (const n of tree.nodes.filter((x) => x.parent === root)) two.add(n.id)
    setExpanded(two)
    localStorage.setItem(LS_KEY, JSON.stringify([...two]))
  }

  const openDetail = async (node: TreeNode) => {
    const opt = deckState.options[node.id] ?? defaultDeckOption()
    const subscribed = deckState.subscribed.includes(node.id)
    const choice = await dialog.action(
      `分区「${node.name}」设置`,
      [
        { label: subscribed ? '取消订阅' : '订阅此分区', value: 'sub' },
        { label: opt.paused ? '恢复计划' : '暂停计划', value: 'pause' },
        { label: '更换选项组', value: 'opt' },
        { label: '取消', value: '' },
      ],
    )
    if (choice === 'sub') onToggleSubscribe(node.id, !subscribed)
    else if (choice === 'pause') onTogglePause(node.id)
    else if (choice === 'opt') {
      const options = [...DEFAULT_DECK_OPTIONS, opt]
      const v = await dialog.action('选择选项组', options.map((o) => ({ label: `${o.name}（每日新学 ${o.dailyNew}）`, value: o.id })))
      if (v) onSetOption(node.id, options.find((o) => o.id === v) ?? opt)
    }
  }

  const badge = (label: string, n: number, cls: string) => (
    <span className={`deck-badge ${cls}`} title={label}>{n}</span>
  )

  return (
    <div className="memory-view">
      <div className="content-head">
        <span className="crumb">🧠 记忆模式</span>
        <span className="substat">按你的订阅与计划显示</span>
        <div className="spacer" />
        <button className="btn sm" onClick={resetView}>重置视图</button>
        <button className="btn" onClick={onExit}>退出记忆模式</button>
      </div>

      <div className="memory-summary">
        <div className="memory-summary-item">
          <b className="blue">{allStat.newCount}</b><span>今日新学</span>
        </div>
        <div className="memory-summary-item">
          <b className="red">{allStat.dueCount}</b><span>今日复习</span>
        </div>
        <div className="memory-summary-item">
          <b className="green">{allStat.total}</b><span>排队总数</span>
        </div>
      </div>

      <div className="memory-tree">
        <button
          className={`memory-row root ${allStat.total === 0 ? 'faded' : ''}`}
          onClick={() => allStat.total > 0 && onStudy(null)}
        >
          <span className="mem-arrow" />
          <span className="mem-name">📚 全部卡片</span>
          <span className="mem-stats">
            {badge('新学', allStat.newCount, 'blue')}
            {badge('复习', allStat.dueCount, 'red')}
            {badge('排队', allStat.total, 'green')}
          </span>
          <button className="btn sm" onClick={(e) => { e.stopPropagation(); onStudy(null) }}>学习</button>
        </button>

        {rows.map(({ node, depth, stat }) => {
          const hasChildren = tree.nodes.some((n) => n.parent === node.id && activeIds.has(n.id)) && descendantsOf(tree, node.id).some((id) => id !== node.id && activeIds.has(id))
          const subscribed = deckState.subscribed.includes(node.id)
          return (
            <div key={node.id} className={`memory-row ${stat.total === 0 ? 'faded' : ''}`} style={{ paddingLeft: 8 + depth * 20 }}>
              <button className="mem-arrow" onClick={() => toggle(node.id)} title="展开/收起">
                {hasChildren ? (expanded.has(node.id) ? '▼' : '▶') : '·'}
              </button>
              <button className="mem-name" onClick={() => stat.total > 0 && onStudy(node.id)} title={stat.paused ? '计划已暂停' : ''}>
                {subscribed ? '🔔' : '📂'} {node.name} {stat.paused && <span className="paused-tag">暂停</span>}
              </button>
              <span className="mem-stats">
                {badge('新学', stat.newCount, 'blue')}
                {badge('复习', stat.dueCount, 'red')}
                {badge('排队', stat.total, 'green')}
              </span>
              <button className="btn sm" onClick={() => stat.total > 0 && onStudy(node.id)}>学习</button>
              <button className="icon-btn" title="订阅/选项组/暂停" onClick={() => openDetail(node)}>⚙</button>
            </div>
          )
        })}
        {rows.length === 0 && (
          <div className="empty" style={{ marginTop: 16 }}>
            当前用户还没有订阅任何牌组，也没有卡片加入背诵。<br />
            到浏览页对分区点「订阅」或给卡片点「加入背诵」后，这里就会显示。
          </div>
        )}
      </div>
      <p className="hint" style={{ marginTop: 16 }}>
        蓝=今日新学 · 红=今日复习 · 绿=排队总数。点 ⚙ 可订阅分区、更换选项组或暂停计划。分区展开状态会记住。
      </p>
    </div>
  )
}
