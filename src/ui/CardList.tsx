import { useEffect, useMemo, useRef, useState } from 'react'
import type { Card, Tree } from '../core/model'
import { isDue, partitionChain } from '../core/filter'
import { todayStr } from '../core/model'
import { useDialog } from './Dialogs'

export type SortMode = 'manual' | 'nameAll' | 'createdAll' | 'nameLevel' | 'createdLevel'

interface Props {
  cards: Card[]
  allCards: Card[]
  sortMode?: SortMode
  onSortMode?: (m: SortMode) => void
  onReorder?: (partitionId: string, orderedIds: string[]) => void
  hasQuickSession?: boolean
  onResumeQuick?: () => void
  /** 当前范围内可切片段的「全文背诵」卡数量；0 就不显示入口 */
  clipCount?: number
  onOpenClips?: () => void
  tree: Tree
  assetUrls: Record<string, string>
  /** 把"这一屏真正要画的卡片"报给上层，由它按需读取图片/音频（7000 张卡不能全量 base64） */
  onNeedAssets?: (cards: Card[]) => void
  title: string
  scopeLabel: string | null
  onClearScope: () => void
  onOpen: (card: Card) => void
  onToggleFavorite: (card: Card) => void
  onToggleReview: (card: Card) => void
  onEdit: (card: Card) => void
  onDelete: (card: Card) => void
  onBatchFavorite: (cards: Card[], favorite: boolean) => void
  onBatchReview: (cards: Card[], inReview: boolean) => void
  onBatchTag: (cards: Card[], tag: string, add: boolean) => void
  onBatchDelete: (cards: Card[]) => void
}

/**
 * 富文本转纯文本。列表每次重渲染都要跑一遍，手机上 innerHTML 解析不便宜，
 * 这里按原串缓存结果（同一张卡的正反面在列表里反复渲染时直接命中）。
 */
/** 首屏与每次追加的卡片数量 */
const PAGE_SIZE = 60

const stripCache = new Map<string, string>()
/**
 * 媒体标签先替换成空格再解析：临时 div 里的 <img src="assets/x.png"> 会让浏览器
 * 真去按相对路径加载一次（桌面端打到 dist/assets/、手机端打到 file:///assets/），
 * 全是 404，纯属白发请求。这儿只用来取文字，本来也不需要图片。
 */
const MEDIA_TAG_RE = /<\/?(img|audio|video|source|iframe)\b[^>]*>/gi
function stripHtml(html: string): string {
  const hit = stripCache.get(html)
  if (hit !== undefined) return hit
  const d = document.createElement('div')
  d.innerHTML = html.replace(MEDIA_TAG_RE, ' ')
  const out = (d.textContent || '').replace(/\s+/g, ' ').trim()
  if (stripCache.size > 3000) stripCache.clear()
  stripCache.set(html, out)
  return out
}

/** 列表里的单行预览：纯图片卡没有文字，不能显示成「空白卡片」让人以为坏掉了 */
function previewOf(html: string): string {
  const text = stripHtml(html)
  if (text) return text
  return /<img\b/i.test(html) ? '［图片卡片］' : '（空白卡片）'
}

/** 内联 SVG 图标：部分手机 WebView 首次加载时 emoji 会显示为空白，改用矢量图更稳 */
function StarIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z"
        fill="currentColor"
      />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path d="M5 7h14M10 7V5.4h4V7m-7 0 .9 12.1c.05.6.55 1 1.15 1h5.9c.6 0 1.1-.4 1.15-1L17 7"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ReviewIcon({ on }: { on: boolean }) {
  if (on) {
    return (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M8.2 12.3l2.6 2.6 5-5.4" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6.2 17.8 17.8 6.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export default function CardList({
  cards, allCards, tree, assetUrls, onNeedAssets, title, scopeLabel, onClearScope,
  onOpen, onToggleFavorite, onToggleReview, onEdit, onDelete, onBatchFavorite, onBatchReview, onBatchTag, onBatchDelete,
  sortMode = 'manual', onSortMode, onReorder, hasQuickSession, onResumeQuick, clipCount = 0, onOpenClips,
}: Props) {
  const dialog = useDialog()
  const [batch, setBatch] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [tagInput, setTagInput] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const today = todayStr()
  const dueCount = useMemo(
    () => cards.filter((c) => c.sched.reps > 0 && isDue(c, today)).length,
    [cards, today],
  )
  const canDrag = sortMode === 'manual' && !batch && Boolean(onReorder)
  const q = search.trim().toLowerCase()
  const shownCards = useMemo(
    () => (q
      ? cards.filter((c) => [c.front, c.back, c.remark, (c.tags ?? []).join(' ')].some((x) => stripHtml(x || '').toLowerCase().includes(q))
        || (q.includes('图片') && /<img\b/i.test(c.front || '')))
      : cards),
    [cards, q],
  )

  // 分页渲染：7000 张卡一次性画出来会直接卡死（每行都要跑 innerHTML），
  // 首屏只放 60 张，滚动到接近底部再追加；同时只给这一批卡片加载图片与音频。
  const [limit, setLimit] = useState(PAGE_SIZE)
  useEffect(() => { setLimit(PAGE_SIZE) }, [cards, q])
  const pageCards = useMemo(() => shownCards.slice(0, limit), [shownCards, limit])
  useEffect(() => { onNeedAssets?.(pageCards) }, [pageCards, onNeedAssets])
  const moreRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = moreRef.current
    if (!el) return
    const io = new IntersectionObserver((ents) => {
      if (ents.some((e) => e.isIntersecting)) {
        setLimit((l) => (l >= shownCards.length ? l : l + PAGE_SIZE))
      }
    }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [shownCards.length])

  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selected = allCards.filter((c) => checked.has(c.id))

  const batchDelete = async () => {
    const ok = await dialog.confirm(`确定删除选中的 ${selected.length} 张卡片？此操作不可撤销。`, '批量删除')
    if (!ok) return
    onBatchDelete(selected)
    setChecked(new Set())
  }

  const deleteOne = async (card: Card) => {
    const ok = await dialog.confirm('删除这张卡片？此操作不可撤销。', '删除卡片')
    if (ok) onDelete(card)
  }

  /** 拖动排序：只在同一分区内生效，保存该分区的新顺序 */
  const handleDrop = (target: Card) => {
    if (!dragId || !onReorder || dragId === target.id || !target.partition) { setDragId(null); return }
    const dragged = shownCards.find((c) => c.id === dragId)
    if (!dragged || dragged.partition !== target.partition) { setDragId(null); return }
    const group = shownCards.filter((c) => c.partition === target.partition).map((c) => c.id)
    const from = group.indexOf(dragId)
    const to = group.indexOf(target.id)
    if (from < 0 || to < 0) { setDragId(null); return }
    group.splice(from, 1)
    group.splice(to, 0, dragId)
    onReorder(target.partition, group)
    setDragId(null)
  }

  return (
    <div>
      <div className="content-head">
        <span className="crumb">{title}</span>
        <span className="substat">共 {cards.length} 张 · 待复习 {dueCount} 张{q ? ` · 匹配 ${shownCards.length} 张` : ''}</span>
        {scopeLabel && <span className="scope-tag">已筛选：{scopeLabel} <button className="icon-btn" onClick={onClearScope}>✕</button></span>}
        <div className="spacer" />
        <input
          className="card-search"
          data-hc-search
          placeholder="搜索卡片（正文/答案/标签）… Ctrl+K"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {onSortMode && (
          <select className="sort-select" value={sortMode} onChange={(e) => onSortMode(e.target.value as SortMode)} title="排序方式">
            <option value="manual">手动排序（按分区顺序）</option>
            <option value="nameAll">全部按首字母</option>
            <option value="createdAll">全部按创建时间</option>
            <option value="nameLevel">本层按首字母</option>
            <option value="createdLevel">本层按创建时间</option>
          </select>
        )}
        {hasQuickSession && onResumeQuick && (
          <button className="btn sm" title="继续上次未完成的临时复习" onClick={onResumeQuick}>▶ 继续临时复习</button>
        )}
        {clipCount > 0 && onOpenClips && (
          <button className="btn sm" title="古诗词片段练习：把全文背诵卡按句切开练「补下句 / 补上句」" onClick={onOpenClips}>
            📜 片段练习（{clipCount}）
          </button>
        )}
        <button className="btn sm" onClick={() => { setBatch(!batch); setChecked(new Set()) }}>{batch ? '退出批量' : '批量操作'}</button>
      </div>

      {batch && selected.length > 0 && (
        <div className="content-head" style={{ flexWrap: 'wrap' }}>
          <span className="substat">已选 {selected.length} / {cards.length} 张</span>
          <button className="btn sm" onClick={() => setChecked(new Set(cards.map((c) => c.id)))}>全选</button>
          <button className="btn sm" onClick={() => setChecked(new Set())}>清空选择</button>
          <button className="btn sm" onClick={() => onBatchFavorite(selected, true)}>批量收藏</button>
          <button className="btn sm" onClick={() => onBatchFavorite(selected, false)}>取消收藏</button>
          <button className="btn sm" onClick={() => onBatchReview(selected, true)}>正常记忆</button>
          <button className="btn sm" onClick={() => onBatchReview(selected, false)}>无需记忆</button>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="标签名"
              style={{ width: 90, padding: '4px 6px', border: '1px solid var(--border)', borderRadius: 5 }}
            />
            <button className="btn sm" disabled={!tagInput.trim()} onClick={() => { onBatchTag(selected, tagInput, true); setTagInput('') }}>加标签</button>
            <button className="btn sm" disabled={!tagInput.trim()} onClick={() => { onBatchTag(selected, tagInput, false); setTagInput('') }}>移除</button>
          </span>
          <button className="btn sm danger" onClick={batchDelete}>批量删除</button>
        </div>
      )}

      {shownCards.length === 0 ? (
        <div className="empty">{q ? '没有匹配的卡片，换个关键词试试。' : <>这里还没有卡片。<br />点右上角「新增卡片」开始录入。</>}</div>
      ) : (
        <div className="card-table">
          {pageCards.map((card) => {
            const thumb = card.images[0] ? assetUrls[card.images[0]] : null
            const due = isDue(card, today)
            return (
              <div
                className={`card-row ${canDrag && card.partition ? 'draggable' : ''} ${dragId === card.id ? 'dragging' : ''}`}
                key={card.id}
                onClick={() => batch ? toggleCheck(card.id) : onOpen(card)}
                draggable={canDrag && Boolean(card.partition)}
                onDragStart={(e) => { setDragId(card.id); e.dataTransfer.effectAllowed = 'move' }}
                onDragOver={(e) => {
                  if (!dragId || dragId === card.id) return
                  const d = shownCards.find((c) => c.id === dragId)
                  if (d && d.partition === card.partition) e.preventDefault()
                }}
                onDrop={(e) => { e.preventDefault(); handleDrop(card) }}
                onDragEnd={() => setDragId(null)}
                title={canDrag && card.partition ? '可拖动调整本分区顺序' : undefined}
              >
                {batch && (
                  <input type="checkbox" checked={checked.has(card.id)} onChange={() => toggleCheck(card.id)} onClick={(e) => e.stopPropagation()} />
                )}
                <button
                  className={`fav ${card.favorite ? 'on' : ''}`}
                  title={card.favorite ? '取消收藏' : '加入收藏'}
                  aria-label="收藏"
                  onClick={(e) => { e.stopPropagation(); onToggleFavorite(card) }}
                ><StarIcon /></button>
                <button
                  className={`fav mem ${card.inReview ? 'on' : ''}`}
                  title={card.inReview ? '正常记忆（点击标记为无需记忆）' : '无需记忆（点击恢复正常记忆）'}
                  aria-label="记忆开关"
                  onClick={(e) => { e.stopPropagation(); onToggleReview(card) }}
                ><ReviewIcon on={card.inReview} /></button>
                <div className="card-body">
                  {thumb && <img className="card-thumb" src={thumb} alt="" loading="lazy" decoding="async" />}
                  <div className="card-main">
                    <div className="card-preview">{previewOf(card.front)}</div>
                    <div className="card-meta">
                      <span>{partitionChain(tree, card.partition).join(' / ') || '未分区'}</span>
                      <span>{card.type}</span>
                      {(card.tags ?? []).map((t) => <span className="tag-chip" key={t}>#{t}</span>)}
                      {card.sched.reps === 0 ? (
                        <span className="meta-new">未学习</span>
                      ) : card.sched.interval === 0 ? (
                        <span style={{ color: '#b45309' }}><span className="due-dot" />学习中（今日）</span>
                      ) : (
                        <>
                          {due && <span style={{ color: '#b45309' }}><span className="due-dot" />今日待复习</span>}
                          <span>计划 {card.sched.due}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <button className="btn sm act-edit" onClick={(e) => { e.stopPropagation(); onEdit(card) }}>编辑</button>
                <button className="icon-btn del-btn" title="删除卡片" aria-label="删除" onClick={(e) => { e.stopPropagation(); deleteOne(card) }}><TrashIcon /></button>
              </div>
            )
          })}
          {limit < shownCards.length && (
            <div className="list-more" ref={moreRef}>
              还有 {shownCards.length - limit} 张
              <button className="btn sm" onClick={() => setLimit((l) => l + PAGE_SIZE * 4)}>再显示 {PAGE_SIZE * 4} 张</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
