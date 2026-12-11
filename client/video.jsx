// 视频稿：把 ChatCut 的剪辑执行卡（Chat Card）贴在这里，跟着帖子存。
// 「解析」是纯本地拆卡：片段对到稿子的字符区间、按字数估时间、拆镜头、绑定素材。
// 排时间轴、调 ChatCut 还在后面的步骤。
import React from 'react'
import { postVideoCard, postVideoPlan, toast } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

/** 卡里有几个片段：认「[片段 01｜…]」「## 片段 01｜…」这些写法。 */
export function countSegments(text) {
  const hits = String(text ?? '').match(/(?:^|\n)\s*(?:#{1,4}\s*)?[【[]?\s*片段\s*\d+\s*[｜|]/g)
  return hits ? hits.length : 0
}

/** 毫秒 → 3:05。 */
export function clock(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0))
  const second = Math.round(total / 1000)
  return `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`
}

const PLACEHOLDER = `# 【剪辑卡】标题

## 全局
风格: 电影感认知解说
画幅: 9:16
节奏: 每 2-4 秒切一个景别
BGM: 01-02=低沉大提琴 | 03-05=低频脉冲

[片段 01｜开篇]
- 口播：你有没有经历过这种瞬间？
- 画面：使用《教父》素材——葬礼上泰西欧笑着走近迈克尔；念到“狠狠捅了你一刀”时，硬切迈克尔眼神变冷的特写，快闪 0.5 秒。
- 字幕/音效：高亮【KPI】；切镜头处加 Boom。`

export function VideoPanel({ post }) {
  const [raw, setRaw] = React.useState(post.videoCard?.raw ?? '')
  const [saving, setSaving] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState(post.videoCard?.at ?? null)
  const [plan, setPlan] = React.useState(post.videoPlan ?? null)
  const [parsing, setParsing] = React.useState(false)
  const [view, setView] = React.useState(post.videoPlan ? 'plan' : 'raw')
  const latest = React.useRef(raw)
  latest.current = raw

  /** 保存原文；返回是否成功。 */
  const save = async () => {
    if (saving) return false
    setSaving(true)
    try {
      const data = await postVideoCard(post.id, latest.current)
      const at = (data?.posts ?? []).find(row => row.id === post.id)?.videoCard?.at ?? new Date().toISOString()
      setSavedAt(at)
      setDirty(false)
      return true
    } catch (err) {
      toast(err.message, { error: true })
      return false
    } finally {
      setSaving(false)
    }
  }

  const parse = async () => {
    if (parsing) return
    if (dirty && !(await save())) return
    setParsing(true)
    try {
      const data = await postVideoPlan(post.id)
      setPlan(data.plan)
      setView('plan')
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setParsing(false)
    }
  }

  const segments = countSegments(raw)
  const chars = raw.trim().length
  const aligned = plan ? plan.segments.filter(segment => segment.start !== null).length : 0

  return (
    <div className="md-video-panel">
      <header className="md-video-head">
        <b>{t('视频稿')}</b>
        <small>
          {segments ? t('{n} 个片段', { n: segments }) : t('还没粘卡片')}
          {chars ? ` · ${t('{n} 字', { n: chars })}` : ''}
        </small>
        <span className="md-grow" />
        <span className={`md-video-save ${dirty ? 'is-dirty' : ''}`}>
          {saving ? t('保存中…') : dirty ? t('未保存') : savedAt ? t('已保存') : ''}
        </span>
        <button type="button" className="md-btn is-small" disabled={!dirty || saving} onClick={save}>
          <Icon name="save" size={12} />{t('保存')}
        </button>
        <button type="button" className="md-btn is-small is-primary" disabled={!raw.trim() || parsing} onClick={parse}>
          <Icon name="spark" size={12} />{parsing ? t('解析中…') : plan ? t('重新解析') : t('解析')}
        </button>
      </header>

      <div className="md-video-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'raw'} className={view === 'raw' ? 'is-on' : ''} onClick={() => setView('raw')}>{t('原文')}</button>
        <button type="button" role="tab" aria-selected={view === 'plan'} className={view === 'plan' ? 'is-on' : ''} onClick={() => setView('plan')} disabled={!plan}>{t('解析')}{plan ? <b>{plan.segments.length}</b> : null}</button>
      </div>

      {view === 'raw' || !plan ? (
        <textarea
          className="md-video-input"
          value={raw}
          spellCheck={false}
          placeholder={PLACEHOLDER}
          onChange={event => { setRaw(event.target.value); setDirty(true) }}
          onBlur={save}
        />
      ) : (
        <PlanView plan={plan} stale={dirty} onParse={parse} parsing={parsing} />
      )}

      <footer className="md-video-foot">
        <p>{t('先原样存着。解析成镜头表是本地做的；排时间轴、调 ChatCut 剪辑是下一步。')}</p>
        <p className="md-video-tip">
          {t('写法：片段按稿子的自然段分，每段的「口播」直接抄正文；画面用 @片名 | 画面描述 | 触发=念到“…” | 效果。')}
        </p>
      </footer>
    </div>
  )
}

/** 解析结果：总览 + 素材清单 + 逐段镜头。 */
function PlanView({ plan, stale, onParse, parsing }) {
  const aligned = plan.segments.filter(segment => segment.start !== null).length
  const missing = plan.refs.filter(ref => !ref.itemId)
  return (
    <div className="md-video-plan">
      <div className="md-video-plan-head">
        <b>{t('{n} 段 · 约 {time}', { n: plan.segments.length, time: clock(plan.totalMs) })}</b>
        <small className={aligned === plan.segments.length ? 'is-ok' : 'is-warn'}>
          {t('{a}/{b} 段对上稿子', { a: aligned, b: plan.segments.length })}
        </small>
        <span className="md-grow" />
        {stale ? <button type="button" className="md-btn is-small" disabled={parsing} onClick={onParse}>{t('卡片改过了，重新解析')}</button> : null}
      </div>

      {plan.refs.length ? (
        <div className="md-video-refs">
          {plan.refs.map(ref => (
            <span key={ref.title} className={`md-ref-chip ${ref.itemId ? 'is-ok' : 'is-missing'}`} title={ref.itemId ? ref.itemTitle : t('素材库里没有')}>
              《{ref.title}》·{ref.count}{ref.itemId ? '' : ` · ${t('缺')}`}
            </span>
          ))}
        </div>
      ) : null}

      <ol className="md-shot-list">
        {plan.segments.map(segment => (
          <li key={segment.no} className={segment.start === null ? 'is-missing' : ''}>
            <header>
              <time>{clock(segment.startMs)}</time>
              <b>{t('片段 {no}｜{title}', { no: segment.no, title: segment.title })}</b>
              <small>{t('{n} 镜', { n: segment.shots.length })}</small>
            </header>
            <ul>
              {segment.shots.map((shot, index) => (
                <li key={index}>
                  <time>{clock(shot.atMs)}</time>
                  <span>
                    {shot.material ? <em>《{shot.material}》</em> : null}
                    {shot.text}
                  </span>
                  {shot.effect ? <small>{shot.effect}</small> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>

      {plan.warnings.length ? (
        <div className="md-video-warn">
          <b>{t('{n} 条要处理', { n: plan.warnings.length })}</b>
          <ul>{plan.warnings.slice(0, 8).map((text, index) => <li key={index}>{text}</li>)}</ul>
        </div>
      ) : null}
      {missing.length ? <p className="md-video-hint">{t('缺的素材先去「素材」里收藏，标题带上片名（比如“教父”），解析就能自动绑上。')}</p> : null}
    </div>
  )
}
