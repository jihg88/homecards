import { useMemo, useState } from 'react'
import type { Card, Tree } from '../core/model'
import { countForNode, sortedNodes } from '../core/filter'

export interface FilterResult {
  scope: string[] | null
  cardIds: string[] | null
}

interface Props {
  tree: Tree
  cards: Card[]
  initialScope: string[] | null
  initialCardIds: string[] | null
  onApply: (result: FilterResult) => void
  onQuickReview: (result: FilterResult) => void
  onClose: () => void
}

function stripHtml(html: string): string {
  const d = document.createElement('div')
  d.innerHTML = html
  return (d.textContent || '').replace(/\s+/g, ' ').trim()
}

export default function FilterDialog({ tree, cards, initialScope, initialCardIds, onApply, onQuickReview, onClose }: Props) {
  const [tab, setTab] = useState<'partition' | 'card'>('partition')
  const [parts, setParts] = useState<Set<string>>(new Set(initialScope ?? []))
  const [cardIds, setCardIds] = useState<Set<string>>(new Set(initialCardIds ?? []))
  const [search, setSearch] = useState('')

  const nodes = sortedNodes(tree)
  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return cards
    return cards.filter((c) => {
      const pname = tree.nodes.find((n) => n.id === c.partition)?.name ?? ''
      return stripHtml(c.front).toLowerCase().includes(q) || pname.toLowerCase().includes(q)
    })
  }, [cards, tree, search])

  const togglePart = (id: string) => setParts((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleCard = (id: string) => setCardIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const apply = (mode: 'browse' | 'quick') => {
    const result: FilterResult = tab === 'partition'
      ? { scope: parts.size ? [...parts] : null, cardIds: null }
      : { scope: null, cardIds: cardIds.size ? [...cardIds] : null }
    if (mode === 'quick') onQuickReview(result)
    else onApply(result)
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <div className="modal-head">
          <span>自定义回顾范围</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="tabs">
            <button className={tab === 'partition' ? 'active' : ''} onClick={() => setTab('partition')}>按分区多选</button>
            <button className={tab === 'card' ? 'active' : ''} onClick={() => setTab('card')}>手动勾选卡片</button>
          </div>

          {tab === 'partition' ? (
            <>
              <p className="hint">勾选任意分区（含其子分区），不限单一分支。不选 = 全部卡片。</p>
              <div className="filter-list">
                {nodes.map((n) => (
                  <label className="filter-item" key={n.id}>
                    <input type="checkbox" checked={parts.has(n.id)} onChange={() => togglePart(n.id)} />
                    <span>{n.name}</span>
                    <div className="spacer" />
                    <small>{countForNode(cards, tree, n.id)} 张</small>
                  </label>
                ))}
              </div>
            </>
          ) : (
            <>
              <input className="filter-search" placeholder="搜索题目或分区…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button className="btn sm" onClick={() => setCardIds(new Set(filteredCards.map((c) => c.id)))}>全选当前结果</button>
                <button className="btn sm" onClick={() => setCardIds(new Set())}>清空</button>
              </div>
              <div className="filter-list">
                {filteredCards.map((c) => (
                  <label className="filter-item" key={c.id}>
                    <input type="checkbox" checked={cardIds.has(c.id)} onChange={() => toggleCard(c.id)} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stripHtml(c.front) || '（空白）'}</span>
                    <div className="spacer" />
                    <small>{tree.nodes.find((n) => n.id === c.partition)?.name ?? '未分区'}</small>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="hint">{tab === 'partition' ? `已选 ${parts.size} 个分区` : `已选 ${cardIds.size} 张卡片`} · 未选表示全部</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn" onClick={() => apply('quick')}>⚡ 开始临时复习</button>
          <button className="btn primary" onClick={() => apply('browse')}>应用到浏览</button>
        </div>
      </div>
    </div>
  )
}
