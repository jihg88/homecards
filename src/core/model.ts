// HomeCards 数据模型（严格按交接指引 §3 实现，文件即数据）

export type Rating = 'pass' | 'uncertain' | 'sure' | 'mastered'

export interface TreeNode {
  id: string
  parent: string | null
  name: string
  order: number
}

/**
 * 学习方案（选项组），参考 Anki 牌组选项。
 * 说明：本软件的规则是「方案只作用于该分区直属卡片，子分区各自独立」，
 * 未绑定方案的分区自动继承最近的祖先方案。
 */
export interface DeckOption {
  id: string
  name: string
  dailyNew: number              // 每日新卡片上限（张/天）
  dailyReview: number           // 每日复习上限（张/天）
  learningSteps: number[]       // 初学间隔（分钟），如 [1, 10]
  graduatingInterval: number    // 「毕业」卡片再现间隔（天）
  easyInterval: number          // 「简单」卡片再现间隔（天）
  lapseInterval: number         // 遗忘后重学间隔（分钟）
  minimumInterval: number       // 最小间隔（天）
  maximumInterval: number       // 最大间隔（天）
  startingEase: number          // 初始简单度
  easyBonus: number             // 「简单」间隔系数
  hardFactor: number            // 「困难」间隔系数
  newCardOrder: 'deck' | 'random'          // 新卡抽取顺序
  reviewOrder: 'due' | 'random'            // 复习排列顺序
  newReviewMix: 'mixed' | 'newFirst' | 'reviewFirst' // 学新/复习先后
  leechThreshold: number        // 记忆难点阈值（遗忘次数）
  leechAction: 'tag' | 'suspend' // 记忆难点处理
  shareChildren?: boolean       // 与子分区共用每日上限（Anki 子牌组共用逻辑）
  paused?: boolean              // 该分区计划是否暂停
}

export const DEFAULT_DECK_OPTIONS: DeckOption[] = [
  {
    id: 'opt-word', name: '单词短语（每日30，短促频繁）',
    dailyNew: 30, dailyReview: 200,
    learningSteps: [1, 10], graduatingInterval: 1, easyInterval: 4,
    lapseInterval: 10, minimumInterval: 1, maximumInterval: 365,
    startingEase: 2.5, easyBonus: 1.3, hardFactor: 1.2,
    newCardOrder: 'deck', reviewOrder: 'due', newReviewMix: 'mixed',
    leechThreshold: 8, leechAction: 'tag',
  },
  {
    id: 'opt-note', name: '知识随记（每日5，长周期）',
    dailyNew: 5, dailyReview: 30,
    learningSteps: [10, 60], graduatingInterval: 3, easyInterval: 7,
    lapseInterval: 30, minimumInterval: 1, maximumInterval: 3650,
    startingEase: 2.5, easyBonus: 1.3, hardFactor: 1.2,
    newCardOrder: 'deck', reviewOrder: 'due', newReviewMix: 'mixed',
    leechThreshold: 8, leechAction: 'tag',
  },
  {
    id: 'opt-drill', name: '题目整理（每日10，反复刷题）',
    dailyNew: 10, dailyReview: 50,
    learningSteps: [1, 10], graduatingInterval: 1, easyInterval: 4,
    lapseInterval: 10, minimumInterval: 1, maximumInterval: 365,
    startingEase: 2.5, easyBonus: 1.3, hardFactor: 1.2,
    newCardOrder: 'deck', reviewOrder: 'due', newReviewMix: 'mixed',
    leechThreshold: 8, leechAction: 'tag',
  },
]

export function defaultDeckOption(): DeckOption {
  return {
    id: 'opt-default', name: '默认（每日20）',
    dailyNew: 20, dailyReview: 200,
    learningSteps: [1, 10], graduatingInterval: 1, easyInterval: 4,
    lapseInterval: 10, minimumInterval: 1, maximumInterval: 365,
    startingEase: 2.5, easyBonus: 1.3, hardFactor: 1.2,
    newCardOrder: 'deck', reviewOrder: 'due', newReviewMix: 'mixed',
    leechThreshold: 8, leechAction: 'tag',
  }
}

export interface Tree {
  version: number
  nodes: TreeNode[]
}

export interface Sched {
  ease: number
  interval: number
  due: string // YYYY-MM-DD
  reps: number
  lapses: number
  lastReviewed: string | null
  learningStep?: number   // 新学阶段当前步骤索引；>=steps.length 表示已毕业
}

export interface Card {
  id: string
  type: string
  partition: string | null
  favorite: boolean
  inReview: boolean // 是否加入背诵牌组（与收藏独立）
  front: string
  back: string
  remark: string
  images: string[]
  tags?: string[] // 多标签，便于检索与筛选
  doodleMasks?: Record<string, string> // 图片路径 -> 涂鸦遮罩图片路径（涂鸦挖空牌型）
  transform?: CardTransform // 复习时的特殊显示变形
  sched: Sched
  order?: number        // 分区内手动排序序号（越小越前）
  created?: string      // 创建时间；旧卡缺失时用 updated 兜底
  updated: string
  updatedBy: string
}

/** 复习时的显示变形：新学时正常显示；复习点击"显示背面"后恢复 */
export interface CardTransform {
  imageQuiz?: boolean // 正面只显示图片（文字隐藏），背面恢复
  swap?: boolean      // 正反面交换显示
  maskText?: string   // 正面把该文字用下划线占位，背面恢复
  audio?: string      // 附加音频资源路径，复习时自动播放
}

export interface NoteType {
  id: string
  name: string
  fields: string[]
  doodle?: boolean // 涂鸦挖空型：编辑时可为图片绘制遮挡层
  word?: boolean   // 英语单词/短语：可自动查询音标与发音
}

export interface NoteTypes {
  types: NoteType[]
}

/** 复习时自动正反交换：新学分正常显示，复习若干次后按概率随机交换 */
export interface AutoSwapSetting {
  enabled: boolean
  afterReviews: number   // 复习次数达到该值后开始随机（0 = 从第一次复习起）
  percent: number        // 交换概率 0-100
  typeIds: string[]      // 生效牌型；留空 = 除挖空/背诵外的全部牌型
}

export const DEFAULT_AUTO_SWAP: AutoSwapSetting = {
  enabled: true,
  afterReviews: 3,
  percent: 50,
  typeIds: ['word'],
}

/**
 * 趣味化与打卡（0.5.3）。总开关关掉后：完成页不播庆祝动画、不显示连击，
 * 界面回到简洁模式；打卡数据仍然记录（只影响展示，不影响统计）。
 */
export interface FunSetting {
  enabled: boolean        // 趣味化总开关（家长可关）
  dailyGoal: number       // 每日目标（张/天），0 = 不显示目标环
  celebrate: boolean      // 完成一轮时播庆祝动画
}

export const DEFAULT_FUN: FunSetting = { enabled: true, dailyGoal: 20, celebrate: true }

/**
 * AI 制卡台（0.5.5）。只存"怎么连模型"，不存任何正文。
 * 默认走本机 Ollama：零费用、零上传；baseUrl 也能填局域网里另一台机器（比如小主机的 Ollama）。
 * apiKey 会写进 vault 的 settings.json —— 它跟 Syncthing 同步，介意的话把云端模型留空、只用本地。
 */
export type AiProvider = 'ollama' | 'openai'

export interface AISetting {
  enabled: boolean
  provider: AiProvider
  /** ollama: http://127.0.0.1:11434；openai 兼容: https://api.xxx.com/v1 */
  baseUrl: string
  model: string          // 空 = 用 Ollama 第一个可用模型
  apiKey: string
  temperature: number
  chunkChars: number     // 每块送入模型的字数上限
  timeoutSec: number     // 单次请求超时（本地 7B 慢，默认给足）
}

export const DEFAULT_AI: AISetting = {
  enabled: true,
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: '',
  apiKey: '',
  temperature: 0.2,
  chunkChars: 1600,
  timeoutSec: 120,
}

/**
 * Anki 导入（0.6.0）：只存「怎么连本机 Anki」，不存任何牌组数据。
 * AnkiConnect 只在本机跑，所以默认就 127.0.0.1:8765；apiKey 留空 = AnkiConnect 默认配置。
 */
export interface AnkiSetting {
  baseUrl: string
  apiKey: string
}

export const DEFAULT_ANKI_SETTING: AnkiSetting = {
  baseUrl: 'http://127.0.0.1:8765',
  apiKey: '',
}

/**
 * 片段练习（0.6.1）：全文背诵卡按句切成片段，出「补下句 / 补上句」的选择题。
 * 每句是独立的统计键（`cardId#序号`），进度只记在个人目录里，不改原卡的 sched。
 */
export interface ClipSetting {
  enabled: boolean
  direction: 'both' | 'next' | 'prev'   // 两种交替 / 只补下句 / 只补上句
  seconds: number         // 每题限时秒数，0 = 不限时
  sessionLimit: number      // 每轮最多练多少句
  perDeck: number         // 同一首每轮最多练几句
}

export const DEFAULT_CLIPS: ClipSetting = {
  enabled: true, direction: 'both', seconds: 12, sessionLimit: 30, perDeck: 6,
}

export interface Settings {
  version: number
  favoriteSyncsReview: boolean // 收藏时自动加入背诵牌组
  dailyNewLimit: number        // 常规复习每天随机新学上限
  confirmClearFilter: boolean  // 用分区跳转清除高级筛选时弹窗确认
  imageMaxEdge: number         // 图片压缩最长边；0 = 不压缩原图
  uiFontSize: number           // 应用字体大小；0 = 跟随默认（桌面14/手机16）
  defaultView: 'browse' | 'memory'  // 默认主页：预览 / 记忆
  autoSwap: AutoSwapSetting    // 复习时自动交换正反
  quiz?: QuizSetting           // 单词类快测模式（限时选择题/拼写）
  fun?: FunSetting             // 打卡与趣味化
  ai?: AISetting               // AI 制卡台的模型连接（0.5.5）
  anki?: AnkiSetting           // 从本机 Anki 导入的连接（0.6.0）
  clips?: ClipSetting           // 古诗词片段练习（0.6.1）
  tutorial?: TutorialSetting    // 分步教程的完成记录（0.6.2）
}

/** 教程进度：seen = 看完（或跳过）时的版本号；升级后版本不同就问一次要不要再看 */
export interface TutorialSetting {
  seen?: string
}

/**
 * 临时学习可选方式（会话级，只作用于本次临时复习的单词/短语卡）。
 * flashcard=原样闪卡；flashcard-swap=强制正反交换；
 * quiz-en2cn / quiz-cn2en / quiz-spell=限时快测三种题型；random=每张卡随机选一种。
 */
export type QuickMode = 'flashcard' | 'flashcard-swap' | 'quiz-en2cn' | 'quiz-cn2en' | 'quiz-spell' | 'random'

export const QUICK_MODE_LABELS: Record<QuickMode, string> = {
  flashcard: '闪卡',
  'flashcard-swap': '闪卡 · 交换正反',
  'quiz-en2cn': '快测 · 看英选中',
  'quiz-cn2en': '快测 · 看中选英',
  'quiz-spell': '快测 · 拼写',
  random: '随机',
}

/** 单词短语类卡片的快测设置：接管新学阶段，毕业后回闪卡；复习答错自动降级回快测 */
export interface QuizSetting {
  /** mixed=新学快测/复习闪卡；flashcard=全闪卡（关闭快测）；quiz=单词卡全部快测 */
  mode: 'mixed' | 'flashcard' | 'quiz'
  newSeconds: number      // 新学限时秒数，0 = 不限时
  reviewSeconds: number   // 复习限时秒数，0 = 不限时
  passTarget: number      // 新学累计答对几次毕业（默认 4：英中×2 + 中英×2）
  enToCn: boolean         // 看英文选中文
  cnToEn: boolean         // 看中文选英文（与上一项可同时开，交替出现）
  spelling: boolean       // 拼写输入（看英文/音标写单词）
}

export const DEFAULT_QUIZ: QuizSetting = {
  mode: 'mixed', newSeconds: 10, reviewSeconds: 5, passTarget: 4,
  enToCn: true, cnToEn: true, spelling: false,
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  favoriteSyncsReview: true,
  dailyNewLimit: 20,
  confirmClearFilter: true,
  imageMaxEdge: 720,
  uiFontSize: 0,
  defaultView: 'browse',
  autoSwap: DEFAULT_AUTO_SWAP,
  quiz: DEFAULT_QUIZ,
  fun: DEFAULT_FUN,
  ai: DEFAULT_AI,
  anki: DEFAULT_ANKI_SETTING,
  clips: DEFAULT_CLIPS,
  // 注意：不写 tutorial —— 缺省就是「没看过」，首次安装靠它触发自动教程
}

export interface ReviewLog {
  card: string
  at: string
  rating: Rating
  interval: number
  due: string
}

export const FIELD_LABELS: Record<string, string> = {
  front: '正面',
  back: '背面',
  remark: '备注',
}

export const RATING_LABELS: Record<Rating, string> = {
  pass: '忘记',
  uncertain: '困难',
  sure: '良好',
  mastered: '简单',
}

export function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() + days)
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
}

export function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`
}

export function defaultSched(today = todayStr()): Sched {
  return { ease: 2.5, interval: 0, due: today, reps: 0, lapses: 0, lastReviewed: null }
}

export function makeCard(type: string, partition: string | null, deviceId: string): Card {
  return {
    id: uid('c'),
    type,
    partition,
    favorite: false,
    inReview: false,
    front: '',
    back: '',
    remark: '',
    images: [],
    tags: [],
    sched: defaultSched(),
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    updatedBy: deviceId,
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
