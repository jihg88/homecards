import { useMemo, useState } from 'react'
import type { Card, Tree, TreeNode } from '../core/model'
import { todayStr } from '../core/model'
import { sortedNodes } from '../core/filter'
import { deckStats, type DeckStats } from '../core/studyQueue'
import { computeSubStates, isDeckPaused, optionSource, type DeckDefaults, type DeckStateFile } from '../storage/decks'

interface Props {
  tree: Tree
  cards: Card[]
  deckState: DeckStateFile
  deckDefaults?: DeckDefaults
  onStudy: (nodeId: string | null) => void
  /** 今日任务已清空时的「加练」：不受每日上限，把该分区的新卡与到期复习全取出来 */
  onPractice: (nodeId: string | null) => void
  onToggleSubscribe: (nodeId: string, on: boolean) => void
  onOpenOptions: (node: TreeNode) => void
  onTogglePause: (nodeId: string) => void
}

const LS_KEY = 'hc:memoryExpanded'

interface Row { node: TreeNode; depth: number; stat: DeckStats }

/** 「今天还有没有活」：学习中 + 额度内的新卡 + 到期复习 */
const dueOf = (s: DeckStats | undefined): number =>
  s ? s.newCount + s.learningCount + s.reviewCount : 0

export default function MemoryView({
  tree, cards, deckState, deckDefaults, onStudy, onPractice, onToggleSubscribe, onOpenOptions, onTogglePause,
}: Props) {
  const today = todayStr()
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(LS_KEY) || '[]') as string[]) } catch { return new Set() }
  })

  const subStates = useMemo(() => computeSubStates(tree, deckState), [tree, deckState])
  const statMap = useMemo(() => {
    const m: Record<string, DeckStats> = {}
    for (const n of tree.nodes) m[n.id] = deckStats(cards, tree, deckState, n.id, { today, shared: deckDefaults })
    return m
  }, [cards, tree, deckState, deckDefaults, today])

  // 总览：把各顶层分区（含子孙）配额内可用量相加
  const allStat = useMemo(() => {
    const roots = tree.nodes.filter((n) => n.parent === null)
    const sum = { newCount: 0, learningCount: 0, reviewCount: 0, total: 0 }
    for (const r of roots) {
      if (roots.length === 1) continue
      const s = statMap[r.id]
      if (!s) continue
      sum.newCount += s.newCount; sum.learningCount += s.learningCount
      sum.reviewCount += s.reviewCount; sum.total += s.total
    }
    if (roots.length === 1 && statMap[roots[0].id]) return statMap[roots[0].id]
    return { ...sum, paused: false }
  }, [tree, statMap])

  const rows = useMemo(() => {
    const result: Row[] = []
    const walk = (parentId: string | null, depth: number) => {
      for (const n of sortedNodes(tree).filter((x) => (x.parent ?? null) === parentId)) {
        const stat = statMap[n.id]
        const sub = subStates[n.id]
        const meaningful = stat.total > 0 || hasDescendantCards(tree, statMap, n.id)
        if (!sub?.effective || !meaningful) continue
        result.push({ node: n, depth, stat })
        if (expanded.has(n.id)) walk(n.id, depth + 1)
      }
    }
    walk(null, 0)
    return result
  }, [tree, statMap, subStates, expanded])

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      localStorage.setItem(LS_KEY, JSON.stringify([...next]))
      return next
    })
  }

  const resetView = () => {
    const two = new Set<string>()
    for (const n of tree.nodes) if (n.parent === null || tree.nodes.some((x) => x.id === n.parent && x.parent === null)) two.add(n.id)
    setExpanded(two)
    localStorage.setItem(LS_KEY, JSON.stringify([...two]))
  }

  const badge = (label: string, n: number, cls: string) => (
    <span className={`deck-badge ${cls}`} title={label}>{n}</span>
  )

  const allDue = dueOf(allStat)

  return (
    <div className="memory-view">
      <div className="content-head">
        <span className="crumb">🧠 记忆模式</span>
        <span className="substat">按你的订阅与学习方案显示</span>
        <div className="spacer" />
        <button className="btn sm" onClick={resetView}>重置视图</button>
      </div>

      <div className="memory-legend">
        <span><i className="lg blue" />新卡 {allStat.newCount}</span>
        <span><i className="lg red" />学习中 {allStat.learningCount}</span>
        <span><i className="lg green" />复习 {allStat.reviewCount}</span>
        <span className="hint">新卡=还没学过（受各分区每日上限）；学习中=今天学过、还在当天短周期；复习=以前学过、今天到期</span>
      </div>

      <div className={`memory-quick ${allDue === 0 && allStat.total > 0 ? 'is-done' : ''}`}>
        <div className="quick-info">
          {allDue === 0 && allStat.total > 0 ? (
            <>
              <b>✅ 今日任务已完成</b>
              <span className="hint">这个范围内今天没有到期的新卡或复习了。想多练可以「加练」，不受每日上限。</span>
            </>
          ) : (
            <>
              <b>📚 快速学习</b>
              <span className="hint">今日任务：新卡 {allStat.newCount} · 学习中 {allStat.learningCount} · 复习 {allStat.reviewCount}</span>
            </>
          )}
        </div>
        {allDue === 0 && allStat.total > 0 ? (
          <button className="btn quick-study ghost" data-tour="memory-start" onClick={() => onPractice(null)}>加练一轮</button>
        ) : (
          <button className="btn quick-study" data-tour="memory-start" disabled={allDue === 0} onClick={() => onStudy(null)}>⚡ 开始</button>
        )}
      </div>

      <div className="memory-tree">
        {rows.map(({ node, depth, stat }) => {
          const hasChildren = tree.nodes.some((n) => n.parent === node.id && subStates[n.id]?.effective)
          const paused = isDeckPaused(deckState, node.id)
          const due = dueOf(stat)
          return (
            <div key={node.id} className={`memory-row ${stat.total === 0 ? 'faded' : ''}`} style={{ paddingLeft: 8 + depth * 20 }}>
              <button
                className="mem-arrow"
                onClick={(e) => { e.stopPropagation(); toggle(node.id) }}
                title="展开/收起"
                disabled={!hasChildren}
              >
                {hasChildren ? (expanded.has(node.id) ? '▼' : '▶') : '·'}
              </button>
              <button className="mem-name" onClick={() => due > 0 && onStudy(node.id)} title={paused ? '计划已暂停' : ''}>
                {node.name} {paused && <span className="paused-tag">暂停</span>}
                {due === 0 && stat.total > 0 && !paused && <span className="done-tag">今日已完成</span>}
              </button>
              <span className="mem-stats">
                {badge('新卡', stat.newCount, 'blue')}
                {badge('学习中', stat.learningCount, 'red')}
                {badge('复习', stat.reviewCount, 'green')}
              </span>
              {due > 0 ? (
                <button className="btn sm" onClick={() => onStudy(node.id)}>学习</button>
              ) : (
                <button className="btn sm ghost" disabled={stat.total === 0} onClick={() => onPractice(node.id)} title="不受每日上限，把新卡与到期复习全取出来">加练</button>
              )}
              <button className="icon-btn" title="学习方案" onClick={() => onOpenOptions(node)}>⚙</button>
            </div>
          )
        })}
        {rows.length === 0 && (
          <div className="empty" style={{ marginTop: 16 }}>
            当前用户还没有订阅任何分区。<br />
            到预览模式左侧栏，对分区点 🔔 订阅后，该分区全部卡片（含以后新增）会自动进入记忆模式。
          </div>
        )}
      </div>
      <p className="hint" style={{ marginTop: 14 }}>
        每个分区独立计算每日上限；未绑定方案的分区自动继承上级方案（含预览模式里配的「分区默认方案」）。点 ⚙ 可切换方案、调整上限、暂停计划。
        <br />
        同名方案开启「子分区共用上限」时，整棵子树的今日任务合在一起算（英语单词 30 个 / 天就是这种）。
      </p>

      {/* 订阅/暂停快捷入口：只对已订阅分区显示暂停切换 */}
      {rows.length > 0 && (
        <p className="hint" style={{ marginTop: 6 }}>
          需要取消订阅或暂停某个分区？点该分区 ⚙ 里的「暂停计划」，或回预览模式左侧点 🔔。
          <button className="link-btn" onClick={() => { const first = rows[0]; if (first) onTogglePause(first.node.id) }}>（快捷：暂停/恢复第一个分区）</button>
        </p>
      )}
    </div>
  )
}

function hasDescendantCards(tree: Tree, statMap: Record<string, DeckStats>, nodeId: string): boolean {
  let found = false
  for (const n of tree.nodes) {
    if (n.parent === nodeId) {
      if ((statMap[n.id]?.total ?? 0) > 0 || hasDescendantCards(tree, statMap, n.id)) { found = true; break }
    }
  }
  return found
}
