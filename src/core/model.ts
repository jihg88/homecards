// HomeCards 数据模型（严格按交接指引 §3 实现，文件即数据）

export type Rating = 'pass' | 'uncertain' | 'sure' | 'mastered'

export interface TreeNode {
  id: string
  parent: string | null
  name: string
  order: number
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
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  favoriteSyncsReview: true,
  dailyNewLimit: 20,
  confirmClearFilter: true,
  imageMaxEdge: 720,
  uiFontSize: 0,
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
