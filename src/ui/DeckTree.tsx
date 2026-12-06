import { useState } from 'react'

/** 订阅铃铛图标：内联 SVG，避免 emoji 在部分手机 WebView 首次加载时显示为空白占位 */
function BellIcon({ state }: { state: 'on' | 'off' | 'excepted' }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={{ display: 'block' }}>
      <path
        d="M12 3.2a4.6 4.6 0 0 0-4.6 4.6v3.9L5.6 15h12.8l-1.8-3.3V7.8A4.6 4.6 0 0 0 12 3.2z"
        fill={state === 'on' ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M9.8 18.4a2.2 2.2 0 0 0 4.4 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      {state !== 'on' && (
        <path d="M4.4 4.4 19.6 19.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      )}
    </svg>
  )
}
import type { Card, Tree, TreeNode } from '../core/model'
import { countForNode, descendantsOf, dueCountForNode, partitionChain, sortedNodes } from '../core/filter'
import { todayStr } from '../core/model'
import { useDialog } from './Dialogs'

interface Props {
  tree: Tree
  cards: Card[]
  selectedId: string | null
  filterActive: boolean
  mobileOpen?: boolean
  onCloseMobile?: () => void
  onSelect: (id: string | null) => void
  onForceSelect: (id: string | null) => void
  onAddChild: (parentId: string | null) => void
  onRename: (node: TreeNode, name: string) => void
  onReparent: (node: TreeNode, parentId: string | null) => void
  onDelete: (node: TreeNode) => void
  subscribedIds?: string[]                     // 兼容保留
  subStates?: Record<string, { effective: boolean; excepted: boolean }>
  onToggleSubscribe?: (nodeId: string, on: boolean) => void
  /** 打开学习方案面板（预览模式也能配分区默认方案） */
  onOpenOptions?: (node: TreeNode) => void
}

interface Row { node: TreeNode; depth: number }

function buildRows(tree: Tree, parentId: string | null, depth: number, expanded: Set<string> | null): Row[] {
  const children = sortedNodes(tree).filter((n) => (n.parent ?? null) === parentId)
  return children.flatMap((n) => {
    // expanded 为 null 表示搜索态：展开全部命中路径
    const kids = expanded === null || expanded.has(n.id) ? buildRows(tree, n.id, depth + 1, expanded) : []
    return [{ node: n, depth }, ...kids]
  })
}

export default function DeckTree({
  tree, cards, selectedId, filterActive, mobileOpen, onCloseMobile,
  onSelect, onForceSelect, onAddChild, onRename, onReparent, onDelete,
  subscribedIds = [], subStates, onToggleSubscribe, onOpenOptions,
}: Props) {
  const subOf = (id: string) => subStates?.[id] ?? { effective: subscribedIds.includes(id), excepted: false }
  const dialog = useDialog()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(tree.nodes.map((n) => n.id)))
  const [reparenting, setReparenting] = useState<TreeNode | null>(null)
  const [newParent, setNewParent] = useState<string>('')
  const [search, setSearch] = useState('')
  const [menuNode, setMenuNode] = useState<TreeNode | null>(null)
  const today = todayStr()

  const q = search.trim().toLowerCase()
  // 搜索命中节点自身或任一祖先（如"数学"能匹配"分数除法"），并保留祖先链
  const visibleIds = new Set<string>()
  if (q) {
    for (const n of tree.nodes) {
      if (partitionChain(tree, n.id).some((name) => name.toLowerCase().includes(q))) {
        for (const p of partitionChain(tree, n.id)) {
          const hit = tree.nodes.find((x) => x.name === p)
          if (hit) visibleIds.add(hit.id)
        }
        visibleIds.add(n.id)
      }
    }
  }
  const rows = buildRows(tree, null, 0, q ? null : expanded).filter((r) => !q || visibleIds.has(r.node.id))

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openReparent = (node: TreeNode) => {
    setReparenting(node)
    setNewParent(node.parent ?? '')
  }

  const confirmReparent = () => {
    if (!reparenting) return
    const parentId = newParent || null
    if (parentId === reparenting.id) return
    onReparent(reparenting, parentId)
    setReparenting(null)
  }

  const rename = async (node: TreeNode) => {
    const name = await dialog.prompt('分区新名称', node.name)
    if (name && name.trim()) onRename(node, name.trim())
  }

  const remove = async (node: TreeNode) => {
    const ok = await dialog.confirm(
      `删除分区「${node.name}」及其子分区？卡片不会被删除，会变为“未分区”。`,
      '删除分区',
    )
    if (ok) onDelete(node)
  }

  const excluded = reparenting ? new Set(descendantsOf(tree, reparenting.id)) : new Set<string>()

  return (
    <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`}>
      <div className="sidebar-head">
        <strong>知识分区</strong>
        <div className="spacer" />
        <button className="icon-btn" title="新建根分区" onClick={() => onAddChild(null)}>＋</button>
        <button className="icon-btn sidebar-close" title="收起" onClick={onCloseMobile}>✕</button>
      </div>
      <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)' }}>
        <input
          className="filter-search"
          style={{ margin: 0 }}
          placeholder="搜索分区（含上级名称）…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {filterActive && (
          <div className="filter-notice">高级筛选生效中：双击分区或点行尾「跳转」切换</div>
        )}
      </div>
      <div className="tree">
        {!q && (
          <div
            className={`tree-row ${selectedId === null ? 'active' : ''} ${filterActive ? 'filter-active' : ''}`}
            onClick={() => { onSelect(null); onCloseMobile?.() }}
            onDoubleClick={() => onForceSelect(null)}
          >
            <span className="tree-arrow" />
            <span className="tree-name">全部卡片</span>
            <span className="tree-count">{cards.length}</span>
          </div>
        )}
        {rows.map(({ node, depth }) => {
          const hasChildren = tree.nodes.some((n) => n.parent === node.id)
          const due = dueCountForNode(cards, tree, node.id, today)
          const total = countForNode(cards, tree, node.id)
          return (
            <div
              key={node.id}
              className={`tree-row ${selectedId === node.id ? 'active' : ''} ${filterActive ? 'filter-active' : ''}`}
              style={{ paddingLeft: 6 + depth * 17 }}
              onClick={() => { onSelect(node.id); onCloseMobile?.() }}
              onDoubleClick={() => onForceSelect(node.id)}
              title={filterActive ? '单击不切换；双击或点「跳转」可强制切换并清除筛选' : node.name}
            >
              <span className="tree-arrow" onClick={(e) => { e.stopPropagation(); toggle(node.id) }}>
                {hasChildren ? (expanded.has(node.id) ? '▼' : '▶') : '·'}
              </span>
              <span className="tree-name">{node.name}</span>
              {due > 0 ? (
                <span className="tree-count due" title={`今日任务 ${due} 张`}>📌{due}</span>
              ) : (
                <span className="tree-count" title={`共 ${total} 张`}>{total}</span>
              )}
              <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
                {filterActive && (
                  <button className="btn sm jump-btn" title="强制跳转到该分区并清除筛选" onClick={() => onForceSelect(node.id)}>↪ 跳转</button>
                )}
                {onToggleSubscribe && (() => {
                  const s = subOf(node.id)
                  return (
                    <button
                      className={`sub-btn ${s.effective ? 'on' : ''} ${s.excepted ? 'excepted' : ''}`}
                      title={s.excepted
                        ? '父分区已订阅，此分区被单独取消（点击恢复订阅）'
                        : s.effective ? '已订阅（含子分区），点击取消订阅' : '订阅此分区（含子分区），加入记忆模式'}
                      onClick={() => onToggleSubscribe(node.id, !s.effective)}
                    >
                      <BellIcon state={s.effective ? 'on' : s.excepted ? 'excepted' : 'off'} />
                    </button>
                  )
                })()}
                <button className="icon-btn" title="分区操作" onClick={() => setMenuNode(node)}>⚙</button>
              </span>
            </div>
          )
        })}
      </div>

      {menuNode && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMenuNode(null) }}>
          <div className="modal" style={{ width: 360 }}>
            <div className="modal-head">分区「{menuNode.name}」操作</div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenuNode(null); rename(menuNode) }}>✎ 重命名</button>
              {onOpenOptions && (
                <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { const n = menuNode; setMenuNode(null); onOpenOptions(n) }}>
                  ⚙ 学习方案 / 分区默认
                </button>
              )}
              <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenuNode(null); onAddChild(menuNode.id) }}>＋ 新建子分区</button>
              <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { openReparent(menuNode); setMenuNode(null) }}>⇄ 移动到其他分区</button>
              {onToggleSubscribe && (
                <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { onToggleSubscribe(menuNode.id, !subOf(menuNode.id).effective); setMenuNode(null) }}>
                  {subOf(menuNode.id).effective ? '🔕 取消订阅' : '🔔 订阅此分区'}
                </button>
              )}
              <button className="btn danger" style={{ justifyContent: 'flex-start' }} onClick={() => { setMenuNode(null); remove(menuNode) }}>🗑 删除分区</button>
            </div>
            <div className="modal-foot">
              <div className="spacer" />
              <button className="btn" onClick={() => setMenuNode(null)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {reparenting && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setReparenting(null) }}>
          <div className="modal" style={{ width: 420 }}>
            <div className="modal-head">移动「{reparenting.name}」到…</div>
            <div className="modal-body">
              <select value={newParent} onChange={(e) => setNewParent(e.target.value)} style={{ width: '100%', padding: 8 }}>
                <option value="">（根目录）</option>
                {sortedNodes(tree).filter((n) => !excluded.has(n.id)).map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
            </div>
            <div className="modal-foot">
              <div className="spacer" />
              <button className="btn" onClick={() => setReparenting(null)}>取消</button>
              <button className="btn primary" onClick={confirmReparent}>移动</button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
