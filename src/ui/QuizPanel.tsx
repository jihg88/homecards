import { useEffect, useRef, useState } from 'react'
import type { QuizOutcome } from '../core/quiz'
import { plainText, spellCorrect } from '../core/quiz'
import { useHotkeys } from './useHotkeys'

/**
 * 面板只要能渲染出来的最小结构。
 * 单词快测传 core/quiz 的 QuizQuestion（含 ipa / example），片段题传 core/clips 的 ClipQuestion
 * （kind 是 'next'/'prev'，只影响标签文案，标签由 label 覆盖）。
 */
export interface QuizPanelQuestion {
  kind: string
  prompt: string
  ipa?: string
  choices?: string[]
  answerIndex?: number
  answer: string
  example?: string
  /** 题面即答案（听写），不渲染 prompt */
  hidePrompt?: boolean
}

interface Props {
  question: QuizPanelQuestion
  seconds: number
  onAnswer: (outcome: QuizOutcome) => void
  onReplay: () => void
  hasAudio: boolean
  /** 中→英题面判定后才自动播英文（题面是中文，不该一出现就播） */
  replayOnAnswer?: boolean
  /** 常规记忆快测的角落小按钮；临时复习不用（那边已有过/掌握） */
  onForget?: () => void
  onMaster?: () => void
  /** 左上角题型标签的覆盖文案（片段练习用「补下句/补上句」，不走单词题型） */
  label?: string
}

/** 限时快测：选完立即判定，短暂展示正确答案/例句后交给调用方评分翻页 */
export default function QuizPanel({ question, seconds, onAnswer, onReplay, hasAudio, replayOnAnswer, onForget, onMaster, label }: Props) {
  const [left, setLeft] = useState(seconds)
  const [picked, setPicked] = useState<number | null>(null)
  const [typed, setTyped] = useState('')
  const [outcome, setOutcome] = useState<QuizOutcome | null>(null)
  /** 听写题的提示开关：音标 / 中文默认都藏着，想不起来再点开 */
  const [hintIpa, setHintIpa] = useState(false)
  const [hintCn, setHintCn] = useState(false)
  const done = useRef(false)
  const fired = useRef(false)
  const autoTyped = useRef(false)

  const isSpell = question.kind === 'spell'

  const finish = (o: QuizOutcome) => {
    if (done.current) return
    done.current = true
    setOutcome(o)
  }

  /** 自动延时与手动「继续」只准触发一次评分 */
  const fire = (o: QuizOutcome) => {
    if (fired.current) return
    fired.current = true
    onAnswer(o)
  }

  // 倒计时：超时按答错处理；0 = 不限时
  useEffect(() => {
    if (seconds <= 0 || outcome) return
    setLeft(seconds)
    const t = window.setInterval(() => {
      setLeft((v) => {
        if (v <= 1) { window.clearInterval(t); finish('wrong'); return 0 }
        return v - 1
      })
    }, 1000)
    return () => window.clearInterval(t)
  }, [seconds, outcome])

  // 判定后短暂停留，给一次"看正确答案"的机会；
  // 中→英题面刚才故意没播英文，这里补播一次（手动点喇叭仍随时可用）。
  // 听写题答错要多留一点时间看清完整单词。
  useEffect(() => {
    if (!outcome) return
    if (replayOnAnswer && (question.kind === 'cn2en' || isSpell) && hasAudio) onReplay()
    const dwell = outcome === 'wrong' ? (isSpell ? 2200 : 1800) : (isSpell ? 1300 : 1050)
    const t = window.setTimeout(() => fire(outcome), dwell)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome])

  const choose = (i: number) => {
    if (outcome) return
    setPicked(i)
    finish(i === question.answerIndex ? 'correct' : 'wrong')
  }

  const submitSpell = () => {
    if (outcome) return
    finish(spellCorrect(typed, question.answer) ? 'correct' : 'wrong')
  }

  /** 听写：拼对了就自动过关，不用再按「确定」 */
  const onType = (v: string) => {
    setTyped(v)
    if (outcome || autoTyped.current) return
    if (v.trim() && spellCorrect(v, question.answer)) {
      autoTyped.current = true
      window.setTimeout(() => finish('correct'), 180)
    }
  }

  const kindLabel = label ?? (isSpell ? '🔊 听写' : question.kind === 'en2cn' ? '英 → 中' : '中 → 英')
  const urgent = !outcome && seconds > 0 && left <= 3

  // 桌面端：A~D 选答案，判定后 Enter 继续。
  // 拼写题的输入框里不响应（否则打字母就跳题），判定后按 Enter 仍可继续。
  useHotkeys([
    ...(outcome
      ? [{ key: 'enter', inInput: true, run: () => fire(outcome) }]
      : isSpell ? [] : ['a', 'b', 'c', 'd'].map((k, i) => ({
        key: k,
        run: () => { if ((question.choices ?? []).length > i) choose(i) },
      }))),
  ])

  return (
    <div className={`quiz-panel ${outcome ?? ''} ${isSpell ? 'spell-mode' : ''}`}>
      <div className="quiz-top">
        <span className="quiz-kind">{kindLabel}</span>
        <div className="spacer" />
        {hasAudio && <button className="btn sm" onClick={onReplay}>🔊 发音</button>}
        {seconds > 0 && !outcome && <span className={`quiz-timer ${urgent ? 'urgent' : ''}`}>{left}s</span>}
        {outcome && <span className={`quiz-mark ${outcome}`}>{outcome === 'correct' ? '✓ 正确' : '✗ 答错'}</span>}
      </div>

      {!question.hidePrompt && <div className="quiz-prompt">{question.prompt}</div>}
      {question.ipa && !isSpell && <div className="quiz-ipa">/{plainText(question.ipa).replace(/^\/|\/$/g, '')}/</div>}

      {isSpell ? (
        <div className="quiz-dictation">
          <button
            className={`dictation-play ${outcome ? 'done' : ''}`}
            onClick={onReplay}
            disabled={!hasAudio || Boolean(outcome)}
            title={hasAudio ? '重播读音' : '这张卡没有音频'}
          >
            🔊
          </button>
          <div className="dictation-tip">{hasAudio ? '听读音，拼出这个单词' : '这张卡没有音频，可按中文提示拼写'}</div>

          <div className="dictation-hints">
            {question.ipa && (
              <button className={`quiz-mini ${hintIpa ? 'on' : ''}`} onClick={() => setHintIpa((v) => !v)} disabled={Boolean(outcome)}>
                {hintIpa ? <span className="hint-ipa">/{plainText(question.ipa).replace(/^\/|\/$/g, '')}/</span> : '提示音标'}
              </button>
            )}
            {question.example && (
              <button className={`quiz-mini ${hintCn ? 'on' : ''}`} onClick={() => setHintCn((v) => !v)} disabled={Boolean(outcome)}>
                {hintCn ? <span className="hint-cn">{question.example}</span> : '提示中文'}
              </button>
            )}
          </div>

          <div className="quiz-spell">
            <input
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={typed}
              disabled={Boolean(outcome)}
              placeholder="输入英文单词"
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submitSpell() }}
            />
            <button className="btn primary" disabled={Boolean(outcome)} onClick={submitSpell}>确定</button>
          </div>

          {/* 判定后直接摊开整张卡：音标 / 英文 / 中文 */}
          {outcome && (
            <div className="dictation-full">
              {question.ipa && <div className="dictation-ipa">/{plainText(question.ipa).replace(/^\/|\/$/g, '')}/</div>}
              <div className={`dictation-word ${outcome}`}>{question.answer}</div>
              {question.example && <div className="dictation-cn">{question.example}</div>}
              {outcome === 'wrong' && typed.trim() && (
                <div className="dictation-typed">你写的是：{typed.trim()}</div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="quiz-choices">
          {(question.choices ?? []).map((c, i) => (
            <button
              key={`${i}:${c}`}
              className={`quiz-choice ${picked === i ? 'picked' : ''} ${outcome && i === question.answerIndex ? 'right' : ''}`}
              disabled={Boolean(outcome)}
              onClick={() => choose(i)}
            >
              <span className="quiz-choice-key">{String.fromCharCode(65 + i)}</span>
              <span>{c}</span>
            </button>
          ))}
        </div>
      )}

      {outcome === 'wrong' && !isSpell && (
        <div className="quiz-explain">
          <div>正确答案：<b>{question.answer}</b></div>
          {question.example && <div className="quiz-example">{question.example}</div>}
        </div>
      )}
      {outcome && <button className="btn sm quiz-next" onClick={() => fire(outcome)}>继续 →</button>}
      {!outcome && (onForget || onMaster) && (
        <div className="quiz-corner-actions">
          {onForget && <button className="quiz-mini" onClick={onForget} title="按遗忘处理，本轮再加一轮">遗忘 +1轮</button>}
          {onMaster && <button className="quiz-mini" onClick={onMaster} title="直接毕业，进入复习，不再继续快测">掌握 →复习</button>}
        </div>
      )}
    </div>
  )
}
