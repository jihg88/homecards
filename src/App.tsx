import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Card, Rating, ReviewLog, Settings, TreeNode } from './core/model'
import { makeCard, todayStr, uid } from './core/model'
import { buildRegularQueue, cardsInBranch, cardsInScope, descendantsOf } from './core/filter'
import { applyRating } from './core/scheduling'
import { getStorage, join } from './storage/VaultStorage'
import {
  appendReview, deleteCard, loadAssetUrls, loadVault, loadReviewLogs,
  saveCard, saveSettings, saveTree, type VaultData,
} from './storage/vault'
import { compressImage } from './storage/image'
import DeckTree from './ui/DeckTree'
import CardList from './ui/CardList'
import CardEditor from './ui/CardEditor'
import CardDetail from './ui/CardDetail'
import ReviewView from './ui/ReviewView'
import QuickReviewView from './ui/QuickReviewView'
import FilterDialog, { type FilterResult } from './ui/FilterDialog'
import SettingsPanel from './ui/SettingsPanel'
import MobileCapture from './ui/MobileCapture'
import { useDialog } from './ui/Dialogs'
import UserDialog from './ui/UserDialog'
import type { UserInfo } from './storage/users'
import {
  addUser, currentUser, listUsers, removeUser, renameUser, switchUser,
} from './storage/users'

type View = 'browse' | 'editor' | 'review' | 'quick' | 'mobile'

export default function App() {
  const dialog = useDialog()
  const [storage] = useState(() => getStorage())
  const [vaultPath, setVaultPathState] = useState<string | null>(null)
  const [data, setData] = useState<VaultData | null>(null)
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})
  const [logs, setLogs] = useState<ReviewLog[]>([])
  const [view, setView] = useState<View>('browse')
  const [selectedNode, setSelectedNode] = useState<string | null>(null)
  const [filterScope, setFilterScope] = useState<string[] | null>(null)
  const [filterCardIds, setFilterCardIds] = useState<string[] | null>(null)
  const [filterTags, setFilterTags] = useState<string[] | null>(null)
  const [filterFavoriteOnly, setFilterFavoriteOnly] = useState(false)
  const [filterReviewOnly, setFilterReviewOnly] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [editingCard, setEditingCard] = useState<Card | null>(null)
  const [detailCard, setDetailCard] = useState<Card | null>(null)
  const [reviewQueue, setReviewQueue] = useState<Card[]>([])
  const [quickCards, setQuickCards] = useState<Card[]>([])
  const [reviewKey, setReviewKey] = useState(0)
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(true)
  const [userId, setUserId] = useState('u-default')
  const [users, setUsers] = useState<UserInfo[]>([])
  const [userOpen, setUserOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const viewStack = useRef<View[]>([])

  const navigate = useCallback((next: View) => {
    setView((cur) => {
      if (cur === next) return cur
      viewStack.current.push(cur)
      return next
    })
    setSidebarOpen(false)
  }, [])

  const goBack = useCallback(() => {
    const prev = viewStack.current.pop() ?? 'browse'
    setView(prev)
    setDetailCard(null)
    setSidebarOpen(false)
  }, [])

  const goHome = useCallback(() => {
    viewStack.current = []
    setView('browse')
    setDetailCard(null)
    setSidebarOpen(false)
  }, [])

  // 打开弹窗时收起侧栏，避免手机上层级遮挡
  useEffect(() => {
    if (filterOpen || userOpen || settingsOpen || detailCard) setSidebarOpen(false)
  }, [filterOpen, userOpen, settingsOpen, detailCard])

  // 应用自定义字体大小
  useEffect(() => {
    const size = data?.settings.uiFontSize ?? 0
    document.documentElement.style.fontSize = size > 0 ? `${size}px` : ''
  }, [data?.settings.uiFontSize])

  // 拦截手机系统返回键：有视图栈就返回上一页，否则留在主页（避免误退出）
  useEffect(() => {
    const onPop = () => {
      // 无论栈是否为空都补一条历史，系统返回键只回退应用内页面，不退出 APP
      history.pushState(null, '', location.href)
      if (viewStack.current.length > 0) goBack()
    }
    history.pushState(null, '', location.href)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [goBack])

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

  const reload = useCallback(async (root: string, uidToUse = userId) => {
    const d = await loadVault(storage, root, uidToUse)
    const [urls, reviewLogs] = await Promise.all([
      loadAssetUrls(storage, root, d.cards),
      loadReviewLogs(storage, root, uidToUse),
    ])
    setData(d)
    setAssetUrls(urls)
    setLogs(reviewLogs)
    setUsers(await listUsers(storage, root))
  }, [storage, userId])

  useEffect(() => {
    ;(async () => {
      try {
        let p = await storage.getVaultPath()
        if (!p) p = await storage.selectVault()
        if (p) {
          const uidNow = await currentUser(storage, p)
          setUserId(uidNow)
          setVaultPathState(p)
          await reload(p, uidNow)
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
    goHome()
    setDetailCard(null)
    await reload(p)
    notify('知识库已切换')
  }

  const chooseVault = async () => {
    const p = await storage.selectVault()
    if (p) await setVault(p)
  }

  const doSwitchUser = async (id: string) => {
    if (!vaultPath) return
    await switchUser(storage, vaultPath, id)
    setUserId(id)
    goHome()
    setDetailCard(null)
    setEditingCard(null)
    await reload(vaultPath, id)
    setUserOpen(false)
    notify('已切换用户，学习进度与收藏按新用户加载')
  }

  const doAddUser = async (name: string) => {
    if (!vaultPath || !data) return
    const u = await addUser(storage, vaultPath, name, data.cards)
    setUsers(await listUsers(storage, vaultPath))
    notify(`已创建用户「${u.name}」`)
  }

  const doRenameUser = async (id: string, name: string) => {
    if (!vaultPath) return
    await renameUser(storage, vaultPath, id, name)
    setUsers(await listUsers(storage, vaultPath))
  }

  const doRemoveUser = async (id: string) => {
    if (!vaultPath) return
    try {
      await removeUser(storage, vaultPath, id)
      const next = await currentUser(storage, vaultPath)
      setUserId(next)
      await reload(vaultPath, next)
      notify('用户已删除，个人状态保留在 users/_trash')
    } catch (e) {
      notify(`删除失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 高级筛选最高优先；否则按左侧选中的分区（含子孙）过滤。收藏/背诵规则作为叠加过滤
  const applyFlags = (list: Card[]) => list
    .filter((c) => !filterFavoriteOnly || c.favorite)
    .filter((c) => !filterReviewOnly || c.inReview)

  const visibleCards = useMemo(() => {
    if (!data) return []
    let list: Card[]
    if (filterScope || filterCardIds || filterTags || filterFavoriteOnly || filterReviewOnly) {
      list = cardsInScope(data.cards, data.tree, filterScope)
      if (filterCardIds) list = list.filter((c) => filterCardIds!.includes(c.id))
      if (filterTags) list = list.filter((c) => filterTags.some((t) => (c.tags ?? []).includes(t)))
    } else {
      list = cardsInBranch(data.cards, data.tree, selectedNode)
    }
    return applyFlags(list)
  }, [data, filterScope, filterCardIds, filterTags, filterFavoriteOnly, filterReviewOnly, selectedNode])

  const hasActiveFilter = Boolean(filterScope || filterCardIds || filterTags || filterFavoriteOnly || filterReviewOnly)

  const doSelectNode = (id: string | null) => {
    setSelectedNode(id)
    setFilterScope(null)
    setFilterCardIds(null)
    setFilterTags(null)
    setFilterFavoriteOnly(false)
    setFilterReviewOnly(false)
    goHome()
    setSidebarOpen(false)
  }

  const scopeLabel = filterCardIds
    ? `手动勾选 ${filterCardIds.length} 张`
    : filterTags
      ? `标签：${filterTags.join('、')}`
      : filterScope
        ? filterScope.map((id) => data?.tree.nodes.find((n) => n.id === id)?.name ?? id).join('、')
        : filterFavoriteOnly || filterReviewOnly
          ? [filterFavoriteOnly ? '⭐ 收藏' : '', filterReviewOnly ? '📚 背诵' : ''].filter(Boolean).join(' + ')
          : null

  const title = selectedNode
    ? data?.tree.nodes.find((n) => n.id === selectedNode)?.name ?? '分区'
    : scopeLabel ? '筛选结果' : '全部卡片'

  // 有高级筛选时，单击分区不切换，避免误触丢失筛选结果
  const selectNode = (id: string | null) => {
    if (hasActiveFilter) {
      notify('当前有高级筛选，双击分区或点「跳转」可切换并清除筛选')
      return
    }
    doSelectNode(id)
  }

  const forceSelectNode = async (id: string | null) => {
    if (hasActiveFilter && data?.settings.confirmClearFilter) {
      const ok = await dialog.confirm('切换到该分区会放弃当前高级筛选范围，确定继续？', '放弃当前筛选')
      if (!ok) return
    }
    doSelectNode(id)
  }

  const applyFilter = (result: FilterResult) => {
    setFilterScope(result.scope)
    setFilterCardIds(result.cardIds)
    setFilterTags(result.tags)
    setFilterFavoriteOnly(result.favoriteOnly)
    setFilterReviewOnly(result.reviewOnly)
    setSelectedNode(null)
    setFilterOpen(false)
    goHome()
  }

  const startQuickReview = (result: FilterResult) => {
    if (!data) return
    let list = cardsInScope(data.cards, data.tree, result.scope)
    if (result.cardIds) list = list.filter((c) => result.cardIds!.includes(c.id))
    if (result.tags) list = list.filter((c) => result.tags!.some((t) => (c.tags ?? []).includes(t)))
    if (result.favoriteOnly) list = list.filter((c) => c.favorite)
    if (result.reviewOnly) list = list.filter((c) => c.inReview)
    if (list.length === 0) {
      notify('所选范围没有卡片')
      return
    }
    setQuickCards(list)
    setFilterOpen(false)
    setDetailCard(null)
    navigate('quick')
  }

  /** 涂鸦遮罩：编辑器里是 dataUrl，落盘成独立资源文件并换成相对路径 */
  const persistDoodleMasks = async (card: Card): Promise<Card> => {
    if (!vaultPath || !card.doodleMasks || Object.keys(card.doodleMasks).length === 0) return card
    const masks: Record<string, string> = {}
    for (const [imgPath, mask] of Object.entries(card.doodleMasks)) {
      if (mask.startsWith('data:')) {
        const path = `assets/doodle-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.webp`
        await storage.writeBinary(join(vaultPath, path), mask.split(',')[1] || '')
        setAssetUrls((prev) => ({ ...prev, [path]: mask }))
        masks[imgPath] = path
      } else {
        masks[imgPath] = mask
      }
    }
    return { ...card, doodleMasks: masks }
  }

  const persistCard = async (card: Card): Promise<Card> => {
    if (!vaultPath || !data) return card
    const nextCard = await persistDoodleMasks(card)
    const follow = data.settings.favoriteSyncsReview && nextCard.favorite && !nextCard.inReview
    const saved = follow ? { ...nextCard, inReview: true } : nextCard
    await saveCard(storage, vaultPath, saved, deviceId, userId)
    await reload(vaultPath)
    return saved
  }

  const saveCardNow = async (card: Card) => {
    await persistCard(card)
    setEditingCard(null)
    setDetailCard(null)
    goHome()
    notify('卡片已保存')
  }

  const saveCardAndContinue = async (card: Card) => {
    await persistCard(card)
    const pName = card.partition ? data?.tree.nodes.find((n) => n.id === card.partition)?.name ?? '该分区' : '未分区'
    const count = card.partition
      ? cardsInBranch(data?.cards ?? [], data?.tree ?? { version: 1, nodes: [] }, card.partition).length + 1
      : (data?.cards.length ?? 0) + 1
    notify(`已保存 · ${pName}现有 ${count} 张，可继续制卡`)
  }

  const toggleFavorite = async (card: Card) => {
    if (!vaultPath || !data) return
    const favorite = !card.favorite
    const next: Card = {
      ...card,
      favorite,
      inReview: data.settings.favoriteSyncsReview && favorite ? true : card.inReview,
    }
    await saveCard(storage, vaultPath, next, deviceId, userId)
    setDetailCard((prev) => (prev?.id === card.id ? next : prev))
    await reload(vaultPath)
  }

  const toggleReview = async (card: Card) => {
    if (!vaultPath) return
    const next = { ...card, inReview: !card.inReview }
    await saveCard(storage, vaultPath, next, deviceId, userId)
    setDetailCard((prev) => (prev?.id === card.id ? next : prev))
    await reload(vaultPath)
  }

  const batchFavorite = async (cards: Card[], favorite: boolean) => {
    if (!vaultPath || !data) return
    for (const c of cards) {
      const next = favorite && data.settings.favoriteSyncsReview ? { ...c, favorite, inReview: true } : { ...c, favorite }
      await saveCard(storage, vaultPath, next, deviceId, userId)
    }
    await reload(vaultPath)
    notify(`已批量${favorite ? '收藏' : '取消收藏'} ${cards.length} 张`)
  }

  const batchReview = async (cards: Card[], inReview: boolean) => {
    if (!vaultPath) return
    for (const c of cards) await saveCard(storage, vaultPath, { ...c, inReview }, deviceId, userId)
    await reload(vaultPath)
    notify(`已批量${inReview ? '加入' : '移出'}背诵 ${cards.length} 张`)
  }

  const batchTag = async (cards: Card[], tag: string, add: boolean) => {
    if (!vaultPath || !tag.trim()) return
    for (const c of cards) {
      const tags = new Set(c.tags ?? [])
      if (add) tags.add(tag.trim())
      else tags.delete(tag.trim())
      await saveCard(storage, vaultPath, { ...c, tags: [...tags] }, deviceId, userId)
    }
    await reload(vaultPath)
    notify(`已批量${add ? '添加' : '移除'}标签「${tag.trim()}」到 ${cards.length} 张`)
  }

  const batchDelete = async (cards: Card[]) => {
    if (!vaultPath) return
    for (const c of cards) await deleteCard(storage, vaultPath, c.id, userId)
    await reload(vaultPath)
    notify(`已删除 ${cards.length} 张`)
  }

  const addChild = async (parentId: string | null) => {
    if (!data || !vaultPath) return
    const name = await dialog.prompt('新分区名称')
    if (!name?.trim()) return
    const node: TreeNode = {
      id: uid('n'), parent: parentId, name: name.trim(),
      order: data.tree.nodes.filter((n) => (n.parent ?? null) === parentId).length,
    }
    await saveTree(storage, vaultPath, { ...data.tree, nodes: [...data.tree.nodes, node] }, deviceId)
    await reload(vaultPath)
    notify('分区已创建')
  }

  const renameNode = async (node: TreeNode, name: string) => {
    if (!data || !vaultPath) return
    await saveTree(storage, vaultPath, {
      ...data.tree, nodes: data.tree.nodes.map((n) => (n.id === node.id ? { ...n, name } : n)),
    }, deviceId)
    await reload(vaultPath)
  }

  const reparentNode = async (node: TreeNode, parentId: string | null) => {
    if (!data || !vaultPath) return
    await saveTree(storage, vaultPath, {
      ...data.tree, nodes: data.tree.nodes.map((n) => (n.id === node.id ? { ...n, parent: parentId } : n)),
    }, deviceId)
    await reload(vaultPath)
    notify('已移动分区')
  }

  const deleteNode = async (node: TreeNode) => {
    if (!data || !vaultPath) return
    const ids = new Set(descendantsOf(data.tree, node.id))
    const tree = { ...data.tree, nodes: data.tree.nodes.filter((n) => !ids.has(n.id)) }
    await saveTree(storage, vaultPath, tree, deviceId)
    for (const c of data.cards) {
      if (c.partition && ids.has(c.partition)) await saveCard(storage, vaultPath, { ...c, partition: null }, deviceId, userId)
    }
    if (selectedNode && ids.has(selectedNode)) setSelectedNode(null)
    await reload(vaultPath)
    notify('分区已删除，卡片已移到未分区')
  }

  const uploadImage = async (file: File): Promise<string> => {
    if (!vaultPath) throw new Error('未选择知识库')
    const path = `assets/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.webp`
    const maxEdge = data?.settings.imageMaxEdge ?? 720
    const { base64 } = maxEdge > 0
      ? await compressImage(file, maxEdge, 0.8)
      : await compressImage(file, Number.MAX_SAFE_INTEGER, 0.92)
    await storage.writeBinary(join(vaultPath, path), base64)
    setAssetUrls((prev) => ({ ...prev, [path]: `data:image/webp;base64,${base64}` }))
    return path
  }

  const saveMobileCard = async (draft: {
    type: string
    frontHtml: string; backHtml: string; partition: string | null
    favorite: boolean; inReview: boolean
    images: { dataUrl: string; side: 'front' | 'back' }[]
  }) => {
    if (!vaultPath || !data) return 0
    let frontHtml = draft.frontHtml
    let backHtml = draft.backHtml
    const imagePaths: string[] = []
    for (let i = 0; i < draft.images.length; i++) {
      const path = `assets/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}.webp`
      await storage.writeBinary(join(vaultPath, path), draft.images[i].dataUrl.split(',')[1] || '')
      setAssetUrls((prev) => ({ ...prev, [path]: draft.images[i].dataUrl }))
      imagePaths.push(path)
      frontHtml = frontHtml.replace(`__IMG${i}__`, path)
      backHtml = backHtml.replace(`__IMG${i}__`, path)
    }
    const card: Card = {
      ...makeCard(draft.type ?? 'standard', draft.partition, deviceId),
      front: frontHtml, back: backHtml, remark: '', images: imagePaths,
      favorite: draft.favorite, inReview: draft.inReview,
    }
    await saveCard(storage, vaultPath, card, deviceId, userId)
    await reload(vaultPath)
    const count = card.partition
      ? cardsInBranch(data.cards, data.tree, card.partition).length + 1
      : data.cards.length + 1
    const pName = card.partition ? data.tree.nodes.find((n) => n.id === card.partition)?.name ?? '该分区' : '未分区'
    notify(`已保存 · ${pName}现有 ${count} 张，可继续录题`)
    return count
  }

  const switchMobileToEditor = async (draft: {
    type: string; frontHtml: string; backHtml: string; partition: string | null
    images: { dataUrl: string; side: 'front' | 'back' }[]
  }) => {
    if (!vaultPath) return
    let frontHtml = draft.frontHtml
    let backHtml = draft.backHtml
    const imagePaths: string[] = []
    for (let i = 0; i < draft.images.length; i++) {
      const path = `assets/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}.webp`
      await storage.writeBinary(join(vaultPath, path), draft.images[i].dataUrl.split(',')[1] || '')
      setAssetUrls((prev) => ({ ...prev, [path]: draft.images[i].dataUrl }))
      imagePaths.push(path)
      frontHtml = frontHtml.replace(`__IMG${i}__`, path)
      backHtml = backHtml.replace(`__IMG${i}__`, path)
    }
    setEditingCard({
      ...makeCard(draft.type ?? 'standard', draft.partition, deviceId),
      front: frontHtml, back: backHtml, images: imagePaths,
    })
    navigate('editor')
  }

  const startReview = () => {
    if (!data) return
    const pool = buildRegularQueue(visibleCards, todayStr(), data.settings.dailyNewLimit)
    setReviewQueue(pool)
    setReviewKey((k) => k + 1)
    setDetailCard(null)
    navigate('review')
  }

  const rateCard = async (card: Card, rating: Rating) => {
    if (!vaultPath) return
    const { card: next, log } = applyRating(card, rating)
    await saveCard(storage, vaultPath, next, deviceId, userId)
    await appendReview(storage, vaultPath, deviceId, log, userId)
    await reload(vaultPath)
  }

  const saveSettingsNow = async (s: Settings) => {
    if (!vaultPath) return
    await saveSettings(storage, vaultPath, s)
    await reload(vaultPath)
    notify('设置已保存')
  }

  if (loading) return <div className="loading">正在加载知识库…</div>

  if (!vaultPath || !data) {
    return (
      <div className="welcome">
        <h1>HomeCards 家庭卡片库</h1>
        <p>本地优先的闪卡笔记软件。一个普通文件夹就是你的知识库，<br />可直接用 Syncthing 多端同步、用 Git 版本管理。</p>
        <div className="welcome-actions">
          {storage.kind === 'browser' ? (
            <button className="btn primary" onClick={() => setVault('browser-vault')}>进入浏览器预览</button>
          ) : (
            <>
              <button className="btn primary" onClick={chooseVault}>选择文件夹作为知识库</button>
              <button className="btn" onClick={() => setVault('D:\\homeCard\\vault')}>使用默认 D:\homeCard\vault</button>
            </>
          )}
        </div>
        <p className="hint" style={{ marginTop: 24 }}>
          {storage.kind === 'browser'
            ? '当前为浏览器预览模式：数据只存在本浏览器的 localStorage 中，「打开/切换知识库」是桌面版功能，预览里不可用。正式录题请用桌面版或 APK。'
            : '数据只存在你选择的文件夹中，不会上传'}
        </p>
      </div>
    )
  }

  return (
    <div className={`app ${view === 'review' || view === 'quick' ? 'focus-mode' : ''}`}>
      <header className="topbar">
        {viewStack.current.length > 0 && (
          <button className="btn back-btn" title="返回上一页" onClick={goBack}>← 返回</button>
        )}
        <button className="btn menu-btn" title="展开/收起知识分区" onClick={() => setSidebarOpen((v) => !v)}>☰</button>
        <span className="logo">HomeCards <small>家庭卡片库</small></span>
        {storage.kind === 'browser' ? (
          <span className="vault-path preview-badge" title="浏览器预览模式：数据存在本浏览器的 localStorage 中，不会写入任何文件夹。正式使用请装桌面版或 APK。">
            🧪 浏览器预览（数据存在本浏览器）
          </span>
        ) : (
          <>
            <span className="vault-path" title={vaultPath}>📁 {vaultPath}</span>
            <button className="btn sm ghost" title="在资源管理器中打开" onClick={() => storage.openFolder(vaultPath)}>打开</button>
            <button className="btn sm ghost" onClick={chooseVault}>切换知识库</button>
          </>
        )}
        <div className="spacer" />
        <button className="btn sm" onClick={() => setUserOpen(true)}>
          👤 {users.find((u) => u.id === userId)?.name ?? '用户'}
        </button>
        <button className="btn sm" onClick={() => setSettingsOpen(true)}>⚙ 设置/统计</button>
        <button className="btn sm" onClick={() => setFilterOpen(true)}>🎯 高级筛选</button>
        <button className="btn primary" onClick={() => navigate('mobile')}>＋ 制卡</button>
        <button className="btn primary" onClick={startReview}>▶ 常规复习</button>
      </header>

      <div className="main">
        {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <DeckTree
          tree={data.tree}
          cards={data.cards}
          selectedId={selectedNode}
          filterActive={hasActiveFilter}
          mobileOpen={sidebarOpen}
          onSelect={selectNode}
          onForceSelect={forceSelectNode}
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
              onClearScope={() => { setFilterScope(null); setFilterCardIds(null); setFilterTags(null); setFilterFavoriteOnly(false); setFilterReviewOnly(false) }}
              onOpen={setDetailCard}
              onToggleFavorite={toggleFavorite}
              onToggleReview={toggleReview}
              onEdit={(c) => { setEditingCard(c); setDetailCard(null); navigate('editor') }}
              onDelete={async (c) => {
                try {
                  await deleteCard(storage, vaultPath, c.id, userId)
                  await reload(vaultPath)
                  notify('卡片已删除')
                } catch (e) {
                  notify(`删除失败：${e instanceof Error ? e.message : String(e)}`)
                }
              }}
              onBatchFavorite={batchFavorite}
              onBatchReview={batchReview}
              onBatchTag={batchTag}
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
              onSaveAndContinue={saveCardAndContinue}
              onCancel={() => { setEditingCard(null); goBack() }}
              onUploadImage={uploadImage}
              onAddChild={addChild}
            />
          )}
          {view === 'review' && (
            <ReviewView
              key={reviewKey}
              queue={reviewQueue}
              assetUrls={assetUrls}
              onRate={rateCard}
              onExit={goBack}
              onEdit={(c) => { setEditingCard(c); navigate('editor') }}
            />
          )}
          {view === 'quick' && (
            <QuickReviewView cards={quickCards} assetUrls={assetUrls} onExit={goBack} />
          )}
          {view === 'mobile' && (
            <MobileCapture
              tree={data.tree}
              noteTypes={data.noteTypes}
              lastPartition={localStorage.getItem('hc:lastPartition')}
              onSave={saveMobileCard}
              onAddChild={addChild}
              onSwitchEditor={switchMobileToEditor}
              onCancel={goBack}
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
          initialTags={filterTags}
          initialFavoriteOnly={filterFavoriteOnly}
          initialReviewOnly={filterReviewOnly}
          onApply={applyFilter}
          onQuickReview={startQuickReview}
          onClose={() => setFilterOpen(false)}
        />
      )}
      {userOpen && (
        <UserDialog
          users={users}
          currentId={userId}
          onSwitch={doSwitchUser}
          onAdd={doAddUser}
          onRename={doRenameUser}
          onDelete={doRemoveUser}
          onClose={() => setUserOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          settings={data.settings}
          logs={logs}
          cards={data.cards}
          onSaveSettings={saveSettingsNow}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {detailCard && (
        <CardDetail
          card={detailCard}
          noteType={data.noteTypes.types.find((t) => t.id === detailCard.type)}
          assetUrls={assetUrls}
          logs={logs}
          onToggleFavorite={toggleFavorite}
          onToggleReview={toggleReview}
          onEdit={(c) => { setEditingCard(c); setDetailCard(null); navigate('editor') }}
          onClose={() => setDetailCard(null)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
