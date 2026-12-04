// HomeCards 数据模型（严格按交接指引 §3 实现，文件即数据）

export type Rating = 'pass' | 'uncertain' | 'sure' | 'mastered'

export interface TreeNode {
  id: string
  parent: string | null
  name: string
  order: number
}

/** 牌组选项组（类似 Anki 的 Options Group） */
export interface DeckOption {
  id: string
  name: string
  dailyNew: number          // 每日新学上限
  learningSteps: number[]   // 新学步骤（分钟），如 [1, 6, 10]
  graduateInterval: number  // 新学毕业后的天数
  reviewIntervals: [number, number, number, number] // 复习时 过/不确定/确定/掌握 的天数
  paused?: boolean          // 该分区计划是否暂停
}

export const DEFAULT_DECK_OPTIONS: DeckOption[] = [
  {
    id: 'opt-word', name: '单词短语（每日25，快节奏）', dailyNew: 25,
    learningSteps: [1, 6, 10], graduateInterval: 4,
    reviewIntervals: [1, 3, 5, 7],
  },
  {
    id: 'opt-normal', name: '常规知识（每日10）', dailyNew: 10,
    learningSteps: [5, 20], graduateInterval: 1,
    reviewIntervals: [2, 3, 5, 8],
  },
  {
    id: 'opt-deep', name: '理解/繁杂（每日2，长周期）', dailyNew: 2,
    learningSteps: [10, 60], graduateInterval: 3,
    reviewIntervals: [3, 5, 10, 21],
  },
]

export function defaultDeckOption(): DeckOption {
  return {
    id: 'opt-default', name: '默认（每日20）', dailyNew: 20,
    learningSteps: [1, 10], graduateInterval: 4,
    reviewIntervals: [1, 3, 5, 7],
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
}

export interface NoteTypes {
  types: NoteType[]
}

export interface Settings {
  version: number
  favoriteSyncsReview: boolean // 收藏时自动加入背诵牌组
  dailyNewLimit: number        // 常规复习每天随机新学上限
  confirmClearFilter: boolean  // 用分区跳转清除高级筛选时弹窗确认
  imageMaxEdge: number         // 图片压缩最长边；0 = 不压缩原图
  uiFontSize: number           // 应用字体大小；0 = 跟随默认（桌面14/手机16）
  defaultView: 'browse' | 'memory'  // 默认主页：预览 / 记忆
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  favoriteSyncsReview: true,
  dailyNewLimit: 20,
  confirmClearFilter: true,
  imageMaxEdge: 720,
  uiFontSize: 0,
  defaultView: 'browse',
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
  pass: '过',
  uncertain: '不确定',
  sure: '确定',
  mastered: '已掌握',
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
    updated: new Date().toISOString(),
    updatedBy: deviceId,
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
