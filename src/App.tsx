import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AISetting, Card, DeckOption, FunSetting, QuickMode, Rating, ReviewLog, Sched, Settings, TreeNode } from './core/model'
import { DEFAULT_AI, DEFAULT_ANKI_SETTING, addDays, defaultSched, makeCard, todayStr, uid } from './core/model'
import { cardsInBranch, cardsInScope, descendantsOf, partitionRankMap } from './core/filter'
import { dailyStats, localDateOf, streakInfo } from './core/progress'
import { buildQueue } from './core/studyQueue'
import { applyRating } from './core/scheduling'
import { getStorage, join } from './storage/VaultStorage'
import { IS_ANDROID } from './storage/androidBridge'
import {
  appendReview, deleteCard, loadAssetUrls, loadVault, loadReviewLogs,
  saveCard, saveSettings, saveTree, assetPathsOf, clearAssetCache, type VaultData,
} from './storage/vault'
import { compressImage } from './storage/image'
import DeckTree from './ui/DeckTree'
import CardList, { type SortMode } from './ui/CardList'
import CardEditor from './ui/CardEditor'
import CardDetail from './ui/CardDetail'
import ReviewView from './ui/ReviewView'
import QuickReviewView, { loadQuickSession, clearQuickSession } from './ui/QuickReviewView'
import FilterDialog, { type FilterResult } from './ui/FilterDialog'
import SettingsPanel from './ui/SettingsPanel'
import MobileCapture from './ui/MobileCapture'
import { useDialog } from './ui/Dialogs'
import UserDialog from './ui/UserDialog'
import MemoryView from './ui/MemoryView'
import SyncPanel from './ui/SyncPanel'
import { loadSyncConfig, saveSyncConfig, triggerSync, probeService, resolveLocalConfig } from './storage/sync'
import { usePullToSync } from './ui/usePullToSync'
import { APP_VERSION } from './core/version'
import type { UserInfo } from './storage/users'
import { readUserStatesAsOf } from './storage/users'
import { schedAtDayStart, dropTodayReviewLogs, startOfToday } from './storage/today'
import type { DeckDefaults, DeckStateFile } from './storage/decks'
import {
  loadDeckState, loadDeckDefaults, setCardOverride, setDeckPreset, clearDeckPreset, setDeckPaused,
  toggleSubscribe, resolveReviewIds, computeSubStates, effectiveOption, isDeckPaused, savePreset,
  makeSharedDefault, setSharedDefault, setDeckLimits, setTodayLimits, bumpDaily, shareRoot,
  clearDailyCounts, clearCardOverrides,
} from './storage/decks'
import { defaultDeviceLabel, loadDevices, registerDevice, renameDevice, type DeviceInfo } from './storage/devices'
import { useHotkeys } from './ui/useHotkeys'
import DeckOptionsPanel from './ui/DeckOptionsPanel'
import WordImportPanel, { type WordRow, type ImportItem } from './ui/WordImportPanel'
import PackDialog from './ui/PackDialog'
import ProgressPanel from './ui/ProgressPanel'
import AICardsPanel from './ui/AICardsPanel'
import AnkiImportDialog from './ui/AnkiImportDialog'
import ClipPracticeView from './ui/ClipPracticeView'
import { appendClipProgress, dropClipProgressOfCard, loadClipProgress } from './storage/clips'
import type { ClipProgress } from './core/clips'
import { splitClips } from './core/clips'
import Tutorial, { tourSteps } from './ui/Tutorial'
import { checkUpdate, installUpdate, type UpdateStatus } from './storage/updates'
import type { CardDraft } from './core/ai'
import { fetchAudioBase64, lookupWord } from './storage/dictionary'
import {
  addUser, currentUser, listUsers, removeUser, renameUser, switchUser, bulkResetUserSched,
} from './storage/users'

type View = 'browse' | 'editor' | 'review' | 'quick' | 'mobile' | 'memory' | 'ai' | 'clips'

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
  const [cardSort, setCardSort] = useState<SortMode>(() => {
    const v = localStorage.getItem('hc:cardSort') as SortMode | null
    return v && ['manual', 'nameAll', 'createdAll', 'nameLevel', 'createdLevel'].includes(v) ? v : 'manual'
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [editingCard, setEditingCard] = useState<Card | null>(null)
  const [detailCard, setDetailCard] = useState<Card | null>(null)
  const [reviewQueue, setReviewQueue] = useState<Card[]>([])
  const [quickCards, setQuickCards] = useState<Card[]>([])
  const [quickMode, setQuickMode] = useState<QuickMode>('flashcard')
  /** 快测干扰项候选：优先本次分区的单词卡，不足时全库补齐 */
  const [quizPool, setQuizPool] = useState<Card[]>([])
  const [quickRestore, setQuickRestore] = useState(false)
  /** 片段练习的每句进度（users/<uid>/clips/），与卡片 sched 完全隔离 */
  const [clipProgress, setClipProgress] = useState<ClipProgress>({})
  const [reviewKey, setReviewKey] = useState(0)
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(true)
  const [permDenied, setPermDenied] = useState(false)
  const [waitingSync, setWaitingSync] = useState(false)
  const [userId, setUserId] = useState('u-default')
  const [users, setUsers] = useState<UserInfo[]>([])
  const [userOpen, setUserOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [deckState, setDeckState] = useState<DeckStateFile>({
    version: 2, subscribed: [], unsubscribed: [], presets: {}, deckPreset: {},
    deckLimits: {}, todayLimits: {}, pausedDecks: [], cardOverrides: {},
    daily: { date: todayStr(), counts: {} },
  })
  /** 知识库级分区默认方案（deck-presets.json），跟 tree.json 一起同步 */
  const [deckDefaults, setDeckDefaults] = useState<DeckDefaults>({ version: 1, presets: {}, defaults: {} })
  const [syncOpen, setSyncOpen] = useState(false)
  const [optionsNode, setOptionsNode] = useState<TreeNode | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [packOpen, setPackOpen] = useState(false)
  /* 分步教程（0.6.2）：首装自动进入；升级只问一次；设置里随时重看 */
  const [tourOpen, setTourOpen] = useState(false)
  const tourChecked = useRef(false)
  const [ankiOpen, setAnkiOpen] = useState(false)
  const [progressOpen, setProgressOpen] = useState(false)
  const [studyNode, setStudyNode] = useState<string | null>(null)
  const viewStack = useRef<View[]>([])
  const [contentEl, setContentEl] = useState<HTMLElement | null>(null)
  const [pulling, setPulling] = useState(false)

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
    if (filterOpen || userOpen || settingsOpen || detailCard || syncOpen || packOpen || ankiOpen) setSidebarOpen(false)
  }, [filterOpen, userOpen, settingsOpen, detailCard, syncOpen, packOpen, ankiOpen])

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

  /**
   * 设备 id：稳定不变（复习日志、个人流水、今日计数都按它分文件）。
   * 0.5.4 起前缀区分平台（PH-/PC-/WB-），之前的老库沿用已存的 id，不迁移文件名。
   */
  const deviceId = useMemo(() => {
    const stored = localStorage.getItem('hc:deviceId')
    if (stored) return stored
    const platform = IS_ANDROID ? 'android' : storage.kind === 'browser' ? 'browser' : 'pc'
    const id = `${platform === 'android' ? 'PH' : platform === 'browser' ? 'WB' : 'PC'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
    localStorage.setItem('hc:deviceId', id)
    return id
  }, [storage.kind])
  const devicePlatform = (IS_ANDROID ? 'android' : storage.kind === 'browser' ? 'browser' : 'pc') as DeviceInfo['platform']
  /** 本机显示名（可改，例如 neo7）：只影响界面上的「最后修改：xxx」，不改任何文件名 */
  const [deviceLabel, setDeviceLabel] = useState(() =>
    localStorage.getItem('hc:deviceLabel') || defaultDeviceLabel(deviceId, devicePlatform))
  const [devices, setDevices] = useState<Record<string, DeviceInfo>>({})

  const notify = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 2600)
  }, [])

  /** 最近一次整库加载的时间/卡片数：回前台时据此决定要不要静默刷新 */
  const lastReloadRef = useRef(Date.now())
  const lastCountRef = useRef(0)

  /** 本机设备名放 ref：改名不应触发 reload 重新执行（那会把整个 App 重新 boot 一遍） */
  const deviceLabelRef = useRef(deviceLabel)
  useEffect(() => { deviceLabelRef.current = deviceLabel }, [deviceLabel])

  const reload = useCallback(async (root: string, uidToUse = userId): Promise<VaultData> => {
    const d = await loadVault(storage, root, uidToUse)    // 不再整库加载资源：7000 张单词卡 / 500 张题图时，全量 base64 一次能把手机内存打满。
    // 现在只按"屏幕上看得到的那几张"按需加载（见 ensureAssets），已加载的保留不重复读。
    const [reviewLogs, ds, shared, devs, clips] = await Promise.all([
      loadReviewLogs(storage, root, uidToUse),
      loadDeckState(storage, root, uidToUse, deviceId),
      loadDeckDefaults(storage, root),
      loadDevices(storage, root),
      loadClipProgress(storage, root, uidToUse),
    ])
    setClipProgress(clips)
    setDevices(devs)
    // 登记本机：名字/平台变了或超过一天没记才真正写盘，避免每次刷新都让 Syncthing 重传
    const seen = devs[deviceId]
    if (!seen || seen.label !== deviceLabelRef.current || seen.platform !== devicePlatform) {
      void registerDevice(storage, root, deviceId, deviceLabelRef.current, devicePlatform)
        .then((info) => setDevices((prev) => ({ ...prev, [info.id]: info })))
        .catch(() => { /* 登记失败不影响使用，详情里退化成显示设备 id */ })
    }
    // 订阅 + 卡片 override 计算 inReview（内存层派生，避免与订阅语义冲突）
    const parts: Record<string, string | null> = {}
    for (const c of d.cards) parts[c.id] = c.partition
    const resolved = resolveReviewIds(parts, ds, d.tree)
    const cards = d.cards.map((c) => ({ ...c, inReview: resolved.has(c.id) }))
    setData({ ...d, cards })
    // 详情页开着时跟着刷新，避免刚同步来的分区归属在弹窗里还是旧值
    setDetailCard((prev) => (prev ? cards.find((c) => c.id === prev.id) ?? prev : prev))
    setDeckState(ds)
    setDeckDefaults(shared)
    setLogs(reviewLogs)
    setUsers(await listUsers(storage, root))
    lastReloadRef.current = Date.now()
    lastCountRef.current = cards.length
    return { ...d, cards }
  }, [storage, userId, deviceId, devicePlatform])

  /**
   * 回到前台时静默刷新（0.5.3）。
   * 背景：Syncthing 把另一台手机的改动同步过来后，App 内存里还是打开时那一版 ——
   * 表现就是"两端都显示已同步，但这边卡片还是未分区/少了一张"。
   * 复习与编辑中不刷新（会打断当前队列）；15 秒内不重复读，避免频繁切窗时反复扫全库。
   */
  const viewRef = useRef<View>(view)
  useEffect(() => { viewRef.current = view }, [view])
  useEffect(() => {
    if (!vaultPath) return
    const onWake = () => {
      if (document.visibilityState !== 'visible') return
      const v = viewRef.current
      if (v === 'review' || v === 'quick' || v === 'editor' || v === 'mobile') return
      if (Date.now() - lastReloadRef.current < 15000) return
      const before = lastCountRef.current
      void reload(vaultPath)
        .then((d) => { if (d.cards.length !== before) notify(`已载入最新数据 · ${d.cards.length} 张卡`) })
        .catch(() => { /* 读取出错就保持当前界面，交给用户手动刷新 */ })
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [vaultPath, reload, notify])

  // 资源按需加载：卡片列表/复习页只会把"当前画得出来"的卡交给 ensureAssets
  const assetUrlsRef = useRef<Record<string, string>>({})
  useEffect(() => { assetUrlsRef.current = assetUrls }, [assetUrls])
  const loadingAssets = useRef<Set<string>>(new Set())

  const ensureAssets = useCallback(async (cards: Card[]) => {
    if (!vaultPath || !cards.length) return
    const need = cards.filter((c) => assetPathsOf(c).some(
      (p) => !assetUrlsRef.current[p] && !loadingAssets.current.has(p),
    ))
    if (!need.length) return
    for (const c of need) for (const p of assetPathsOf(c)) loadingAssets.current.add(p)
    try {
      const urls = await loadAssetUrls(storage, vaultPath, need)
      if (Object.keys(urls).length) {
        setAssetUrls((prev) => {
          const next = { ...prev, ...urls }
          assetUrlsRef.current = next
          return next
        })
      }
    } catch {
      // 单个资源读不出来不该影响列表
    } finally {
      for (const c of need) for (const p of assetPathsOf(c)) loadingAssets.current.delete(p)
    }
  }, [storage, vaultPath])

  // 详情页 / 编辑器打开时才读那张卡的图与音频
  useEffect(() => { if (detailCard) void ensureAssets([detailCard]) }, [detailCard, ensureAssets])
  useEffect(() => { if (editingCard) void ensureAssets([editingCard]) }, [editingCard, ensureAssets])

  /**
   * 单卡写入内存：保存后不再整库 reload（7000 张卡时一次保存要读 7000 个文件、再解析一遍）。
   * inReview 按当前订阅状态重新派生，和 reload 后的结果保持一致。
   */
  const upsertCard = useCallback((saved: Card, tree: VaultData['tree'], ds: DeckStateFile) => {
    const resolved = resolveReviewIds({ [saved.id]: saved.partition }, ds, tree)
    const next: Card = { ...saved, inReview: resolved.has(saved.id) }
    setData((prev) => {
      if (!prev) return prev
      const exists = prev.cards.some((c) => c.id === next.id)
      return { ...prev, cards: exists ? prev.cards.map((c) => (c.id === next.id ? next : c)) : [...prev.cards, next] }
    })
    return next
  }, [])

  // 电脑端：从本机 Syncthing 的 config.xml 自动补出 API Key 与文件夹 ID，免手工粘贴
  useEffect(() => {
    if (IS_ANDROID) return
    ;(async () => {
      const cfg = loadSyncConfig()
      if (cfg.apiKey) return
      const merged = await resolveLocalConfig(cfg)
      if (merged.apiKey) saveSyncConfig(merged)
    })()
  }, [])

  // 手机下拉同步：只在预览/记忆页生效，滚动到顶部时才触发
  const pullSync = useCallback(async () => {
    if (!vaultPath || pulling) return
    setPulling(true)
    try {
      const cfg = loadSyncConfig()
      // 服务没在跑时，手机上只能跳到 Syncthing-Fork 把它带起来（系统不允许后台拉起别人的服务）
      if (!(await probeService(cfg)) && IS_ANDROID && window.homeCardsAPI?.launchSyncthing) {
        const r = await window.homeCardsAPI.launchSyncthing()
        // 先把已经落盘的改动读进来，别让这次下拉白费
        await reload(vaultPath)
        notify(r.launched ? '同步服务没在跑，已打开 Syncthing-Fork；等它跑起来再下拉一次' : '没找到 Syncthing-Fork，已刷新本地内容')
        return
      }
      await triggerSync(cfg)
      await reload(vaultPath)
      notify('已触发同步')
    } catch (e) {
      notify(`同步失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setTimeout(() => setPulling(false), 900)
    }
  }, [vaultPath, pulling, reload, notify])

  const pull = usePullToSync(contentEl, view === 'browse' || view === 'memory', pullSync)

  // Android 启动：固定目录，不弹选择；空目录则进入「等待同步」，绝不自动写空库（避免与电脑端产生冲突副本）
  const bootAndroid = useCallback(async () => {
    setPermDenied(false)
    try {
      const p = await storage.selectVault()   // 创建 /storage/emulated/0/HomeCards/vault 并返回
      if (!p) { setLoading(false); return }
      setVaultPathState(p)
      if (!(await storage.exists(join(p, 'tree.json')))) {
        setWaitingSync(true)
        setLoading(false)
        return
      }
      const uidNow = await currentUser(storage, p)
      setUserId(uidNow)
      await reload(p, uidNow)
      setWaitingSync(false)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('权限') || msg.includes('NEED_ALL_FILES_ACCESS')) setPermDenied(true)
      else notify(`加载知识库失败：${msg}`)
    }
    setLoading(false)
  }, [storage, reload, notify])

  useEffect(() => {
    if (IS_ANDROID) { void bootAndroid(); return }
    ;(async () => {
      try {
        let p = await storage.getVaultPath()
        if (!p) p = await storage.selectVault()
        if (p) {
          const uidNow = await currentUser(storage, p)
          setUserId(uidNow)
          setVaultPathState(p)
          const loaded = await reload(p, uidNow)
          if (loaded.settings.defaultView === 'memory') setView('memory')
        }
      } catch (e) {
        notify(`加载知识库失败：${e instanceof Error ? e.message : String(e)}`)
      }
      setLoading(false)
    })()
  }, [storage, reload, notify, bootAndroid])

  const setVault = async (p: string) => {
    // 换库：上一份资源的 base64 全部作废（不清会把旧库的图/音频一直留在内存里）
    if (vaultPath) clearAssetCache(vaultPath)
    setAssetUrls({})
    assetUrlsRef.current = {}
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

  /** 预览列表排序：手动（分区树顺序 + 分区内 order）/ 首字母 / 创建时间 */
  const partitionRank = useMemo(() => partitionRankMap(data?.tree ?? { version: 1, nodes: [] }), [data?.tree])

  const sortedVisible = useMemo(() => {
    const plain = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    const byName = (a: Card, b: Card) => plain(a.front).localeCompare(plain(b.front), 'zh-CN', { numeric: true })
    const byCreated = (a: Card, b: Card) => (a.created ?? a.updated).localeCompare(b.created ?? b.updated)
    const byManual = (a: Card, b: Card) => {
      // 未分区置顶（待整理的卡先露出来），其余按分区在树中的显示顺序；
      // 同一分区内才用手动 order，order 相同按创建时间。
      const ra = a.partition ? partitionRank.get(a.partition) ?? Number.MAX_SAFE_INTEGER : -1
      const rb = b.partition ? partitionRank.get(b.partition) ?? Number.MAX_SAFE_INTEGER : -1
      if (ra !== rb) return ra - rb
      const oa = a.order ?? Number.MAX_SAFE_INTEGER, ob = b.order ?? Number.MAX_SAFE_INTEGER
      if (oa !== ob) return oa - ob
      return (a.created ?? a.updated).localeCompare(b.created ?? b.updated)
    }
    const list = [...visibleCards]
    if (cardSort === 'nameAll') return list.sort(byName)
    if (cardSort === 'createdAll') return list.sort(byCreated)
    if (cardSort === 'manual') return list.sort(byManual)
    const cmp = cardSort === 'nameLevel' ? byName : byCreated
    const direct = list.filter((c) => c.partition === selectedNode).sort(cmp)
    const others = list.filter((c) => c.partition !== selectedNode).sort(byManual)
    return [...direct, ...others]
  }, [visibleCards, cardSort, selectedNode, data, partitionRank])

  /**
   * 当前范围内能切片段的卡：只有「全文背诵」牌型，且至少切得出 2 句。
   * 只算这一类，所以 7000 张卡的库里也是几十张的量级，不必担心每次渲染的开销。
   */
  const clipCards = useMemo(
    () => sortedVisible.filter((c) => c.type === 'recite' && splitClips(c.front).clips.length >= 2),
    [sortedVisible],
  )

  /** 片段评分落盘：只写 users/<uid>/clips/，原卡的 sched 一动不动 */
  const saveClipEntries = useCallback(async (entries: Array<{ id: string; sched: Sched }>) => {
    if (!vaultPath || !entries.length) return
    await appendClipProgress(storage, vaultPath, userId, deviceId, entries)
    setClipProgress((prev) => {
      const next = { ...prev }
      for (const e of entries) next[e.id] = e.sched
      return next
    })
  }, [storage, vaultPath, userId, deviceId])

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

  const resumeQuickReview = () => {
    if (!data || !loadQuickSession()) return
    setQuickCards(data.cards)
    setQuickRestore(true)
    navigate('quick')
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
    clearQuickSession()
    setQuickRestore(false)
    setQuickMode(result.quickMode ?? 'flashcard')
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

  /** 收集 HTML 里引用的 assets 图片，确保粘贴/插入的图片也会被登记（同步与加载资源需要） */
  const collectImages = (card: Card): Card => {
    const found = new Set(card.images ?? [])
    const scan = (html: string) => {
      const re = /src="(assets\/[^"]+)"/g
      let m: RegExpExecArray | null
      while ((m = re.exec(html))) found.add(m[1])
    }
    scan(card.front || ''); scan(card.back || ''); scan(card.remark || '')
    return { ...card, images: [...found] }
  }

  const persistCard = async (card: Card): Promise<Card> => {
    if (!vaultPath || !data) return card
    const nextCard = await persistDoodleMasks(collectImages(card))
    const follow = data.settings.favoriteSyncsReview && nextCard.favorite && !nextCard.inReview
    const saved = follow ? { ...nextCard, inReview: true } : nextCard
    const stored = await saveCard(storage, vaultPath, saved, deviceId, userId)
    // 只把这张卡塞进内存，省掉一次"读 7000 个卡片文件"的整库刷新
    return upsertCard(stored, data.tree, deckState)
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

  /**
   * 单卡乐观更新：先改内存里的这张卡再刷 UI，不触发整库重读。
   * 手机上一张卡的收藏/记忆开关若等 reload 完成，要等 3~4 秒（全库卡片 + 全部图片 base64 重读一遍）。
   */
  const patchCard = useCallback((next: Card) => {
    setData((prev) => (prev ? { ...prev, cards: prev.cards.map((c) => (c.id === next.id ? next : c)) } : prev))
    setDetailCard((prev) => (prev?.id === next.id ? next : prev))
  }, [])

  const toggleFavorite = async (card: Card) => {
    if (!vaultPath || !data) return
    const favorite = !card.favorite
    const optimistic: Card = {
      ...card,
      favorite,
      inReview: data.settings.favoriteSyncsReview && favorite ? true : card.inReview,
    }
    // 「收藏即加入记忆」时，收藏要顶掉既有的「无需记忆」标记，否则派生结果还是 false
    const clearOut = Boolean(data.settings.favoriteSyncsReview && favorite && deckState.cardOverrides[card.id])
    const ds = clearOut
      ? { ...deckState, cardOverrides: { ...deckState.cardOverrides } }
      : deckState
    if (clearOut) delete ds.cardOverrides[card.id]
    if (ds !== deckState) setDeckState(ds)
    const resolved = resolveReviewIds({ [card.id]: optimistic.partition }, ds, data.tree)
    patchCard({ ...optimistic, inReview: resolved.has(card.id) })
    try {
      await saveCard(storage, vaultPath, optimistic, deviceId, userId)
      if (clearOut) await setCardOverride(storage, vaultPath, userId, card.id, null)
    } catch (e) {
      notify(`保存失败：${e instanceof Error ? e.message : String(e)}`)
      await reload(vaultPath)
    }
  }

  /** 卡片「无需记忆 / 正常记忆」：只能剔除或恢复，不能凭空加入（加入靠订阅分区） */
  const toggleMemory = async (card: Card) => {
    if (!vaultPath || !data) return
    const turningOff = card.inReview
    const co = { ...deckState.cardOverrides }
    if (turningOff) co[card.id] = 'out'
    else delete co[card.id]
    const ds = { ...deckState, cardOverrides: co }
    setDeckState(ds)
    const resolved = resolveReviewIds({ [card.id]: card.partition }, ds, data.tree)
    patchCard({ ...card, inReview: resolved.has(card.id) })
    try {
      await setCardOverride(storage, vaultPath, userId, card.id, turningOff ? 'out' : null)
    } catch (e) {
      notify(`保存失败：${e instanceof Error ? e.message : String(e)}`)
      await reload(vaultPath)
      return
    }
    if (turningOff) {
      notify('已标记「无需记忆」，不再进入记忆队列')
    } else {
      // 恢复：清除 out 标记即可（前提是该分区已订阅，否则仍不在队列中）
      const subscribed = card.partition && deckSubscribed(card.partition)
      notify(subscribed ? '已恢复「正常记忆」' : '已恢复，但该分区尚未订阅，请先在左侧订阅分区')
    }
  }

  const subStates = useMemo(
    () => (data ? computeSubStates(data.tree, deckState) : {}),
    [data, deckState],
  )

  const manualCmp = (a: Card, b: Card) => {
    const oa = a.order ?? Number.MAX_SAFE_INTEGER
    const ob = b.order ?? Number.MAX_SAFE_INTEGER
    if (oa !== ob) return oa - ob
    return (a.created ?? a.updated).localeCompare(b.created ?? b.updated)
  }

  const editingOrder = useMemo(() => {
    if (!editingCard?.partition || !data) return undefined
    const list = data.cards.filter((c) => c.partition === editingCard.partition).sort(manualCmp)
    const idx = list.findIndex((c) => c.id === editingCard.id)
    return idx >= 0 ? { index: idx + 1, total: list.length } : undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingCard?.id, editingCard?.partition, data])

  const deckSubscribed = (nodeId: string): boolean => {
    if (!data) return false
    let cur: string | null = nodeId
    const guard = new Set<string>()
    while (cur && !guard.has(cur)) {
      guard.add(cur)
      if (deckState.subscribed.includes(cur)) return true
      cur = data.tree.nodes.find((n) => n.id === cur)?.parent ?? null
    }
    return false
  }

  /** 忘记卡片：恢复到未学习状态（保留在背诵牌组，重新安排新学） */
  const forgetCard = async (card: Card) => {
    if (!vaultPath) return
    const next = { ...card, sched: { ease: 2.5, interval: 0, due: todayStr(), reps: 0, lapses: card.sched.lapses, lastReviewed: null, learningStep: 0 } }
    const saved = await saveCard(storage, vaultPath, next, deviceId, userId)
    patchCard(saved)
    notify('已重置为未学习，等待重新安排')
  }

  /** 重新安排：N 天后复习 */
  const rescheduleCard = async (card: Card, days: number) => {
    if (!vaultPath) return
    const next = { ...card, sched: { ...card.sched, interval: days, due: addDays(todayStr(), days) } }
    const saved = await saveCard(storage, vaultPath, next, deviceId, userId)
    patchCard(saved)
    notify(`已安排在 ${days} 天后复习`)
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

  /** 批量记忆状态：inReview=true 恢复正常记忆（清除 out），false 标记无需记忆 */
  const batchReview = async (cards: Card[], inReview: boolean) => {
    if (!vaultPath) return
    for (const c of cards) {
      await setCardOverride(storage, vaultPath, userId, c.id, inReview ? null : 'out')
    }
    await reload(vaultPath)
    notify(`已批量标记${inReview ? '「正常记忆」' : '「无需记忆」'} ${cards.length} 张`)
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

  /** 发送新的临时复习前的清理在 startQuickReview 内处理 */
  const changeCardSort = (m: SortMode) => {
    setCardSort(m)
    localStorage.setItem('hc:cardSort', m)
  }

  /** 保存某分区的手动顺序（只影响该层直属卡片） */
  const saveCardOrder = async (partitionId: string, orderedIds: string[]) => {
    if (!vaultPath || !data) return
    const map = new Map(data.cards.map((c) => [c.id, c]))
    for (let i = 0; i < orderedIds.length; i++) {
      const c = map.get(orderedIds[i])
      if (!c) continue
      const next: Card = { ...c, order: i }
      await storage.write(join(vaultPath, 'cards', `${c.id}.json`), JSON.stringify(next, null, 2))
    }
    await reload(vaultPath)
    notify('已保存该分区的手动顺序')
  }

  const batchDelete = async (cards: Card[]) => {
    if (!vaultPath) return
    for (const c of cards) {
      await deleteCard(storage, vaultPath, c.id, userId, deviceId)
      // 全文背诵卡删了，它的每句进度（users/<uid>/clips/）也一并标记删除
      if (c.type === 'recite') await dropClipProgressOfCard(storage, vaultPath, userId, deviceId, c.id)
    }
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

  /** 把快速录题里的占位图与涂鸦遮罩落盘，返回替换后的 HTML/图片路径/遮罩映射 */
  const persistMobileAssets = async (
    draft: {
      frontHtml: string; backHtml: string
      images: { dataUrl: string; side: 'front' | 'back' }[]
      doodleMasks?: Record<string, string>
    },
  ) => {
    let frontHtml = draft.frontHtml
    let backHtml = draft.backHtml
    const imagePaths: string[] = []
    const doodleMasks: Record<string, string> = {}
    for (let i = 0; i < draft.images.length; i++) {
      const path = `assets/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}.webp`
      await storage.writeBinary(join(vaultPath!, path), draft.images[i].dataUrl.split(',')[1] || '')
      setAssetUrls((prev) => ({ ...prev, [path]: draft.images[i].dataUrl }))
      imagePaths.push(path)
      frontHtml = frontHtml.replace(`__IMG${i}__`, path)
      backHtml = backHtml.replace(`__IMG${i}__`, path)
      const mask = draft.doodleMasks?.[`__IMG${i}__`]
      if (mask) {
        const maskPath = `assets/doodle-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}.webp`
        await storage.writeBinary(join(vaultPath!, maskPath), mask.split(',')[1] || '')
        setAssetUrls((prev) => ({ ...prev, [maskPath]: mask }))
        doodleMasks[path] = maskPath
      }
    }
    return { frontHtml, backHtml, imagePaths, doodleMasks }
  }

  const saveMobileCard = async (draft: {
    type: string
    frontHtml: string; backHtml: string; partition: string | null
    favorite: boolean; inReview: boolean
    images: { dataUrl: string; side: 'front' | 'back' }[]
    doodleMasks?: Record<string, string>
    audio?: string | null
  }) => {
    if (!vaultPath || !data) return 0
    const { frontHtml, backHtml, imagePaths, doodleMasks } = await persistMobileAssets(draft)
    const card: Card = collectImages({
      ...makeCard(draft.type ?? 'standard', draft.partition, deviceId),
      front: frontHtml, back: backHtml, remark: '', images: imagePaths, doodleMasks,
      transform: draft.audio ? { audio: draft.audio } : undefined,
      favorite: draft.favorite, inReview: draft.inReview,
    })
    const stored = await saveCard(storage, vaultPath, card, deviceId, userId)
    upsertCard(stored, data.tree, deckState)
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
    doodleMasks?: Record<string, string>
  }) => {
    if (!vaultPath) return
    const { frontHtml, backHtml, imagePaths, doodleMasks } = await persistMobileAssets(draft)
    setEditingCard({
      ...makeCard(draft.type ?? 'standard', draft.partition, deviceId),
      front: frontHtml, back: backHtml, images: imagePaths, doodleMasks,
    })
    navigate('editor')
  }

  /** 卡片所属分区的生效学习方案（向上继承最近祖先） */
  const optionForCard = (card: Card): DeckOption | undefined =>
    data ? effectiveOption(deckState, data.tree, card.partition ?? '', deckDefaults) : undefined

  /** 记忆模式：按各分区自己的上限与今日进度抽取队列 */
  const startMemoryStudy = (nodeId: string | null) => {
    if (!data) return
    setStudyNode(nodeId)
    const { queue } = buildQueue(data.cards, data.tree, deckState, nodeId, { shared: deckDefaults })
    const branch = new Set(cardsInBranch(data.cards, data.tree, nodeId).map((c) => c.id))
    const wordCards = data.cards.filter((c) => c.inReview && (c.type === 'word' || c.type === 'phrase'))
    const local = wordCards.filter((c) => !nodeId || branch.has(c.id))
    setQuizPool(local.length >= 4 ? local : wordCards)
    // 今天没有到期的东西就进「今日已完成」页，绝不拿全部卡片兜底
    // （以前这里 `queue.length ? queue : 全部卡片` 会让学完再点一次变成复习整个分区）
    setReviewQueue(queue)
    setReviewKey((k) => k + 1)
    navigate('review')
  }

  /** 加练一轮：忽略每日上限，把该范围内的新卡与到期复习全取出来（明确由用户点按钮触发） */
  const startMemoryPractice = (nodeId: string | null) => {
    if (!data) return
    setStudyNode(nodeId)
    const { queue } = buildQueue(data.cards, data.tree, deckState, nodeId, { shared: deckDefaults, unlimited: true })
    const branch = new Set(cardsInBranch(data.cards, data.tree, nodeId).map((c) => c.id))
    const wordCards = data.cards.filter((c) => c.inReview && (c.type === 'word' || c.type === 'phrase'))
    const local = wordCards.filter((c) => !nodeId || branch.has(c.id))
    setQuizPool(local.length >= 4 ? local : wordCards)
    setReviewQueue(queue)
    setReviewKey((k) => k + 1)
    navigate('review')
  }

  const rateCard = async (card: Card, rating: Rating, viaQuiz = false) => {
    if (!vaultPath || !data) return
    try {
      const wasNew = card.sched.reps === 0
      const wasReview = card.sched.reps > 0 && card.sched.interval > 0
      const opt = optionForCard(card)
      // 快测：毕业次数用设置里的「答对 N 次」，不改动方案本身（闪卡路径仍用原 steps）
      const q = data.settings.quiz
      const quizOpt = viaQuiz && q && card.sched.interval === 0 && opt
        ? { ...opt, learningSteps: Array(Math.max(1, q.passTarget)).fill(1) as number[] }
        : opt
      const { card: next, log } = applyRating(card, rating, quizOpt)
      await saveCard(storage, vaultPath, next, deviceId, userId)
      await appendReview(storage, vaultPath, deviceId, log, userId)
      // 计入「共用池」的今日进度：只有首次学习算新卡、到期复习算复习
      const poolRoot = card.partition ? shareRoot(deckState, data.tree, card.partition, deckDefaults) : null
      if (wasNew || wasReview) {
        // bumpDaily 只返回聚合后的今日计数（手机上千辛万苦少读一次整份配置），并进内存即可
        const daily = await bumpDaily(storage, vaultPath, userId, deviceId, poolRoot, wasNew ? 'new' : 'review')
        if (daily) setDeckState((prev) => ({ ...prev, daily }))
      }
      // 不再整库 reload：复习时每评一张都重读 7000 个卡片文件，手机上每张要白等半秒，
      // 还把"连点评分"的重叠窗口拉长（以前丢进度就是这么来的）。这里只更新这一张卡和日志。
      patchCard(next)
      setLogs((prev) => [...prev, log])
      // 返回更新后的卡：复习界面据此判断它是否还在学习阶段，需要在本次会话里再出现一次
      return next
    } catch (e) {
      notify(`评分保存失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 记忆模式分区操作
  const doToggleSubscribe = async (nodeId: string, on: boolean) => {
    if (!vaultPath || !data) return
    await toggleSubscribe(storage, vaultPath, userId, nodeId, on, (id) => descendantsOf(data.tree, id))
    await reload(vaultPath)
    notify(on ? '已订阅该分区（含子分区）' : '已取消该分区订阅')
  }
  const doSetPreset = async (nodeId: string, presetId: string) => {
    if (!vaultPath) return
    await setDeckPreset(storage, vaultPath, userId, nodeId, presetId)
    await reload(vaultPath)
    notify('已切换学习方案')
  }
  const doSavePreset = async (opt: DeckOption) => {
    if (!vaultPath) return
    await savePreset(storage, vaultPath, userId, opt)
    await reload(vaultPath)
    notify('学习方案已保存')
  }
  /** 清除我的绑定：该分区回到「跟随分区默认」 */
  const doClearPreset = async (nodeId: string) => {
    if (!vaultPath) return
    await clearDeckPreset(storage, vaultPath, userId, nodeId)
    await reload(vaultPath)
    notify('已改为跟随分区默认方案')
  }
  /** 把方案写进知识库并绑定为该分区的默认（一次原子写，避免半套配置被同步出去） */
  const doMakeSharedDefault = async (nodeId: string, opt: DeckOption) => {
    if (!vaultPath) return
    const { defaults } = await makeSharedDefault(storage, vaultPath, nodeId, opt)
    setDeckDefaults(defaults)
    await reload(vaultPath)
    notify('已设为该分区的默认方案，其他账户订阅即套用')
  }
  /** 把方案设为某分区的默认（只影响知识库，不动其他人的个人绑定） */
  const doSetSharedDefault = async (nodeId: string, presetId: string | null) => {
    if (!vaultPath) return
    const next = await setSharedDefault(storage, vaultPath, nodeId, presetId)
    setDeckDefaults(next)
    await reload(vaultPath)
    notify(presetId ? '已设为该分区的默认方案' : '已取消该分区的默认方案')
  }
  const doSetDeckLimits = async (nodeId: string, limits: { dailyNew?: number; dailyReview?: number }) => {
    if (!vaultPath) return
    await setDeckLimits(storage, vaultPath, userId, nodeId, limits)
    await reload(vaultPath)
    notify('本池每日上限已更新')
  }
  const doSetTodayLimits = async (nodeId: string, limits: { dailyNew?: number; dailyReview?: number }) => {
    if (!vaultPath) return
    await setTodayLimits(storage, vaultPath, userId, nodeId, limits)
    await reload(vaultPath)
    notify('仅限今日上限已更新')
  }
  const doTogglePause = async (nodeId: string) => {
    if (!vaultPath) return
    const paused = isDeckPaused(deckState, nodeId)
    await setDeckPaused(storage, vaultPath, userId, nodeId, !paused)
    await reload(vaultPath)
    notify(paused ? '计划已恢复' : '计划已暂停')
  }

  /** 卡片级取消/加入背诵（优先于订阅） */
  const toggleCardReview = async (card: Card) => {
    if (!vaultPath) return
    const next = !card.inReview
    await setCardOverride(storage, vaultPath, userId, card.id, next ? 'in' : 'out')
    await reload(vaultPath)
    setDetailCard((prev) => (prev?.id === card.id ? { ...prev, inReview: next } : prev))
    notify(next ? '已加入背诵（单独标记）' : '已取消背诵（单独标记）')
  }

  /** 单个单词查词典：返回音标并落盘发音音频 */
  const lookupForEditor = async (word: string): Promise<{ phonetic: string; audioPath: string | null } | null> => {
    if (!vaultPath) return null
    const dict = await lookupWord(word)
    if (!dict) return null
    let audioPath: string | null = null
    if (dict.audioUrl) {
      const b64 = await fetchAudioBase64(dict.audioUrl)
      if (b64) {
        const p = `assets/audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.mp3`
        await storage.writeBinary(join(vaultPath, p), b64)
        setAssetUrls((prev) => ({ ...prev, [p]: `data:audio/mpeg;base64,${b64}` }))
        audioPath = p
      } else {
        audioPath = dict.audioUrl
      }
    }
    return { phonetic: dict.phonetic, audioPath }
  }

  /** 批量导入单词：查词典取音标/发音，直接写卡片文件，最后统一刷新 */
  const importWords = async (
    rows: WordRow[], partitionId: string | null, opts: { audio: boolean },
    progress: (done: number, total: number, msg: string) => void,
    shouldStop: () => boolean,
  ) => {
    if (!vaultPath || !data) throw new Error('知识库未加载')
    const strip = (h: string) => h.replace(/<[^>]+>/g, '').trim().toLowerCase()
    const existing = new Set(data.cards.map((c) => strip(c.front)))
    let ok = 0, skip = 0, fail = 0
    const items: ImportItem[] = []
    for (let i = 0; i < rows.length; i++) {
      if (shouldStop()) break
      const r = rows[i]
      if (existing.has(r.word.toLowerCase())) {
        skip++; progress(i + 1, rows.length, `跳过重复：${r.word}`)
        items.push({ word: r.word, meaning: r.meaning, status: 'skip' })
        continue
      }
      try {
        const dict = await lookupWord(r.word)
        let audioPath: string | undefined
        if (opts.audio && dict?.audioUrl) {
          const b64 = await fetchAudioBase64(dict.audioUrl)
          if (b64) {
            const p = `assets/audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.mp3`
            await storage.writeBinary(join(vaultPath, p), b64)
            setAssetUrls((prev) => ({ ...prev, [p]: `data:audio/mpeg;base64,${b64}` }))
            audioPath = p
          } else {
            audioPath = dict.audioUrl
          }
        }
        const phonetic = dict?.phonetic ?? ''
        const meaning = r.meaning || dict?.meanings?.[0] || ''
        const card: Card = {
          ...makeCard('word', partitionId, deviceId),
          front: `<p><b>${escText(r.word)}</b></p>${phonetic ? `<p class="phonetic">${escText(phonetic)}</p>` : ''}`,
          back: `<p>${escText(meaning)}</p>`,
          transform: audioPath ? { audio: audioPath } : undefined,
        }
        await storage.write(join(vaultPath, 'cards', `${card.id}.json`), JSON.stringify(card))
        existing.add(r.word.toLowerCase())
        ok++
        progress(i + 1, rows.length, r.word)
        items.push({ word: r.word, meaning, status: 'ok' })
      } catch (e) {
        fail++
        const reason = e instanceof Error ? e.message : String(e)
        progress(i + 1, rows.length, `失败：${r.word}`)
        items.push({ word: r.word, meaning: r.meaning, status: 'fail', reason })
      }
      await new Promise((res) => setTimeout(res, 100))
    }
    await reload(vaultPath)
    return { ok, skip, fail, items }
  }

  /** 批量补/修复单词发音：只处理单词牌型；repairAll=true 时连已有音频也重下 */
  const fillWordAudio = async (nodeId: string, repairAll: boolean) => {
    if (!vaultPath || !data) return
    const pool = cardsInBranch(data.cards, data.tree, nodeId).filter((c) => c.type === 'word')
    const targets = repairAll ? pool : pool.filter((c) => !c.transform?.audio)
    if (targets.length === 0) {
      notify(repairAll ? '该分区没有单词卡' : '该分区的单词卡都已有发音')
      return
    }
    const ok = await dialog.confirm(
      `将为 ${targets.length} 张单词卡${repairAll ? '重新' : ''}查询并保存发音，继续？`,
      repairAll ? '修复全部发音' : '补齐发音',
    )
    if (!ok) return
    notify(`开始处理 ${targets.length} 张，请稍候…`)
    let done = 0, fail = 0
    for (const c of targets) {
      const plain = (c.front || '').replace(/<[^>]+>/g, ' ')
      const m = plain.match(/[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*){0,3}/)
      if (!m) { fail++; continue }
      const r = await lookupForEditor(m[0])
      if (!r?.audioPath) { fail++; continue }
      const next: Card = {
        ...c,
        transform: { ...(c.transform || {}), audio: r.audioPath },
        updated: new Date().toISOString(),
        updatedBy: deviceId,
      }
      await storage.write(join(vaultPath, 'cards', `${c.id}.json`), JSON.stringify(next, null, 2))
      done++
      if (done % 5 === 0) notify(`发音处理中 ${done}/${targets.length}`)
      await new Promise((res) => setTimeout(res, 100))
    }
    await reload(vaultPath)
    notify(`发音处理完成：成功 ${done}，失败 ${fail}`)
  }

  /** 把当前编辑的卡片插入到本分区第 pos 位（1 起），其余顺延 */
  const moveCardToPosition = async (pos: number) => {
    if (!vaultPath || !data || !editingCard?.partition) return
    const list = data.cards.filter((c) => c.partition === editingCard.partition).sort(manualCmp)
    const without = list.filter((c) => c.id !== editingCard.id)
    const at = Math.max(0, Math.min(pos - 1, without.length))
    without.splice(at, 0, editingCard)
    for (let i = 0; i < without.length; i++) {
      const c = without[i]
      await storage.write(join(vaultPath, 'cards', `${c.id}.json`), JSON.stringify({ ...c, order: i }, null, 2))
    }
    await reload(vaultPath)
    notify(`已插入到第 ${at + 1} 位（共 ${without.length} 张）`)
  }

  /**
   * 清空该分区（含子分区）今日学习记录。
   * 语义是「退回今天 00:00」：
   *   - 今天动过的卡片恢复成今天开始时的 sched（今天才学的卡回到未学习）；
   *   - 今日新学/复习计数清零（额度恢复）；
   *   - 今天的复习日志删掉（打卡日历、目标环、连对统计一起回退）。
   * 不动卡片正文、分区树、学习方案与手动排序。
   */
  const clearTodayRecord = async (nodeId: string) => {
    if (!vaultPath || !data) return
    const today = todayStr()
    const cutoff = startOfToday()
    const cards = cardsInBranch(data.cards, data.tree, nodeId)
    const touchedCount = cards.filter((c) => c.sched.lastReviewed === today).length
    const ok = await dialog.confirm(
      `把该分区（含子分区）今天的学习记录退回到今天 00:00？\n\n`
      + `· 今天评过分的 ${touchedCount} 张卡恢复成今天开始时的状态（今天才学的回到「未学习」）\n`
      + `· 今日新学/复习计数清零，额度恢复\n`
      + `· 今天的复习日志删除（打卡日历与目标环一起回退）\n\n`
      + `没动过的卡、卡片正文、学习方案、手动排序都不受影响。`,
      '清空今日记录',
    )
    if (!ok) return
    const ids = descendantsOf(data.tree, nodeId)
    const pools = new Set<string>()
    for (const id of ids) pools.add(shareRoot(deckState, data.tree, id, deckDefaults))
    // 1) 卡片状态回滚到今天开始（只动今天评过分的卡）
    const back = await schedAtDayStart(storage, vaultPath, userId, cards, cutoff)
    let restored = 0
    for (const c of cards) {
      const s = back.get(c.id)
      if (!s) continue
      if (JSON.stringify(s) === JSON.stringify(c.sched)) continue
      // 只重置调度，保留 order / 正文 / 图片
      await storage.write(join(vaultPath, 'cards', `${c.id}.json`), JSON.stringify({ ...c, sched: s }))
      restored++
    }
    if (back.size) await bulkResetUserSched(storage, vaultPath, userId, Object.fromEntries(back))
    // 2) 今日计数清零
    await clearDailyCounts(storage, vaultPath, userId, [...pools])
    // 3) 今天的复习日志删掉
    const dropped = await dropTodayReviewLogs(storage, vaultPath, userId, cutoff)
    await reload(vaultPath)
    notify(`已回退今日记录：${restored} 张卡恢复、${dropped} 条复习日志删除`)
  }

  /** 把分区内所有卡片重置为未学习（进度、无需记忆标记、今日计数全部清除） */
  const resetDeckProgress = async (nodeId: string) => {
    if (!vaultPath || !data) return
    const cards = cardsInBranch(data.cards, data.tree, nodeId)
    if (cards.length === 0) { notify('该分区没有卡片'); return }
    const ok = await dialog.confirm(`把该分区 ${cards.length} 张卡片全部重置为「未学习」？会清除新学/复习进度和「无需记忆」标记。`, '重置学习进度')
    if (!ok) return
    const sched = defaultSched()
    for (const c of cards) {
      // 只重置调度，明确保留 order（手动排序全局共用，不随用户清空记录而丢）
      const { sched: _omit, ...rest } = c
      await storage.write(join(vaultPath, 'cards', `${c.id}.json`), JSON.stringify({ ...rest, sched }, null, 2))
    }
    await bulkResetUserSched(storage, vaultPath, userId, Object.fromEntries(cards.map((c) => [c.id, sched])))
    await clearCardOverrides(storage, vaultPath, userId, cards.map((c) => c.id))
    const pools = new Set<string>()
    for (const c of cards) if (c.partition) pools.add(shareRoot(deckState, data.tree, c.partition, deckDefaults))
    await clearDailyCounts(storage, vaultPath, userId, [...pools])
    await reload(vaultPath)
    notify(`已重置 ${cards.length} 张卡片的学习进度`)
  }

  /** 打卡摘要：今日已学张数 + 当前连续天数（复习页完成页用） */
  const progress = useMemo(() => {
    const today = todayStr()
    const s = streakInfo(dailyStats(logs), today)
    const ids = [...new Set(logs.filter((l) => localDateOf(l.at) === today).map((l) => l.card))]
    return { todayCards: s.todayCards, streak: s.current, todayIds: ids }
  }, [logs])

  /** 趣味化设置改一下立刻生效，不整库重读（手机上一轮 reload 要几秒） */
  const saveFunNow = async (fun: FunSetting) => {
    if (!vaultPath || !data) return
    const next = { ...data.settings, fun }
    setData({ ...data, settings: next })
    try {
      await saveSettings(storage, vaultPath, next)
    } catch { /* 写失败不打断界面，下次保存设置时会重写 */ }
  }

  /* ===== 局域网更新分发（0.5.6）=====
     不连 GitHub：家长把新包放进知识库 updates/，Syncthing 同步到各端，
     这里查到有新版本就在顶栏亮一个按钮，手机上点一下直接调系统安装器。 */
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [updateChecking, setUpdateChecking] = useState(false)
  const [updateInstalling, setUpdateInstalling] = useState(false)
  const [updateMsg, setUpdateMsg] = useState('')

  const runCheckUpdate = useCallback(async (silent: boolean) => {
    const root = await storage.getVaultPath()
    if (!root) return
    setUpdateChecking(true)
    if (!silent) setUpdateMsg('')
    try {
      const st = await checkUpdate(storage, root, { version: APP_VERSION }, { platform: IS_ANDROID ? 'android' : 'desktop' })
      setUpdateStatus(st)
      if (!silent) {
        setUpdateMsg(st.hasUpdate ? `发现新版本 v${st.manifest?.version}` : st.error ? st.error : '已是最新版本')
      }
    } catch (e) {
      setUpdateStatus(null)
      if (!silent) setUpdateMsg(`检查失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setUpdateChecking(false)
    }
  }, [storage])

  // 每次装完库/同步完刷新时静默查一次：没有 updates/ 目录就什么也不会发生
  useEffect(() => { void runCheckUpdate(true) }, [runCheckUpdate, vaultPath, data?.cards.length])

  /* ===== 分步教程（0.6.2）=====
     首装（知识库里还没有卡）自动进入；老库升级只在版本变化后问一次；
     两个入口都不影响后续从设置里重看。 */
  const markTutorialSeen = async () => {
    if (!vaultPath || !data) return
    const next: Settings = { ...data.settings, tutorial: { seen: APP_VERSION } }
    setData({ ...data, settings: next })
    try { await saveSettings(storage, vaultPath, next) } catch { /* 写失败下次再问一次，不影响使用 */ }
  }

  const closeTour = (finished: boolean) => {
    setTourOpen(false)
    void markTutorialSeen()
  }

  useEffect(() => {
    if (!data || !vaultPath || tourChecked.current) return
    tourChecked.current = true
    const seen = data.settings.tutorial?.seen
    if (seen === APP_VERSION) return
    if (!seen && data.cards.length === 0) { setTourOpen(true); return }
    void (async () => {
      const yes = await dialog.confirm(
        seen
          ? `这一版（v${APP_VERSION}）改了不少地方：卡片布局更紧凑、听写模式重做、学完不会再把整个分区复习一遍。\n要现在看一遍使用教程吗？（以后可在「⚙ 设置 → 使用教程」重看）`
          : '要现在花一分钟看一下使用教程吗？（以后可在「⚙ 设置 → 使用教程」重看）',
        '新手教程',
      )
      if (yes) setTourOpen(true)
      else await markTutorialSeen()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, vaultPath])

  const doInstallUpdate = async () => {
    if (!updateStatus) return
    setUpdateInstalling(true)
    setUpdateMsg('')
    try {
      const r = await installUpdate(updateStatus, IS_ANDROID ? 'android' : 'desktop')
      setUpdateMsg(r.message)
    } catch (e) {
      setUpdateMsg(`安装失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setUpdateInstalling(false)
    }
  }

  /** AI 连接参数改一下立刻生效，不整库重读 */
  const saveAISetting = async (ai: AISetting) => {
    if (!vaultPath || !data) return
    const next = { ...data.settings, ai }
    setData({ ...data, settings: next })
    try {
      await saveSettings(storage, vaultPath, next)
    } catch { /* 写失败不打断界面，下次保存设置时会重写 */ }
  }

  const saveSettingsNow = async (s: Settings) => {
    if (!vaultPath) return
    await saveSettings(storage, vaultPath, s)
    await reload(vaultPath)
    notify('设置已保存')
  }

  const doRenameDevice = async (label: string) => {
    const clean = label.trim()
    if (!clean || !vaultPath) return
    setDeviceLabel(clean)
    localStorage.setItem('hc:deviceLabel', clean)
    try {
      const info = await renameDevice(storage, vaultPath, deviceId, clean, devicePlatform)
      setDevices((prev) => ({ ...prev, [info.id]: info }))
      notify(`本机名称已改为「${info.label}」`)
    } catch (e) {
      notify(`改名失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** 详情/面板开着时不抢快捷键（Esc 除外，Esc 就是用来关它们的） */
  const overlayOpen = Boolean(
    filterOpen || userOpen || settingsOpen || syncOpen || packOpen || ankiOpen || progressOpen
    || optionsNode || importOpen || detailCard,
  )

  /** Esc 关闭最上层的那一层（顺序 = 视觉叠放顺序的逆序） */
  const closeTopOverlay = useCallback(() => {
    if (importOpen) { setImportOpen(false); return }
    if (progressOpen) { setProgressOpen(false); return }
    if (ankiOpen) { setAnkiOpen(false); return }
    if (packOpen) { setPackOpen(false); return }
    if (optionsNode) { setOptionsNode(null); return }
    if (syncOpen) { setSyncOpen(false); return }
    if (settingsOpen) { setSettingsOpen(false); return }
    if (userOpen) { setUserOpen(false); return }
    if (filterOpen) { setFilterOpen(false); return }
    if (detailCard) { setDetailCard(null); return }
  }, [importOpen, progressOpen, ankiOpen, packOpen, optionsNode, syncOpen, settingsOpen, userOpen, filterOpen, detailCard])

  /**
   * AI 制卡台写库：与单词批量导入同一套做法 —— 直接写 cards/<id>.json，
   * 不碰用户状态，于是新卡按"未学习"出现；写完 reload 一次。
   */
  const importAiDrafts = async (
    drafts: CardDraft[], nodeId: string | null, typeId: string, tags: string[],
  ): Promise<number> => {
    if (!vaultPath || !data) throw new Error('知识库未加载')
    let n = 0
    for (const d of drafts) {
      const card: Card = {
        ...makeCard(typeId, nodeId, deviceId),
        front: d.front,
        back: d.back,
        remark: d.note ? `<p>${d.note.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : '',
        tags: [...new Set([...(d.tags ?? []), ...tags].filter(Boolean))],
      }
      await storage.write(join(vaultPath, 'cards', `${card.id}.json`), JSON.stringify(card))
      n++
    }
    await reload(vaultPath)
    const name = nodeId ? data.tree.nodes.find((x) => x.id === nodeId)?.name : ''
    notify(name ? `已导入 ${n} 张到「${name}」` : `已导入 ${n} 张（未分区）`)
    if (nodeId) {
      setSelectedNode(nodeId)
      viewStack.current = []
      setView('browse')
    }
    return n
  }

  const startNewCard = useCallback(() => {
    if (!data) return
    setDetailCard(null)
    setEditingCard(makeCard('standard', selectedNode, deviceId))
    navigate('editor')
  }, [data, selectedNode, deviceId, navigate])

  /** Ctrl+K：回到浏览页并把光标放进搜索框 */
  const focusSearch = useCallback(() => {
    if (viewRef.current !== 'browse') {
      viewStack.current = []
      setView('browse')
    }
    window.setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>('input[data-hc-search]')
      el?.focus()
      el?.select()
    }, 40)
  }, [])

  // 桌面端全局快捷键：Ctrl+N 新建卡、Ctrl+K 搜索、Esc 关最上层
  // （复习页的 空格/1~4/A/E 在 ReviewView 里绑定，编辑中不与这里冲突）
  useHotkeys([
    { key: 'k', ctrl: true, inInput: true, run: () => { if (!overlayOpen && view !== 'editor') focusSearch() } },
    { key: 'n', ctrl: true, inInput: true, run: () => { if (!overlayOpen && view !== 'editor') startNewCard() } },
    { key: 'g', ctrl: true, inInput: true, run: () => { if (!overlayOpen && !IS_ANDROID && view !== 'editor' && view !== 'ai') navigate('ai') } },
    { key: 'escape', inInput: true, run: closeTopOverlay },
  ])

  if (loading) return <div className="loading">正在加载知识库…</div>

  if (permDenied) {
    return (
      <div className="welcome">
        <h1>需要「所有文件访问权限」</h1>
        <p>HomeCards 要把知识库写到手机的公共目录（<code>/storage/emulated/0/HomeCards/vault</code>），
          这样 Syncthing-Fork 才能同步。请先开启权限，再回来。</p>
        <div className="welcome-actions">
          <button className="btn primary" onClick={() => void window.homeCardsAPI?.openAppSettings?.()}>打开系统设置授权</button>
          <button className="btn" onClick={() => { setLoading(true); void bootAndroid() }}>已授权，重新检测</button>
        </div>
        <p className="hint" style={{ marginTop: 24 }}>
          设置路径：系统设置 → 应用 → HomeCards → 权限 → 所有文件访问权限 → 允许
        </p>
      </div>
    )
  }

  if (waitingSync) {
    return (
      <div className="welcome">
        <h1>等待电脑端同步</h1>
        <p>手机知识库目录已经就绪：<br /><code>{vaultPath}</code></p>
        <p>目录还是空的，正在等 Syncthing 把电脑上的卡片同步过来。<b>这里不会自动生成空库</b>，避免和电脑端冲突。</p>
        <div className="welcome-actions">
          <button className="btn primary" onClick={async () => {
            if (!vaultPath) return
            setLoading(true)
            if (await storage.exists(join(vaultPath, 'tree.json'))) {
              const uidNow = await currentUser(storage, vaultPath)
              setUserId(uidNow)
              await reload(vaultPath, uidNow)
              setWaitingSync(false)
            } else {
              notify('还没同步到，请检查 Syncthing-Fork 是否已连接并接受共享')
            }
            setLoading(false)
          }}>重新检查</button>
          <button className="btn" onClick={async () => {
            if (!vaultPath) return
            // 这一步是「平行空库」的源头：一旦先造了空库再把它加进 Syncthing，
            // 就会和电脑上那个真正有数据的文件夹撞成两个同名不同 ID 的库，永远同步不到一起。
            const ok = window.confirm(
              '只给这台手机单独用、永远不和电脑同步，才需要这一步。\n\n' +
              '如果是要和电脑/其他手机共用同一批卡片：请不要点「确定」，' +
              '回到 Syncthing-Fork 确认已经接受电脑共享的「HomeCards 知识库」，' +
              '等它同步完再点「重新检查」。\n\n' +
              '确定要在这台手机上新建一个空库吗？',
            )
            if (!ok) return
            setLoading(true)
            await reload(vaultPath)   // 主动初始化一份空库（独立使用场景）
            setWaitingSync(false)
            setLoading(false)
          }}>这台手机独立使用，创建空库</button>
          {/* 首次没同步过来时，家长需要就地看服务状态，不必先造空库才能进设置 */}
          <button className="btn" onClick={() => setSyncOpen(true)}>同步设置 / 查看服务状态</button>
        </div>
        <p className="hint" style={{ marginTop: 24 }}>
          首次使用：Syncthing-Fork 里添加电脑设备 ID → 电脑网页接受 → 电脑共享「HomeCards 知识库」→
          手机接受，路径选 <code>内部存储/HomeCards/vault</code>，等进度到 100% 再点「重新检查」。
        </p>
        {syncOpen && vaultPath && (
          <SyncPanel onClose={() => setSyncOpen(false)} onSynced={() => { void reload(vaultPath) }} />
        )}
      </div>
    )
  }

  if (!vaultPath || !data) {
    return (
      <div className="welcome">
        <h1>HomeCards 家庭卡片库</h1>
        <p>本地优先的闪卡笔记软件。一个普通文件夹就是你的知识库，<br />可直接用 Syncthing 多端同步、用 Git 版本管理。</p>
        <div className="welcome-actions">
          {storage.kind === 'browser' ? (
            <button className="btn primary" onClick={() => setVault('browser-vault')}>进入浏览器预览</button>
          ) : IS_ANDROID ? (
            <button className="btn primary" onClick={() => { setLoading(true); void bootAndroid() }}>使用手机固定目录 HomeCards/vault</button>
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
            : IS_ANDROID
              ? '手机端固定使用 /storage/emulated/0/HomeCards/vault（文件管理器里的「内部存储/HomeCards/vault」），数据只在本机与你的同步设备之间传递。'
              : '数据只存在你选择的文件夹中，不会上传'}
        </p>
      </div>
    )
  }

  return (
    <div className={`app ${view === 'review' || view === 'quick' ? 'focus-mode' : ''} ${view === 'memory' ? 'mode-memory' : 'mode-browse'}`}>
      <header className="topbar">
        {viewStack.current.length > 0 && (
          <button className="btn back-btn" title="返回上一页" onClick={goBack}>← 返回</button>
        )}
        {view !== 'memory' && (
          <button className="btn menu-btn" data-tour="tree-btn" title="展开/收起知识分区" onClick={() => setSidebarOpen((v) => !v)}>☰</button>
        )}
        <span className="logo">HomeCards <small>家庭卡片库</small></span>
        {storage.kind === 'browser' ? (
          <span className="vault-path preview-badge" title="浏览器预览模式：数据存在本浏览器的 localStorage 中，不会写入任何文件夹。正式使用请装桌面版或 APK。">
            🧪 浏览器预览（数据存在本浏览器）
          </span>
        ) : (
          <>
            <span className="vault-path desktop-only" title={vaultPath}>📁 {vaultPath}</span>
            {/* 手机：同步放第一行（原「复制路径」的位置），路径与复制入口收进设置 */}
            <button
              className="btn sm sync-top mobile-only"
              title="立即同步（也可在页面顶部下拉同步）"
              onClick={() => setSyncOpen(true)}
            >🔄 同步</button>
            {!IS_ANDROID && (
              <>
                <button className="btn sm ghost desktop-only" title="在资源管理器中打开" onClick={() => storage.openFolder(vaultPath)}>打开</button>
                <button className="btn sm ghost desktop-only" onClick={chooseVault}>切换知识库</button>
              </>
            )}
          </>
        )}
        <div className="spacer" />
        <div className="topbar-secondary">
          {updateStatus?.hasUpdate && (
            <button className="btn sm accent" title="知识库里放了新版本安装包（updates/）" onClick={() => setSettingsOpen(true)}>
              🆕 v{updateStatus.manifest?.version}
            </button>
          )}
          <button className="btn sm" title="学习足迹：打卡日历、目标与徽章" onClick={() => setProgressOpen(true)}>🏅 足迹</button>
          <button className="btn sm" data-tour="settings" onClick={() => setSettingsOpen(true)}>⚙ 设置</button>
          <button className="btn sm desktop-only" onClick={() => setUserOpen(true)}>
            👤 {users.find((u) => u.id === userId)?.name ?? '用户'}
          </button>
          <button className="btn sm desktop-only" onClick={() => setSyncOpen(true)} title="本地点对点同步">🔄 同步</button>
          {view !== 'memory' && (
            <>
              <button className="btn sm" onClick={() => setFilterOpen(true)}>🎯 高级筛选</button>
              {!IS_ANDROID && (
                <button className="btn sm" title="AI 制卡台（Ctrl+G）：把材料拆成卡片，逐张校对再入库" onClick={() => navigate('ai')}>🤖 AI 制卡</button>
              )}
              <button className="btn sm" data-tour="newcard" onClick={() => navigate('mobile')}>＋ 制卡</button>
            </>
          )}
        </div>
        {view !== 'memory' ? (
          <button className="btn accent" data-tour="mode" onClick={() => { viewStack.current = []; setView('memory') }}>🧠 记忆模式</button>
        ) : (
          <button className="btn accent" data-tour="mode" onClick={() => { viewStack.current = []; setView('browse') }}>📖 预览模式</button>
        )}
      </header>

      <div className="main">
        {sidebarOpen && view !== 'memory' && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        {view !== 'memory' && <DeckTree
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
          subStates={subStates}
          onToggleSubscribe={doToggleSubscribe}
          onOpenOptions={setOptionsNode}
        />}

        <main className="content" ref={setContentEl}>
          {(view === 'browse' || view === 'memory') && (
            <div
              className={`pull-hint ${pull.distance > 0 || pulling ? 'show' : ''} ${pull.ready ? 'ready' : ''}`}
              style={{ transform: `translate(-50%, ${pulling ? 40 : pull.distance}px)` }}
            >
              {pulling ? '正在同步…' : pull.ready ? '松开立即同步' : '↓ 下拉同步'}
            </div>
          )}
          {view === 'memory' && (
            <MemoryView
              tree={data.tree}
              cards={data.cards}
              deckState={deckState}
              deckDefaults={deckDefaults}
              onStudy={startMemoryStudy}
              onPractice={startMemoryPractice}
              onToggleSubscribe={doToggleSubscribe}
              onOpenOptions={setOptionsNode}
              onTogglePause={doTogglePause}
            />
          )}
          {view === 'browse' && (
            <>
              {data.broken.length > 0 && (
                <div className="notice-warn">
                  <b>{data.broken.length} 个卡片文件读不出来</b>
                  <span className="hint">
                    文件还在库的 <code>cards/</code> 目录里，没有被删除。多半是同步扫描正好撞上写入（半截 JSON），
                    等两端同步稳定后重新打开 App 通常会自行恢复；反复出现就把同步面板里的冲突副本收进隔离区再刷新。
                    {data.broken.length > 0 && <><br />文件：{data.broken.slice(0, 5).join('、')}{data.broken.length > 5 ? ' …' : ''}</>}
                  </span>
                </div>
              )}
            <CardList
              cards={sortedVisible}
              allCards={data.cards}
              sortMode={cardSort}
              onSortMode={changeCardSort}
              onReorder={saveCardOrder}
              hasQuickSession={Boolean(loadQuickSession())}
              onResumeQuick={resumeQuickReview}
              clipCount={(data.settings.clips?.enabled ?? true) ? clipCards.length : 0}
              onOpenClips={() => navigate('clips')}
              tree={data.tree}
              assetUrls={assetUrls}
              onNeedAssets={ensureAssets}
              title={title}
              scopeLabel={scopeLabel}
              onClearScope={() => { setFilterScope(null); setFilterCardIds(null); setFilterTags(null); setFilterFavoriteOnly(false); setFilterReviewOnly(false) }}
              onOpen={setDetailCard}
              onToggleFavorite={toggleFavorite}
              onToggleReview={toggleMemory}
              onEdit={(c) => { setEditingCard(c); setDetailCard(null); navigate('editor') }}
              onDelete={async (c) => {
                try {
                  await deleteCard(storage, vaultPath, c.id, userId, deviceId)
                  if (c.type === 'recite') await dropClipProgressOfCard(storage, vaultPath, userId, deviceId, c.id)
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
            </>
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
              onLookupWord={lookupForEditor}
              orderInfo={editingOrder}
              onMoveToPosition={moveCardToPosition}
            />
          )}
          {view === 'review' && (
            <ReviewView
              key={reviewKey}
              queue={reviewQueue}
              assetUrls={assetUrls}
              onNeedAssets={ensureAssets}
              onRate={rateCard}
              onExit={goBack}
              onEdit={(c) => { setEditingCard(c); navigate('editor') }}
              onOpenDetail={setDetailCard}
              memoryMode={studyNode !== null}
              optionForCard={optionForCard}
              autoSwap={data.settings.autoSwap}
              quiz={data.settings.quiz}
              quizPool={quizPool}
              fun={data.settings.fun}
              todayCards={progress.todayCards}
              streak={progress.streak}
              todayCardIds={progress.todayIds}
              onPractice={() => startMemoryPractice(studyNode)}
              emptyNote={
                studyNode
                  ? `「${data.tree.nodes.find((n) => n.id === studyNode)?.name ?? '该分区'}」今天的学习任务已经完成了。`
                  : '今天的学习任务已经全部完成了。'
              }
            />
          )}
          {view === 'quick' && (
            <QuickReviewView cards={quickCards} assetUrls={assetUrls} onNeedAssets={ensureAssets} onExit={goBack} restore={quickRestore} autoSwap={data.settings.autoSwap} quickMode={quickMode} quiz={data.settings.quiz} />
          )}
          {view === 'clips' && (
            <ClipPracticeView
              cards={clipCards}
              progress={clipProgress}
              setting={data.settings.clips}
              optionForCard={optionForCard}
              onSave={saveClipEntries}
              onExit={goBack}
            />
          )}
          {view === 'ai' && (
            <AICardsPanel
              tree={data.tree}
              cards={data.cards}
              noteTypes={data.noteTypes.types}
              aiSetting={data.settings.ai ?? DEFAULT_AI}
              defaultNode={selectedNode}
              onSaveSetting={(s) => { void saveAISetting(s) }}
              onImport={importAiDrafts}
              onOpenSettings={() => setSettingsOpen(true)}
              onClose={() => goBack()}
            />
          )}
          {view === 'mobile' && (
            <MobileCapture
              tree={data.tree}
              noteTypes={data.noteTypes}
              lastPartition={localStorage.getItem('hc:lastPartition')}
              onSave={saveMobileCard}
              onAddChild={addChild}
              onSwitchEditor={switchMobileToEditor}
              onUploadImage={uploadImage}
              onOpenImport={() => setImportOpen(true)}
              onFetchAudio={async (w) => (await lookupForEditor(w))?.audioPath ?? null}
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
      {importOpen && data && (
        <WordImportPanel
          tree={data.tree}
          defaultPartition={selectedNode}
          onClose={() => setImportOpen(false)}
          onImport={importWords}
        />
      )}
      {optionsNode && data && (
        <DeckOptionsPanel
          node={optionsNode}
          tree={data.tree}
          deckState={deckState}
          shared={deckDefaults}
          onClose={() => setOptionsNode(null)}
          onSetPreset={doSetPreset}
          onClearPreset={doClearPreset}
          onSavePreset={doSavePreset}
          onMakeSharedDefault={doMakeSharedDefault}
          onSetSharedDefault={doSetSharedDefault}
          onSetDeckLimits={doSetDeckLimits}
          onSetTodayLimits={doSetTodayLimits}
          onTogglePause={doTogglePause}
          onToggleSubscribe={doToggleSubscribe}
          onFillAudio={fillWordAudio}
          onClearToday={clearTodayRecord}
          onResetProgress={resetDeckProgress}
          subEffective={Boolean(subStates[optionsNode.id]?.effective)}
        />
      )}
      {syncOpen && vaultPath && (
        <SyncPanel
          onClose={() => setSyncOpen(false)}
          onSynced={() => { void reload(vaultPath); notify('同步后已刷新知识库') }}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          settings={data.settings}
          logs={logs}
          cards={data.cards}
          onSaveSettings={saveSettingsNow}
          onClose={() => setSettingsOpen(false)}
          userName={users.find((u) => u.id === userId)?.name}
          vaultPath={vaultPath ?? undefined}
          isAndroid={IS_ANDROID}
          version={APP_VERSION}
          deviceId={deviceId}
          deviceLabel={deviceLabel}
          devices={devices}
          onRenameDevice={(l) => { void doRenameDevice(l) }}
          update={updateStatus}
          updateChecking={updateChecking}
          updateInstalling={updateInstalling}
          updateMsg={updateMsg}
          onCheckUpdate={() => { void runCheckUpdate(false) }}
          onInstallUpdate={() => { void doInstallUpdate() }}
          onOpenTutorial={() => { setSettingsOpen(false); setTourOpen(true) }}
          onOpenUsers={() => { setSettingsOpen(false); setUserOpen(true) }}
          onOpenSync={() => { setSettingsOpen(false); setSyncOpen(true) }}
          onOpenPack={() => { setSettingsOpen(false); setPackOpen(true) }}
          onReload={() => {
            void reload(vaultPath).then(() => notify('知识库已重新加载'))
          }}
          onCopyPath={() => {
            void (async () => {
              try { await navigator.clipboard.writeText(vaultPath ?? ''); notify('已复制知识库路径') } catch { notify(vaultPath ?? '') }
            })()
          }}
        />
      )}
      <Tutorial
        open={tourOpen}
        steps={tourSteps()}
        onClose={closeTour}
        onNeedView={(v) => { viewStack.current = []; setView(v) }}
      />
      {packOpen && vaultPath && (
        <PackDialog
          tree={data.tree}
          cards={data.cards}
          noteTypes={data.noteTypes}
          selectedNode={selectedNode}
          storage={storage}
          root={vaultPath}
          userId={userId}
          deviceId={deviceId}
          deckState={deckState}
          deckDefaults={deckDefaults}
          onClose={() => setPackOpen(false)}
          onImported={() => { void reload(vaultPath); notify('导入完成，知识库已刷新') }}
          onOpenAnki={() => { setPackOpen(false); setAnkiOpen(true) }}
        />
      )}
      {ankiOpen && vaultPath && data && (
        <AnkiImportDialog
          tree={data.tree}
          cards={data.cards}
          noteTypes={data.noteTypes.types}
          storage={storage}
          root={vaultPath}
          userId={userId}
          deviceId={deviceId}
          deckState={deckState}
          deckDefaults={deckDefaults}
          ankiSetting={data.settings.anki ?? DEFAULT_ANKI_SETTING}
          defaultNode={selectedNode}
          onSaveSetting={(s) => { void saveSettingsNow({ ...data.settings, anki: s }) }}
          onClose={() => setAnkiOpen(false)}
          onImported={() => { void reload(vaultPath); notify('Anki 导入完成，知识库已刷新') }}
        />
      )}
      {progressOpen && (
        <ProgressPanel
          logs={logs}
          cards={data.cards}
          fun={data.settings.fun ?? { enabled: true, dailyGoal: 20, celebrate: true }}
          onChangeFun={(f) => { void saveFunNow(f) }}
          onClose={() => setProgressOpen(false)}
        />
      )}
      {detailCard && (
        <CardDetail
          card={detailCard}
          noteType={data.noteTypes.types.find((t) => t.id === detailCard.type)}
          assetUrls={assetUrls}
          logs={logs}
          devices={devices}
          memoryMode={view === 'memory'}
          onToggleFavorite={toggleFavorite}
          onToggleReview={toggleMemory}
          onForget={forgetCard}
          onReschedule={rescheduleCard}
          onEdit={(c) => { setEditingCard(c); setDetailCard(null); navigate('editor') }}
          onClose={() => setDetailCard(null)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
