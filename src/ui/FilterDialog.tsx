import { useMemo, useState } from 'react'
import type { Card, QuickMode, Tree } from '../core/model'
import { QUICK_MODE_LABELS } from '../core/model'
import { allTags, countForNode, partitionChain, sortedNodes } from '../core/filter'

export interface FilterResult {
  scope: string[] | null
  cardIds: string[] | null
  tags: string[] | null
  favoriteOnly: boolean
  reviewOnly: boolean
  /** 本次临时复习的单词/短语卡玩法；其他牌型不受影响 */
  quickMode?: QuickMode
}

const QUICK_MODES: QuickMode[] = ['flashcard', 'flashcard-swap', 'quiz-en2cn', 'quiz-cn2en', 'quiz-spell', 'random']

interface Props {
  tree: Tree
  cards: Card[]
  initialScope: string[] | null
  initialCardIds: string[] | null
  initialTags: string[] | null
  initialFavoriteOnly?: boolean
  initialReviewOnly?: boolean
  onApply: (result: FilterResult) => void
  onQuickReview: (result: FilterResult) => void
  onClose: () => void
}

function stripHtml(html: string): string {
  // 同 CardList：先摘掉媒体标签，否则临时 div 会替我们发一轮 404 的图片请求
  const d = document.createElement('div')
  d.innerHTML = html.replace(/<\/?(img|audio|video|source|iframe)\b[^>]*>/gi, ' ')
  return (d.textContent || '').replace(/\s+/g, ' ').trim()
}

export default function FilterDialog({
  tree, cards, initialScope, initialCardIds, initialTags, initialFavoriteOnly, initialReviewOnly, onApply, onQuickReview, onClose,
}: Props) {
  const [tab, setTab] = useState<'partition' | 'tag' | 'card'>('partition')
  const [parts, setParts] = useState<Set<string>>(new Set(initialScope ?? []))
  const [cardIds, setCardIds] = useState<Set<string>>(new Set(initialCardIds ?? []))
  const [tags, setTags] = useState<Set<string>>(new Set(initialTags ?? []))
  const [favoriteOnly, setFavoriteOnly] = useState(Boolean(initialFavoriteOnly))
  const [reviewOnly, setReviewOnly] = useState(Boolean(initialReviewOnly))
  const [quickMode, setQuickMode] = useState<QuickMode>('flashcard')
  const [showQuickOpts, setShowQuickOpts] = useState(false)
  const [search, setSearch] = useState('')
  const [partSearch, setPartSearch] = useState('')

  const nodes = sortedNodes(tree)
  const tagList = useMemo(() => allTags(cards), [cards])
  const tagsInUse = useMemo(() => allTags(cards), [cards])

  // 卡片搜索：匹配正文、完整分区链（含父节点名）、标签
  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return cards
    return cards.filter((c) => {
      const chain = partitionChain(tree, c.partition).join(' ').toLowerCase()
      const cardTags = (c.tags ?? []).join(' ').toLowerCase()
      return stripHtml(c.front).toLowerCase().includes(q) || chain.includes(q) || cardTags.includes(q)
    })
  }, [cards, tree, search])

  const partRows = useMemo(() => {
    const q = partSearch.trim().toLowerCase()
    const result: { id: string; depth: number; name: string }[] = []
    const walk = (parentId: string | null, depth: number) => {
      for (const n of nodes.filter((x) => (x.parent ?? null) === parentId)) {
        const chain = partitionChain(tree, n.id).join(' ')
        if (!q || chain.toLowerCase().includes(q) || n.name.toLowerCase().includes(q)) {
          result.push({ id: n.id, depth, name: n.name })
        }
        walk(n.id, depth + 1)
      }
    }
    walk(null, 0)
    return result
  }, [nodes, tree, partSearch])

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setter(next)
  }

  const apply = (mode: 'browse' | 'quick') => {
    const base = tab === 'partition' ? { scope: parts.size ? [...parts] : null, cardIds: null, tags: null }
      : tab === 'tag' ? { scope: null, cardIds: null, tags: tags.size ? [...tags] : null }
      : { scope: null, cardIds: cardIds.size ? [...cardIds] : null, tags: null }
    const result: FilterResult = { ...base, favoriteOnly, reviewOnly }
    if (mode === 'quick') onQuickReview({ ...result, quickMode })
    else onApply(result)
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <div className="modal-head">
          <span>高级筛选</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="filter-rules">
            <div className="field-label" style={{ marginBottom: 6 }}>优先规则（可与下方任意筛选叠加）</div>
            <label className="checkbox"><input type="checkbox" checked={favoriteOnly} onChange={(e) => setFavoriteOnly(e.target.checked)} /> ⭐ 只显示收藏</label>
            <label className="checkbox"><input type="checkbox" checked={reviewOnly} onChange={(e) => setReviewOnly(e.target.checked)} /> 📚 只显示纳入背诵</label>
          </div>
          <div className="tabs">
            <button className={tab === 'partition' ? 'active' : ''} title="按分区多选" onClick={() => setTab('partition')}>按分区</button>
            <button className={tab === 'tag' ? 'active' : ''} title="按标签筛选" onClick={() => setTab('tag')}>按标签</button>
            <button className={tab === 'card' ? 'active' : ''} title="手动勾选卡片" onClick={() => setTab('card')}>按卡片</button>
          </div>

          {tab === 'partition' ? (
            <>
              <p className="hint">勾选任意分区（含子分区），层级展示。不选 = 不限分区。</p>
              <input className="filter-search" placeholder="搜索分区…" value={partSearch} onChange={(e) => setPartSearch(e.target.value)} />
              <div className="filter-list">
                {partRows.map(({ id, depth, name }) => (
                  <label className="filter-item" key={id} style={{ paddingLeft: 12 + depth * 18 }}>
                    <input type="checkbox" checked={parts.has(id)} onChange={() => toggle(parts, setParts, id)} />
                    <span>{depth > 0 && <span style={{ color: '#cbd5e1' }}>{'└ '.repeat(1)}</span>}{name}</span>
                    <div className="spacer" />
                    <small>{countForNode(cards, tree, id)} 张</small>
                  </label>
                ))}
              </div>
            </>
          ) : tab === 'tag' ? (
            <>
              <p className="hint">勾选标签，匹配含任一标签的卡片（跨分区）。不选 = 不限标签。</p>
              {tagList.length === 0 ? (
                <div className="empty">还没有标签。可在卡片列表的「批量操作」中给卡片分配标签。</div>
              ) : (
                <div className="filter-list">
                  {tagList.map((t) => (
                    <label className="filter-item" key={t}>
                      <input type="checkbox" checked={tags.has(t)} onChange={() => toggle(tags, setTags, t)} />
                      <span className="tag-chip">#{t}</span>
                      <div className="spacer" />
                      <small>{cards.filter((c) => (c.tags ?? []).includes(t)).length} 张</small>
                    </label>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <input className="filter-search" placeholder="搜索题目、上级分区名或标签…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button className="btn sm" onClick={() => setCardIds(new Set(filteredCards.map((c) => c.id)))}>全选当前结果</button>
                <button className="btn sm" onClick={() => setCardIds(new Set())}>清空</button>
              </div>
              <div className="filter-list">
                {filteredCards.map((c) => (
                  <label className="filter-item" key={c.id}>
                    <input type="checkbox" checked={cardIds.has(c.id)} onChange={() => toggle(cardIds, setCardIds, c.id)} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stripHtml(c.front) || '（空白）'}</span>
                    <div className="spacer" />
                    <small>{partitionChain(tree, c.partition).join(' / ') || '未分区'}</small>
                  </label>
                ))}
              </div>
            </>
          )}

          <div className="quick-opts">
            <button className="quick-opts-toggle" onClick={() => setShowQuickOpts((v) => !v)}>
              <span>{showQuickOpts ? '▾' : '▸'} 更多（高级）设置 · 临时复习玩法</span>
              <small>{QUICK_MODE_LABELS[quickMode]}</small>
            </button>
            {showQuickOpts && (
              <div className="quick-opts-body">
                <p className="hint" style={{ margin: '0 0 8px' }}>
                  只对本次临时复习里的<b>单词 / 短语卡</b>生效，其他牌型仍是普通闪卡；不写入记忆曲线、不影响全局设置。
                </p>
                <div className="quick-mode-grid">
                  {QUICK_MODES.map((m) => (
                    <label key={m} className={`quick-mode-item ${quickMode === m ? 'on' : ''}`}>
                      <input type="radio" name="quickMode" checked={quickMode === m} onChange={() => setQuickMode(m)} />
                      <span>{QUICK_MODE_LABELS[m]}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="modal-foot">
          <span className="hint">未选任何条件 = 全部卡片 · 可用标签 {tagsInUse.length} 个</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn" onClick={() => apply('quick')}>⚡ 临时复习</button>
          <button className="btn primary" onClick={() => apply('browse')}>应用到浏览</button>
        </div>
      </div>
    </div>
  )
}
