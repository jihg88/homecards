import { useEffect, useLayoutEffect, useState } from 'react'

/**
 * 分步引导（0.6.2）
 *
 * 只做「指出这个按钮是干什么的」，不劫持真实点击：整屏铺一层暗色蒙版，
 * 目标元素用 box-shadow 挖一个洞高亮出来，旁边浮一张说明卡。
 * 手机上找不到目标（比如分区树藏在抽屉里）就退化成居中卡片，文案照旧可读。
 */

export type TourStep = {
  title: string
  body: string
  /** 要高亮的目标元素选择器（data-tour="xxx"）；缺省则居中显示 */
  target?: string
  /** 到这一步自动切到哪个视图（'browse' | 'memory'），由调用方执行 */
  view?: 'browse' | 'memory'
}

interface Props {
  open: boolean
  steps: TourStep[]
  onClose: (finished: boolean) => void
  /** 切视图（记忆模式的那几步需要） */
  onNeedView?: (v: 'browse' | 'memory') => void
  /** 更新后询问模式的标题替换 */
  title?: string
}

interface Spot { top: number; left: number; width: number; height: number }

const PAD = 6

export default function Tutorial({ open, steps, onClose, onNeedView, title }: Props) {
  const [i, setI] = useState(0)
  const [spot, setSpot] = useState<Spot | null>(null)
  const step = steps[Math.min(i, steps.length - 1)]

  // 每次打开都从头讲
  useEffect(() => { if (open) setI(0) }, [open])

  // 到某一步就切到对应视图，等 DOM 落位后再量位置
  useEffect(() => {
    if (!open || !step?.view) return
    onNeedView?.(step.view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, i])

  useLayoutEffect(() => {
    if (!open || !step) return
    let alive = true
    const measure = () => {
      if (!alive) return
      if (!step.target) { setSpot(null); return }
      const el = document.querySelector(step.target) as HTMLElement | null
      if (!el) { setSpot(null); return }
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) { setSpot(null); return }
      setSpot({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 })
    }
    // 视图切换后元素可能要晚一帧才出现
    const t1 = window.setTimeout(measure, 60)
    const t2 = window.setTimeout(measure, 260)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      alive = false
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, i, step])

  if (!open || !step) return null

  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400
  const cardW = Math.min(360, vw - 28)
  // 目标在屏幕下半 → 说明卡放上方；否则放下方
  const below = !spot || spot.top + spot.height / 2 < vh / 2
  const cardTop = spot
    ? (below ? Math.min(spot.top + spot.height + 14, vh - 210) : Math.max(14, spot.top - 14 - 190))
    : Math.max(24, vh / 2 - 150)

  const last = i >= steps.length - 1

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-label="使用教程">
      {/* 蒙版：点它不前进也不退出，避免误触跳过 */}
      <div className="tour-mask" />
      {spot && (
        <div
          className="tour-spot"
          style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }}
        />
      )}
      <div className="tour-card" style={{ top: cardTop, width: cardW }}>
        <div className="tour-head">
          <span className="tour-step">{title ? title : `第 ${i + 1} / ${steps.length} 步`}</span>
          <div className="spacer" />
          <button className="tour-skip" onClick={() => onClose(false)}>跳过</button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-dots">
          {steps.map((_, n) => <i key={n} className={n === i ? 'on' : n < i ? 'past' : ''} />)}
        </div>
        <div className="tour-actions">
          {i > 0 && <button className="btn sm" onClick={() => setI((v) => Math.max(0, v - 1))}>上一步</button>}
          <div className="spacer" />
          <button className="btn primary sm" onClick={() => (last ? onClose(true) : setI((v) => v + 1))}>
            {last ? '开始使用' : '下一步'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 教程步骤文案：手机端为主，桌面端通用 */
export function tourSteps(): TourStep[] {
  return [
    {
      title: '这是一款「自己制卡、按计划复习」的记忆软件',
      body: '卡片存在你自己的知识库里（`vault` 目录），手机和电脑靠 Syncthing 点对点同步，不经过任何服务器。下面用 8 步带你把主线走一遍。',
    },
    {
      title: '① 预览模式 / 记忆模式',
      body: '右上角这个按钮切模式。预览模式用来浏览、制卡、整理分区；记忆模式只干一件事——按今天该学的量抽卡复习。日常使用基本就在记忆模式里。',
      target: '[data-tour="mode"]',
      view: 'browse',
    },
    {
      title: '② 制卡：先选牌型',
      body: '点「＋ 制卡」。单词/短语会走快测（选择题、听写）；普通问答是标准正反卡；「挖空」用 {{答案}} 标；「全文背诵」贴整段古诗文，一行一句。',
      target: '[data-tour="newcard"]',
      view: 'browse',
    },
    {
      title: '③ 分区：卡片按科目归类',
      body: '左侧是分区树（手机上点左上角 ☰ 展开）。同一个分区里的卡共享一套学习方案。新建分区后记得点铃铛 🔔 订阅，订阅了才会进记忆模式。',
      target: '[data-tour="tree-btn"]',
      view: 'browse',
    },
    {
      title: '④ 每日上限：决定今天学多少',
      body: '在记忆模式里点分区右边的 ⚙，可以绑定学习方案（每日新卡数 / 复习上限 / 新卡与复习比例）。想临时少练一点，用「仅限今日」。',
      target: '[data-tour="memory-start"]',
      view: 'memory',
    },
    {
      title: '⑤ 开始学习',
      body: '点「⚡ 开始」按当天额度抽卡。学完会显示「今日已完成」——这时候再点也不会把整个分区重新复习一遍；想多练请点「加练一轮」，那是不受上限的。',
      target: '[data-tour="memory-start"]',
      view: 'memory',
    },
    {
      title: '⑥ 复习页怎么用',
      body: '闪卡：先看正面，点「显示背面」（或按空格、上滑），再按记得的程度选「忘记 / 困难 / 良好 / 简单」——选哪个直接决定下次什么时候再见。单词新卡会先用选择题或听写帮你在短时间内过 3~4 轮。',
    },
    {
      title: '⑦ 设置里还有这些',
      body: '⚙ 设置：单词快测（含听写）、自动交换正反、古诗词片段练习、AI 制卡、从 Anki 导入、清除今日记录、更新安装包。🏅 足迹：打卡日历和目标环。',
      target: '[data-tour="settings"]',
      view: 'browse',
    },
    {
      title: '⑧ 换设备 / 换手机',
      body: '知识库是同一个文件夹，用 Syncthing 同步即可，不用导出导入。电脑上导入 Anki 牌组后，手机同步完就能直接学。安装包放在知识库的 `updates/` 里，手机上也能直接更新。',
      target: '[data-tour="settings"]',
      view: 'browse',
    },
  ]
}
