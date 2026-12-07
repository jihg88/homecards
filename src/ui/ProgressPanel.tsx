import { useMemo } from 'react'
import type { Card, FunSetting, ReviewLog } from '../core/model'
import { todayStr } from '../core/model'
import { badgesOf, calendarCells, dailyStats, goalPercent, streakInfo } from '../core/progress'

interface Props {
  logs: ReviewLog[]
  cards: Card[]
  fun: FunSetting
  onChangeFun: (f: FunSetting) => void
  onClose: () => void
}

/** 今日目标环：纯 SVG，不依赖图表库；goal=0 时只显示张数 */
export function GoalRing({ value, goal, size = 128 }: { value: number; goal: number; size?: number }) {
  const pct = goalPercent(value, goal)
  const r = (size - 16) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="goal-ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" />
        {pct > 0 && (
          <circle
            cx={size / 2} cy={size / 2} r={r} className="ring-fg"
            strokeDasharray={`${(c * pct) / 100} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <div className="goal-ring-text">
        <b>{value}</b>
        <span>{goal > 0 ? `/ ${goal} 张` : '张'}</span>
      </div>
    </div>
  )
}

function levelOf(n: number): string {
  if (n <= 0) return 'lv0'
  if (n < 10) return 'lv1'
  if (n < 25) return 'lv2'
  if (n < 50) return 'lv3'
  return 'lv4'
}

export default function ProgressPanel({ logs, cards, fun, onChangeFun, onClose }: Props) {
  const today = todayStr()
  const daily = useMemo(() => dailyStats(logs), [logs])
  const streak = useMemo(() => streakInfo(daily, today), [daily, today])
  const cells = useMemo(() => calendarCells(daily, today, 8), [daily, today])
  const badges = useMemo(() => badgesOf(streak, daily), [streak, daily])
  const learnedCards = useMemo(() => cards.filter((c) => c.sched.reps > 0).length, [cards])
  const got = badges.filter((b) => b.got).length

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal progress-modal">
        <div className="modal-head">
          <span>🏅 学习足迹</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="progress-hero">
            <GoalRing value={streak.todayCards} goal={fun.dailyGoal} />
            <div className="progress-kpis">
              <div><b>{streak.current}</b><span>连续打卡</span></div>
              <div><b>{streak.best}</b><span>最长连续</span></div>
              <div><b>{streak.totalCards}</b><span>累计张数</span></div>
              <div><b>{learnedCards}</b><span>库内已学</span></div>
            </div>
          </div>

          <div className="field-label">最近 8 周</div>
          <div className="cal-wrap">
            <div className="cal-weekdays">
              {['一', '二', '三', '四', '五', '六', '日'].map((d) => <span key={d}>{d}</span>)}
            </div>
            <div className="cal-grid">
              {cells.map((c) => (
                <div
                  key={c.date}
                  className={`cal-cell ${levelOf(c.cards)} ${c.isToday ? 'today' : ''} ${c.future ? 'future' : ''}`}
                  title={c.future ? c.date : `${c.date} · ${c.cards} 张`}
                />
              ))}
            </div>
            <div className="cal-legend">
              <span>少</span>
              <i className="cal-cell lv0" /><i className="cal-cell lv1" /><i className="cal-cell lv2" /><i className="cal-cell lv3" /><i className="cal-cell lv4" />
              <span>多</span>
              <div className="spacer" />
              <span className="hint">有记录 {streak.activeDays} 天</span>
            </div>
          </div>

          <div className="field-label">徽章 {got > 0 ? `（${got}/${badges.length}）` : ''}</div>
          <div className="badge-grid">
            {badges.map((b) => (
              <div key={b.id} className={`badge ${b.got ? 'got' : 'locked'}`} title={b.desc}>
                <span className="badge-mark">{b.mark}</span>
                <span className="badge-name">{b.name}</span>
              </div>
            ))}
          </div>

          <div className="field-label">趣味化设置</div>
          <div className="settings-row">
            <div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={fun.enabled}
                  onChange={(e) => onChangeFun({ ...fun, enabled: e.target.checked })}
                />
                开启打卡与庆祝动画
              </label>
              <div className="desc">关掉后回到简洁模式：完成页不播纸屑、不显示连击，打卡数据仍会记录。</div>
            </div>
          </div>
          <div className="settings-row">
            <div>
              <label className="checkbox">每日目标（张，0 = 不显示目标环）</label>
              <div className="desc">按「当天学过的不同卡片数」计算，同一张卡一轮里反复出现只算 1 张。</div>
              <input
                type="number" min="0" max="500" value={fun.dailyGoal}
                onChange={(e) => onChangeFun({ ...fun, dailyGoal: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })}
                style={{ padding: 6, width: 90, marginTop: 6 }}
              />
            </div>
          </div>
          <div className="settings-row">
            <div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={fun.celebrate}
                  onChange={(e) => onChangeFun({ ...fun, celebrate: e.target.checked })}
                />
                完成一轮时播庆祝动画
              </label>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="hint">数据来自复习记录，按账户独立统计，换设备/重装都不会丢。</span>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose}>关闭</button>
        </div>
      </div>
    </div>
  )
}
