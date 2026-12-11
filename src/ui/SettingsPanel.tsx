import { useMemo, useState } from 'react'
import type { Card, ReviewLog, Settings } from '../core/model'
import { DEFAULT_AI, DEFAULT_CLIPS, DEFAULT_QUIZ, RATING_LABELS, todayStr } from '../core/model'
import type { AISetting } from '../core/model'
import { testConnection } from '../core/llm'
import type { UpdateStatus } from '../storage/updates'
import UpdateCard from './UpdateCard'
import type { DeviceInfo } from '../storage/devices'

interface Props {
  settings: Settings
  logs: ReviewLog[]
  cards: Card[]
  onSaveSettings: (s: Settings) => void
  onClose: () => void
  userName?: string
  vaultPath?: string
  isAndroid?: boolean
  onOpenUsers?: () => void
  onOpenSync?: () => void
  onOpenPack?: () => void
  onCopyPath?: () => void
  /** 手动重新读取知识库（同步完成后若界面没刷新，用它） */
  onReload?: () => void
  /** 当前 App 版本（显示在最下面，方便判断装的是哪一版） */
  version?: string
  /** 本机设备 id / 显示名 / 已登记的设备（用于「最后修改」显示成 neo7 这种名字） */
  deviceId?: string
  deviceLabel?: string
  devices?: Record<string, DeviceInfo>
  onRenameDevice?: (label: string) => void
  /** 局域网更新分发（0.5.6）：知识库 updates/ 里的新版本 */
  update?: UpdateStatus | null
  updateChecking?: boolean
  updateInstalling?: boolean
  updateMsg?: string
  onCheckUpdate?: () => void
  onInstallUpdate?: () => void
  /** 重新看一遍分步教程（0.6.2） */
  onOpenTutorial?: () => void
}

export default function SettingsPanel({
  settings, logs, cards, onSaveSettings, onClose,
  userName, vaultPath, isAndroid, onOpenUsers, onOpenSync, onOpenPack, onCopyPath, onReload, version = '—',
  deviceId, deviceLabel, devices, onRenameDevice,
  update, updateChecking, updateInstalling, updateMsg, onCheckUpdate, onInstallUpdate, onOpenTutorial,
}: Props) {
  const [tab, setTab] = useState<'settings' | 'stats'>('settings')
  const [draft, setDraft] = useState<Settings>({ ...settings })
  const [labelDraft, setLabelDraft] = useState(deviceLabel ?? '')
  const [aiTesting, setAiTesting] = useState(false)
  const [aiTest, setAiTest] = useState<{ ok: boolean; msg: string } | null>(null)

  /** 测试连接：用草稿里的参数直接探一次，不等「保存设置」 */
  const runAiTest = async () => {
    setAiTesting(true)
    setAiTest(null)
    try {
      const r = await testConnection(draft.ai ?? DEFAULT_AI)
      setAiTest({ ok: r.ok, msg: r.message })
      if (r.ok && r.models.length && !(r.models as string[]).includes(draft.ai?.model ?? '')) {
        setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), model: r.models[0] } })
      }
    } catch (e) {
      setAiTest({ ok: false, msg: e instanceof Error ? e.message : String(e) })
    } finally {
      setAiTesting(false)
    }
  }
  const others = Object.values(devices ?? {}).filter((d) => d.id !== deviceId)

  const stats = useMemo(() => {
    const today = todayStr()
    const todayLogs = logs.filter((l) => l.at.slice(0, 10) === today)
    const byRating: Record<string, number> = {}
    for (const l of logs) byRating[l.rating] = (byRating[l.rating] || 0) + 1
    const byCard: Record<string, number> = {}
    for (const l of logs) byCard[l.card] = (byCard[l.card] || 0) + 1
    const top = Object.entries(byCard)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, count]) => ({ id, count, front: cards.find((c) => c.id === id)?.front.replace(/<[^>]*>/g, '').slice(0, 30) ?? id }))
    return {
      total: logs.length,
      today: todayLogs.length,
      byRating,
      inReview: cards.filter((c) => c.inReview).length,
      newCards: cards.filter((c) => c.inReview && c.sched.reps === 0).length,
      top,
    }
  }, [logs, cards])

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <div className="modal-head">
          <span>设置与学习统计</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="tabs">
            <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>设置</button>
            <button className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>学习统计</button>
            {onOpenPack && <button onClick={onOpenPack}>📦 导入/导出</button>}
          </div>

          {tab === 'settings' ? (
            <>
              <div className="field-label" style={{ marginTop: 0 }}>账户与知识库</div>
              <div className="settings-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="desc" style={{ marginBottom: 2 }}>当前用户</div>
                  <b>{userName ?? '默认用户'}</b>
                  {vaultPath && (
                    <div className="desc" style={{ marginTop: 6, wordBreak: 'break-all' }}>{vaultPath}</div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {onOpenUsers && <button className="btn sm" onClick={onOpenUsers}>切换用户</button>}
                  {onOpenSync && <button className="btn sm" onClick={onOpenSync}>同步设置</button>}
                  {onReload && <button className="btn sm" onClick={onReload} title="重新读取知识库（同步后界面没更新时用）">🔄 重新加载</button>}
                  {onCopyPath && vaultPath && (
                    <button className="btn sm" onClick={onCopyPath}>复制路径</button>
                  )}
                </div>
              </div>
              {onCheckUpdate && onInstallUpdate && (
                <UpdateCard
                  version={version}
                  isAndroid={Boolean(isAndroid)}
                  status={update ?? null}
                  checking={Boolean(updateChecking)}
                  installing={Boolean(updateInstalling)}
                  msg={updateMsg}
                  onCheck={onCheckUpdate}
                  onInstall={onInstallUpdate}
                />
              )}
              <div className="settings-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="desc" style={{ marginBottom: 2 }}>本机设备名</div>
                  <div className="desc" style={{ marginBottom: 8 }}>
                    卡片详情里的「最后修改」显示的就是这个名字。改名只影响显示，不影响同步文件名 ——
                    把两台手机分别叫 neo7 / z9t，才分得清是谁改的。
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      value={labelDraft}
                      onChange={(e) => setLabelDraft(e.target.value)}
                      placeholder="例如 neo7"
                      style={{ padding: 6, width: 160 }}
                    />
                    {onRenameDevice && (
                      <button className="btn sm" disabled={!labelDraft.trim() || labelDraft.trim() === deviceLabel}
                        onClick={() => onRenameDevice(labelDraft)}>改名</button>
                    )}
                    <span className="desc">设备 id：{deviceId ?? '—'}</span>
                  </div>
                  {others.length > 0 && (
                    <div className="desc" style={{ marginTop: 8 }}>
                      已登记的其他设备：{others.map((d) => `${d.label}（${d.platform === 'android' ? '手机' : '电脑'}）`).join('、')}
                    </div>
                  )}
                </div>
              </div>
              {isAndroid && (
                <p className="hint" style={{ marginTop: 0 }}>
                  手机端知识库固定为 <code>/storage/emulated/0/HomeCards/vault</code>，Syncthing-Fork 里把共享文件夹路径填成这一串即可。页面顶部下拉也能触发同步。
                </p>
              )}
              {!isAndroid && (
                <>
                  <div className="field-label">键盘快捷键</div>
                  <div className="settings-row">
                    <div className="desc" style={{ lineHeight: 1.9 }}>
                      浏览：<b>Ctrl+N</b> 新建卡片 · <b>Ctrl+K</b> 搜索 · <b>Esc</b> 关闭当前面板<br />
                      复习：<b>空格</b> 显示背面 · <b>1/2/3/4</b> 遗忘/模糊/良好/简单 · <b>A</b> 发音 · <b>E</b> 编辑 · <b>Esc</b> 结束<br />
                      快测：<b>A~D</b> 选答案 · <b>Enter</b> 继续下一题
                    </div>
                  </div>
                </>
              )}
              <div className="field-label">学习与记忆</div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={draft.favoriteSyncsReview}
                      onChange={(e) => setDraft({ ...draft, favoriteSyncsReview: e.target.checked })}
                    />
                    一键收藏同步背诵
                  </label>
                  <div className="desc">启用后，点「加入收藏」会同时把卡片加入背诵牌组；关闭则收藏与背诵完全独立。</div>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={draft.confirmClearFilter}
                      onChange={(e) => setDraft({ ...draft, confirmClearFilter: e.target.checked })}
                    />
                    分区跳转前确认放弃筛选
                  </label>
                  <div className="desc">高级筛选生效时，双击分区或点跳转按钮会清除筛选；开启此项会先弹窗确认，避免误触。</div>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">图片压缩最长边（像素）</label>
                  <div className="desc">默认 720；填 0 表示不压缩原图。页面显示会自动按比例缩放，点图可看大图。</div>
                  <input
                    type="number"
                    min="0"
                    value={draft.imageMaxEdge}
                    onChange={(e) => setDraft({ ...draft, imageMaxEdge: Math.max(0, Number(e.target.value) || 0) })}
                    style={{ marginTop: 8, padding: 6, width: 120 }}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">默认主页</label>
                  <div className="desc">启动后进入的页面：预览模式（浏览/制卡全功能）或记忆模式（分区学习）。</div>
                  <select
                    value={draft.defaultView ?? 'browse'}
                    onChange={(e) => setDraft({ ...draft, defaultView: e.target.value as 'browse' | 'memory' })}
                    style={{ marginTop: 8, padding: 6 }}
                  >
                    <option value="browse">📖 预览模式</option>
                    <option value="memory">🧠 记忆模式</option>
                  </select>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">使用教程</label>
                  <div className="desc">分步带你把主页走一遍：模式切换、制卡、分区、每日上限、开始学习、复习页、设置里都有什么。</div>
                  <button className="btn sm" style={{ marginTop: 8 }} onClick={() => onOpenTutorial?.()}>📖 重新看一遍教程</button>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">应用字体大小</label>
                  <div className="desc">0 = 跟随设备默认（电脑 14px / 手机 16px）；可填 12–22 自定义显示效果。</div>
                  <input
                    type="number"
                    min="0"
                    max="22"
                    value={draft.uiFontSize ?? 0}
                    onChange={(e) => setDraft({ ...draft, uiFontSize: Math.max(0, Math.min(22, Number(e.target.value) || 0)) })}
                    style={{ marginTop: 8, padding: 6, width: 120 }}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">常规复习每日新学上限</label>
                  <div className="desc">每天从背诵牌组的新卡中随机抽取这么多张进入复习；到期复习卡不受限制。</div>
                  <input
                    type="number"
                    min="0"
                    max="999"
                    value={draft.dailyNewLimit}
                    onChange={(e) => setDraft({ ...draft, dailyNewLimit: Math.max(0, Number(e.target.value) || 0) })}
                    style={{ marginTop: 8, padding: 6, width: 120 }}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={draft.autoSwap?.enabled ?? false}
                      onChange={(e) => setDraft({ ...draft, autoSwap: { ...draft.autoSwap, enabled: e.target.checked } })}
                    />
                    复习时自动交换正反
                  </label>
                  <div className="desc">单词等正反牌型复习若干次后，按概率随机把正反面交换显示（如正面显示中文、背面显示英文）。音频绑定正面字母面，交换后不自动播放。</div>
                  {draft.autoSwap?.enabled && (
                    <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 10 }}>
                      <div>
                        <div className="desc" style={{ marginBottom: 4 }}>复习多少次后开始</div>
                        <input
                          type="number" min="0" max="99"
                          value={draft.autoSwap.afterReviews ?? 0}
                          onChange={(e) => setDraft({ ...draft, autoSwap: { ...draft.autoSwap, afterReviews: Math.max(0, Number(e.target.value) || 0) } })}
                          style={{ padding: 6, width: 80 }}
                        />
                      </div>
                      <div>
                        <div className="desc" style={{ marginBottom: 4 }}>交换概率（%）</div>
                        <input
                          type="number" min="0" max="100"
                          value={draft.autoSwap.percent ?? 50}
                          onChange={(e) => setDraft({ ...draft, autoSwap: { ...draft.autoSwap, percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } })}
                          style={{ padding: 6, width: 80 }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="settings-row">
                <div style={{ width: '100%' }}>
                  <label className="field-label">单词快测（限时选择题）</label>
                  <div className="desc" style={{ marginBottom: 8 }}>
                    新学的单词/短语改用限时选择题，答对累计若干次毕业；毕业后自动回到闪卡复习，复习答错会降级回快测。其他牌型不受影响。
                  </div>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>模式</div>
                      <select
                        value={draft.quiz?.mode ?? DEFAULT_QUIZ.mode}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), mode: e.target.value as 'mixed' | 'flashcard' | 'quiz' } })}
                        style={{ padding: 6 }}
                      >
                        <option value="mixed">混合（推荐）：新学快测 + 复习闪卡</option>
                        <option value="flashcard">关闭：全部用原生闪卡</option>
                        <option value="quiz">全快测：单词卡复习也用选择题</option>
                      </select>
                    </div>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>新学限时（秒，0=不限）</div>
                      <input type="number" min="0" max="120" value={draft.quiz?.newSeconds ?? 10}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), newSeconds: Math.max(0, Number(e.target.value) || 0) } })}
                        style={{ padding: 6, width: 80 }} />
                    </div>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>新学毕业需答对（次）</div>
                      <input type="number" min="1" max="10" value={draft.quiz?.passTarget ?? 3}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), passTarget: Math.max(1, Math.min(10, Number(e.target.value) || 3)) } })}
                        style={{ padding: 6, width: 80 }} />
                    </div>
                  </div>
                  {(draft.quiz?.mode ?? DEFAULT_QUIZ.mode) !== 'flashcard' && (
                    <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12 }}>
                      <label className="checkbox"><input type="checkbox" checked={draft.quiz?.enToCn ?? true}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), enToCn: e.target.checked } })} />看英文选中文</label>
                      <label className="checkbox"><input type="checkbox" checked={draft.quiz?.cnToEn ?? true}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), cnToEn: e.target.checked } })} />看中文选英文</label>
                      <label className="checkbox"><input type="checkbox" checked={draft.quiz?.spelling ?? false}
                        onChange={(e) => setDraft({ ...draft, quiz: { ...(draft.quiz ?? DEFAULT_QUIZ), spelling: e.target.checked } })} />拼写输入（进阶）</label>
                    </div>
                  )}
                </div>
              </div>
              <div className="settings-row">
                <div style={{ width: '100%' }}>
                  <label className="field-label">古诗词片段练习（全文背诵卡）</label>
                  <div className="desc" style={{ marginBottom: 8 }}>
                    把「全文背诵」卡按句切成片段，出「补下句 / 补上句」的选择题。每句单独记进度，
                    和学习方案里的复习计划互不影响——不想要就关掉，卡片列表里的「📜 片段练习」入口会一起隐藏。
                  </div>
                  <label className="checkbox">
                    <input type="checkbox" checked={draft.clips?.enabled ?? DEFAULT_CLIPS.enabled}
                      onChange={(e) => setDraft({ ...draft, clips: { ...(draft.clips ?? DEFAULT_CLIPS), enabled: e.target.checked } })} />
                    启用片段练习入口
                  </label>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>提问方向</div>
                      <select
                        value={draft.clips?.direction ?? DEFAULT_CLIPS.direction}
                        onChange={(e) => setDraft({ ...draft, clips: { ...(draft.clips ?? DEFAULT_CLIPS), direction: e.target.value as 'both' | 'next' | 'prev' } })}
                        style={{ padding: 6 }}
                      >
                        <option value="both">两种交替（推荐）</option>
                        <option value="next">只练补下句</option>
                        <option value="prev">只练补上句</option>
                      </select>
                    </div>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>每题限时（秒，0=不限）</div>
                      <input type="number" min="0" max="120" value={draft.clips?.seconds ?? DEFAULT_CLIPS.seconds}
                        onChange={(e) => setDraft({ ...draft, clips: { ...(draft.clips ?? DEFAULT_CLIPS), seconds: Math.max(0, Number(e.target.value) || 0) } })}
                        style={{ padding: 6, width: 80 }} />
                    </div>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>每轮最多（句）</div>
                      <input type="number" min="1" max="200" value={draft.clips?.sessionLimit ?? DEFAULT_CLIPS.sessionLimit}
                        onChange={(e) => setDraft({ ...draft, clips: { ...(draft.clips ?? DEFAULT_CLIPS), sessionLimit: Math.max(1, Math.min(200, Number(e.target.value) || 1)) } })}
                        style={{ padding: 6, width: 80 }} />
                    </div>
                    <div>
                      <div className="desc" style={{ marginBottom: 4 }}>同一首最多（句）</div>
                      <input type="number" min="1" max="50" value={draft.clips?.perDeck ?? DEFAULT_CLIPS.perDeck}
                        onChange={(e) => setDraft({ ...draft, clips: { ...(draft.clips ?? DEFAULT_CLIPS), perDeck: Math.max(1, Math.min(50, Number(e.target.value) || 1)) } })}
                        style={{ padding: 6, width: 80 }} />
                    </div>
                  </div>
                </div>
              </div>
              {!isAndroid && (
                <>
                  <div className="field-label">AI 制卡台（仅桌面端）</div>
                  <div className="settings-row">
                    <div style={{ width: '100%' }}>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={draft.ai?.enabled ?? DEFAULT_AI.enabled}
                          onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), enabled: e.target.checked } })}
                        />
                        启用 AI 制卡台（顶栏「🤖 AI 制卡」，快捷键 Ctrl+G）
                      </label>
                      <div className="desc" style={{ marginBottom: 10 }}>
                        默认连本机 Ollama：不出网、不花钱。换成 OpenAI 兼容接口时，<b>API Key 会写进知识库的 settings.json</b>
                        （跟着 Syncthing 同步到各端，介意就别填）。这里只存连接参数，材料不会上传到任何第三方。
                      </div>
                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <div>
                          <div className="desc" style={{ marginBottom: 4 }}>后端</div>
                          <select
                            value={draft.ai?.provider ?? DEFAULT_AI.provider}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), provider: e.target.value as AISetting['provider'] } })}
                            style={{ padding: 6 }}
                          >
                            <option value="ollama">Ollama（本地）</option>
                            <option value="openai">OpenAI 兼容（云端 / 自建）</option>
                          </select>
                        </div>
                        <div style={{ minWidth: 230, flex: 1 }}>
                          <div className="desc" style={{ marginBottom: 4 }}>地址</div>
                          <input
                            value={draft.ai?.baseUrl ?? DEFAULT_AI.baseUrl}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), baseUrl: e.target.value } })}
                            placeholder={DEFAULT_AI.baseUrl}
                            style={{ padding: 6, width: '100%' }}
                          />
                        </div>
                        <div style={{ minWidth: 170 }}>
                          <div className="desc" style={{ marginBottom: 4 }}>模型</div>
                          <input
                            value={draft.ai?.model ?? ''}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), model: e.target.value } })}
                            placeholder="qwen2.5:7b"
                            style={{ padding: 6, width: '100%' }}
                          />
                        </div>
                        <button className="btn sm" disabled={aiTesting} onClick={() => void runAiTest()}>
                          {aiTesting ? '测试中…' : '测试连接'}
                        </button>
                      </div>
                      {(draft.ai?.provider ?? DEFAULT_AI.provider) === 'openai' && (
                        <div style={{ marginTop: 12 }}>
                          <div className="desc" style={{ marginBottom: 4 }}>API Key</div>
                          <input
                            type="password"
                            value={draft.ai?.apiKey ?? ''}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), apiKey: e.target.value } })}
                            placeholder="sk-…"
                            style={{ padding: 6, width: '100%', maxWidth: 420 }}
                          />
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 12 }}>
                        <div>
                          <div className="desc" style={{ marginBottom: 4 }}>单块字数</div>
                          <input
                            type="number" min="400" max="6000" step="100"
                            value={draft.ai?.chunkChars ?? DEFAULT_AI.chunkChars}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), chunkChars: Math.max(400, Math.min(6000, Number(e.target.value) || DEFAULT_AI.chunkChars)) } })}
                            style={{ padding: 6, width: 90 }}
                          />
                        </div>
                        <div>
                          <div className="desc" style={{ marginBottom: 4 }}>温度</div>
                          <input
                            type="number" min="0" max="1.5" step="0.1"
                            value={draft.ai?.temperature ?? DEFAULT_AI.temperature}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), temperature: Math.max(0, Math.min(1.5, Number(e.target.value) || 0)) } })}
                            style={{ padding: 6, width: 90 }}
                          />
                        </div>
                        <div>
                          <div className="desc" style={{ marginBottom: 4 }}>超时（秒）</div>
                          <input
                            type="number" min="20" max="600" step="10"
                            value={draft.ai?.timeoutSec ?? DEFAULT_AI.timeoutSec}
                            onChange={(e) => setDraft({ ...draft, ai: { ...(draft.ai ?? DEFAULT_AI), timeoutSec: Math.max(20, Math.min(600, Number(e.target.value) || DEFAULT_AI.timeoutSec)) } })}
                            style={{ padding: 6, width: 90 }}
                          />
                        </div>
                      </div>
                      {aiTest && (
                        <p className="hint" style={{ color: aiTest.ok ? 'var(--primary)' : '#b91c1c', marginTop: 10 }}>
                          {aiTest.msg}
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <div className="stats-grid">
                <div className="stat-card"><b>{stats.today}</b><span>今日复习</span></div>
                <div className="stat-card"><b>{stats.total}</b><span>累计复习</span></div>
                <div className="stat-card"><b>{stats.inReview}</b><span>背诵牌组</span></div>
                <div className="stat-card"><b>{stats.newCards}</b><span>待学新卡</span></div>
              </div>
              <div className="field-label">评分分布（全部）</div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
                {(['pass', 'uncertain', 'sure', 'mastered'] as const).map((r) => (
                  <span key={r} className="scope-tag" style={{ background: '#f1f5f9', color: '#334155' }}>
                    {RATING_LABELS[r]} {stats.byRating[r] || 0}
                  </span>
                ))}
              </div>
              <div className="field-label">复习次数最多的卡片</div>
              {stats.top.length === 0 ? <p className="hint">还没有复习记录。</p> : (
                <div className="filter-list">
                  {stats.top.map((t) => (
                    <div className="filter-item" key={t.id}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.front || '（空白）'}</span>
                      <div className="spacer" />
                      <small>{t.count} 次</small>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="hint">统计来自所有设备的 reviews/*.jsonl 累加 · HomeCards v{version}</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          {tab === 'settings' && (
            <button className="btn primary" onClick={() => { onSaveSettings(draft); onClose() }}>保存设置</button>
          )}
        </div>
      </div>
    </div>
  )
}
