import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Card, Rating, TreeNode } from './core/model'
import { makeCard, todayStr, uid } from './core/model'
import { cardsInScope, descendantsOf, isDue } from './core/filter'
import { shuffle } from './core/shuffle'
import { applyRating } from './core/scheduling'
import { getStorage, join } from './storage/VaultStorage'
import {
  appendReview, deleteCard, loadAssetUrls, loadVault, saveCard, saveTree, type VaultData,
} from './storage/vault'
import { compressImage } from './storage/image'
import DeckTree from './ui/DeckTree'
import CardList from './ui/CardList'
import CardEditor from './ui/CardEditor'
import CardDetail from './ui/CardDetail'
import ReviewView from './ui/ReviewView'
import FilterDialog, { type FilterResult } from './ui/FilterDialog'

type View = 'browse' | 'editor' | 'review'

export default function App() {
  const [storage] = useState(() => getStorage())
  const [vaultPath, setVaultPathState] = useState<string | null>(null)
  const [data, setData] = useState<VaultData | null>(null)
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})
  const [view, setView] = useState<View>('browse')
  const [selectedNode, setSelectedNode] = useState<string | null>(null)
  const [filterScope, setFilterScope] = useState<string[] | null>(null)
  const [filterCardIds, setFilterCardIds] = useState<string[] | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [editingCard, setEditingCard] = useState<Card | null>(null)
  const [detailCard, setDetailCard] = useState<Card | null>(null)
  const [reviewQueue, setReviewQueue] = useState<Card[]>([])
  const [reviewKey, setReviewKey] = useState(0)
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(true)

  const deviceId = useMemo(() => {
    let id = localStorage.getItem('hc:deviceId')
    if (!id) {
      id = `PC-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
      localStorage.setItem('hc:deviceId', id)
    }
    return id
  }, [])

  const notify = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 2600)
  }, [])

  const reload = useCallback(async (root: string) => {
    const d = await loadVault(storage, root)
    setData(d)
    const urls = await loadAssetUrls(storage, root, d.cards)
    setAssetUrls(urls)
  }, [storage])

  useEffect(() => {
    ;(async () => {
      try {
        let p = await storage.getVaultPath()
        if (!p) p = await storage.selectVault()
        if (p) {
          setVaultPathState(p)
          await reload(p)
        }
      } catch (e) {
        notify(`加载知识库失败：${e instanceof Error ? e.message : String(e)}`)
      }
      setLoading(false)
    })()
  }, [storage, reload, notify])

  const setVault = async (p: string) => {
    await storage.setVaultPath(p)
    setVaultPathState(p)
    setView('browse')
    setDetailCard(null)
    await reload(p)
    notify('知识库已切换')
  }

  const chooseVault = async () => {
    const p = await storage.selectVault()
    if (p) await setVault(p)
  }

  const visibleCards = useMemo(() => {
    if (!data) return []
    let list = cardsInScope(data.cards, data.tree, filterScope)
    if (filterCardIds) list = list.filter((c) => filterCardIds.includes(c.id))
    return list
  }, [data, filterScope, filterCardIds])

  const scopeLabel = filterCardIds
    ? `手动勾选 ${filterCardIds.length} 张`
    : filterScope
      ? filterScope.map((id) => data?.tree.nodes.find((n) => n.id === id)?.name ?? id).join('、')
      : null

  const title = selectedNode
    ? data?.tree.nodes.find((n) => n.id === selectedNode)?.name ?? '分区'
    : scopeLabel ? '筛选结果' : '全部卡片'

  const selectNode = (id: string | null) => {
    setSelectedNode(id)
    setFilterScope(null)
    setFilterCardIds(null)
    setView('browse')
  }

  const applyFilter = (result: FilterResult) => {
    setFilterScope(result.scope)
    setFilterCardIds(result.cardIds)
    setSelectedNode(null)
    setFilterOpen(false)
    setView('browse')
  }

  const saveCardNow = async (card: Card) => {
    if (!vaultPath) return
    await saveCard(storage, vaultPath, card, deviceId)
    await reload(vaultPath)
    setEditingCard(null)
    setDetailCard(null)
    setView('browse')
    notify('卡片已保存')
  }

  const toggleFavorite = async (card: Card) => {
    if (!vaultPath) return
    const next = { ...card, favorite: !card.favorite }
    await saveCard(storage, vaultPath, next, deviceId)
    setDetailCard((prev) => (prev?.id === card.id ? next : prev))
    await reload(vaultPath)
  }

  const batchFavorite = async (cards: Card[], favorite: boolean) => {
    if (!vaultPath) return
    for (const c of cards) await saveCard(storage, vaultPath, { ...c, favorite }, deviceId)
    await reload(vaultPath)
    notify(`已批量${favorite ? '收藏' : '取消收藏'} ${cards.length} 张`)
  }

  const batchDelete = async (cards: Card[]) => {
    if (!vaultPath) return
    for (const c of cards) await deleteCard(storage, vaultPath, c.id)
    await reload(vaultPath)
    notify(`已删除 ${cards.length} 张`)
  }

  const addChild = async (parentId: string | null) => {
    if (!data || !vaultPath) return
    const name = window.prompt('新分区名称')
    if (!name?.trim()) return
    const node: TreeNode = {
      id: uid('n'),
      parent: parentId,
      name: name.trim(),
      order: data.tree.nodes.filter((n) => (n.parent ?? null) === parentId).length,
    }
    await saveTree(storage, vaultPath, { ...data.tree, nodes: [...data.tree.nodes, node] }, deviceId)
    await reload(vaultPath)
    notify('分区已创建')
  }

  const renameNode = async (node: TreeNode, name: string) => {
    if (!data || !vaultPath) return
    const tree = { ...data.tree, nodes: data.tree.nodes.map((n) => (n.id === node.id ? { ...n, name } : n)) }
    await saveTree(storage, vaultPath, tree, deviceId)
    await reload(vaultPath)
  }

  const reparentNode = async (node: TreeNode, parentId: string | null) => {
    if (!data || !vaultPath) return
    const tree = { ...data.tree, nodes: data.tree.nodes.map((n) => (n.id === node.id ? { ...n, parent: parentId } : n)) }
    await saveTree(storage, vaultPath, tree, deviceId)
    await reload(vaultPath)
    notify('已移动分区')
  }

  const deleteNode = async (node: TreeNode) => {
    if (!data || !vaultPath) return
    const ids = new Set(descendantsOf(data.tree, node.id))
    const tree = { ...data.tree, nodes: data.tree.nodes.filter((n) => !ids.has(n.id)) }
    await saveTree(storage, vaultPath, tree, deviceId)
    for (const c of data.cards) {
      if (c.partition && ids.has(c.partition)) {
        await saveCard(storage, vaultPath, { ...c, partition: null }, deviceId)
      }
    }
    if (selectedNode && ids.has(selectedNode)) setSelectedNode(null)
    await reload(vaultPath)
    notify('分区已删除，卡片已移到未分区')
  }

  const uploadImage = async (file: File): Promise<string> => {
    if (!vaultPath) throw new Error('未选择知识库')
    const path = `assets/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.webp`
    const { base64 } = await compressImage(file, 720, 0.8)
    await storage.writeBinary(join(vaultPath, path), base64)
    setAssetUrls((prev) => ({ ...prev, [path]: `data:image/webp;base64,${base64}` }))
    return path
  }

  const startReview = () => {
    const pool = visibleCards.filter((c) => isDue(c, todayStr()))
    setReviewQueue(shuffle(pool))
    setReviewKey((k) => k + 1)
    setDetailCard(null)
    setView('review')
  }

  const rateCard = async (card: Card, rating: Rating) => {
    if (!vaultPath) return
    const { card: next, log } = applyRating(card, rating)
    await saveCard(storage, vaultPath, next, deviceId)
    await appendReview(storage, vaultPath, deviceId, log)
    await reload(vaultPath)
  }

  if (loading) return <div className="loading">正在加载知识库…</div>

  if (!vaultPath || !data) {
    return (
      <div className="welcome">
        <h1>HomeCards 家庭卡片库</h1>
        <p>本地优先的闪卡笔记软件。一个普通文件夹就是你的知识库，<br />可直接用 Syncthing 多端同步、用 Git 版本管理。</p>
        <div className="welcome-actions">
          <button className="btn primary" onClick={chooseVault}>选择文件夹作为知识库</button>
          <button className="btn" onClick={() => setVault('D:\\homeCard\\vault')}>使用默认 D:\homeCard\vault</button>
        </div>
        <p className="hint" style={{ marginTop: 24 }}>
          {storage.kind === 'browser' ? '当前为浏览器预览模式（数据存在本地浏览器）' : '数据只存在你选择的文件夹中，不会上传'}
        </p>
      </div>
    )
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="logo">HomeCards <small>家庭卡片库</small></span>
        <span className="vault-path" title={vaultPath}>📁 {vaultPath}</span>
        <button className="btn sm ghost" title="在资源管理器中打开" onClick={() => storage.openFolder(vaultPath)}>打开</button>
        <button className="btn sm ghost" onClick={chooseVault}>切换知识库</button>
        <div className="spacer" />
        <button className="btn" onClick={() => setFilterOpen(true)}>⚙ 自定义范围</button>
        <button className="btn primary" onClick={() => {
          setEditingCard(makeCard(data.noteTypes.types[0]?.id ?? 'standard', selectedNode, deviceId))
          setDetailCard(null)
          setView('editor')
        }}>＋ 新增卡片</button>
        <button className="btn primary" onClick={startReview}>▶ 开始回顾</button>
      </header>

      <div className="main">
        <DeckTree
          tree={data.tree}
          cards={data.cards}
          selectedId={selectedNode}
          onSelect={selectNode}
          onAddChild={addChild}
          onRename={renameNode}
          onReparent={reparentNode}
          onDelete={deleteNode}
        />

        <main className="content">
          {view === 'browse' && (
            <CardList
              cards={visibleCards}
              allCards={data.cards}
              tree={data.tree}
              assetUrls={assetUrls}
              title={title}
              scopeLabel={scopeLabel}
              onClearScope={() => { setFilterScope(null); setFilterCardIds(null) }}
              onOpen={setDetailCard}
              onToggleFavorite={toggleFavorite}
              onEdit={(c) => { setEditingCard(c); setDetailCard(null); setView('editor') }}
              onDelete={async (c) => { await deleteCard(storage, vaultPath, c.id); await reload(vaultPath) }}
              onBatchFavorite={batchFavorite}
              onBatchDelete={batchDelete}
            />
          )}
          {view === 'editor' && editingCard && (
            <CardEditor
              card={editingCard}
              tree={data.tree}
              noteTypes={data.noteTypes}
              assetUrls={assetUrls}
              onSave={saveCardNow}
              onCancel={() => { setEditingCard(null); setView('browse') }}
              onUploadImage={uploadImage}
            />
          )}
          {view === 'review' && (
            <ReviewView
              key={reviewKey}
              queue={reviewQueue}
              assetUrls={assetUrls}
              onRate={rateCard}
              onExit={() => { setView('browse'); setDetailCard(null) }}
              onEdit={(c) => { setEditingCard(c); setView('editor') }}
            />
          )}
        </main>
      </div>

      {filterOpen && (
        <FilterDialog
          tree={data.tree}
          cards={data.cards}
          initialScope={filterScope}
          initialCardIds={filterCardIds}
          onApply={applyFilter}
          onClose={() => setFilterOpen(false)}
        />
      )}
      {detailCard && (
        <CardDetail
          card={detailCard}
          noteType={data.noteTypes.types.find((t) => t.id === detailCard.type)}
          assetUrls={assetUrls}
          onToggleFavorite={toggleFavorite}
          onEdit={(c) => { setEditingCard(c); setDetailCard(null); setView('editor') }}
          onClose={() => setDetailCard(null)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
