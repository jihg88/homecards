import { useState } from 'react'
import type { Tree } from '../core/model'
import { partitionChain, sortedNodes } from '../core/filter'

interface Props {
  tree: Tree
  value: string | null
  onConfirm: (id: string | null) => void
  onClose: () => void
  onAddChild?: (parentId: string | null) => Promise<void>
}

/** 逐级展开的分区选择器：点某层才展开其子层，选中高亮，确认才生效 */
export default function PartitionPicker({ tree, value, onConfirm, onClose, onAddChild }: Props) {
  const nodes = sortedNodes(tree)
  const [trail, setTrail] = useState<string[]>(value ? partitionChainIds(tree, value) : [])
  const [pending, setPending] = useState<string | null>(value)

  const childrenOf = (parentId: string | null) => nodes.filter((n) => (n.parent ?? null) === parentId)

  // 每一级只显示当前展开分支的子节点；点上层会截断 trail，其他分支的子层自动收回
  const levels: { parentId: string | null; items: typeof nodes }[] = [{ parentId: null, items: childrenOf(null) }]
  for (const id of trail) {
    const kids = childrenOf(id)
    if (kids.length) levels.push({ parentId: id, items: kids })
  }

  const choose = (levelIdx: number, id: string) => {
    setTrail((prev) => [...prev.slice(0, levelIdx), id])
    setPending(id)
  }

  const pendingPath = pending ? partitionChain(tree, pending).join(' / ') : '未分区（根目录）'

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ width: 520 }}>
        <div className="modal-head">选择分区<div className="spacer" /><button className="icon-btn" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <div className="pp-picked">当前选择：{pendingPath}</div>
          <button
            className={`pp-item ${pending === null ? 'selected' : ''}`}
            style={{ marginBottom: 12 }}
            onClick={() => { setTrail([]); setPending(null) }}
          >
            📄 未分区（根目录）
          </button>
          {levels.map((level, idx) => (
            <div className="pp-level" key={idx}>
              <div className="pp-level-label">{idx === 0 ? '第一级' : `第 ${idx + 1} 级`}{level.parentId ? ` · 属于 ${tree.nodes.find((n) => n.id === level.parentId)?.name ?? ''}` : ''}</div>
              {level.items.map((n) => {
                const inTrail = trail.includes(n.id)
                const isPending = pending === n.id
                const hasKids = childrenOf(n.id).length > 0
                return (
                  <button
                    key={n.id}
                    className={`pp-item ${isPending ? 'selected' : inTrail ? 'on-path' : ''}`}
                    onClick={() => choose(idx, n.id)}
                  >
                    {n.name}{hasKids && <span className="pp-arrow">▶ 下一级</span>}
                  </button>
                )
              })}
            </div>
          ))}
          <p className="hint" style={{ marginTop: 8 }}>点某层只预览展开它的下一级，不会立即生效；选到目标层级后点「确认分区」。</p>
          {onAddChild && (
            <button
              className="btn"
              style={{ marginTop: 10, width: '100%' }}
              onClick={async () => {
                await onAddChild(pending)
                // 创建后自动展开到新分区所在层
                setTrail(pending ? [...trail.filter((id) => id !== pending), pending] : [])
              }}
            >
              ＋ 在当前选中节点下新建子分区{pending ? `（${tree.nodes.find((n) => n.id === pending)?.name ?? ''}）` : '（根目录）'}
            </button>
          )}
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={() => onConfirm(pending)}>确认分区</button>
        </div>
      </div>
    </div>
  )
}

function partitionChainIds(tree: Tree, id: string): string[] {
  const chain: string[] = []
  let cur: string | null = id
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const node = tree.nodes.find((n) => n.id === cur)
    if (!node) break
    chain.unshift(node.id)
    cur = node.parent
  }
  return chain
}
