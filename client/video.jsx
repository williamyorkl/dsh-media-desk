// 视频稿：把 ChatCut 的剪辑执行卡（Chat Card）原样贴在这里，跟着帖子存。
// 现在只做「存下来」；解析成镜头表、排时间轴、调 ChatCut 是后面的步骤。
import React from 'react'
import { postVideoCard, toast } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

/** 卡里有几个片段：认「## 片段 01」「【片段 01」这两种写法。 */
export function countSegments(text) {
  const hits = String(text ?? '').match(/(?:^|\n)\s*(?:#{1,4}\s*)?[【[]?\s*片段\s*\d+/g)
  return hits ? hits.length : 0
}

const PLACEHOLDER = `# 【剪辑卡】标题

## 全局
风格: 电影感认知解说
画幅: 9:16
节奏: 每 2-4 秒切一个景别
BGM: 01-02=低沉大提琴 | 03-05=低频脉冲

## 片段 01｜开篇
口播: 你有没有经历过这种瞬间？
画面:
  1. @教父 | 葬礼上泰西欧笑着走近迈克尔 | 触发=开头
  2. @教父 | 迈克尔眼神变冷的特写 | 触发=念到"狠狠捅了你一刀" | 快闪 0.5s
字幕: 【KPI】【狠狠捅了你一刀】
音效: Boom | 触发=切镜处`

export function VideoPanel({ post }) {
  const [raw, setRaw] = React.useState(post.videoCard?.raw ?? '')
  const [saving, setSaving] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState(post.videoCard?.at ?? null)
  const latest = React.useRef(raw)
  latest.current = raw

  const save = async () => {
    if (saving || !dirty) return
    setSaving(true)
    try {
      const data = await postVideoCard(post.id, latest.current)
      const at = (data?.posts ?? []).find(row => row.id === post.id)?.videoCard?.at ?? new Date().toISOString()
      setSavedAt(at)
      setDirty(false)
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setSaving(false)
    }
  }

  const segments = countSegments(raw)
  const chars = raw.trim().length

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
      </header>

      <textarea
        className="md-video-input"
        value={raw}
        spellCheck={false}
        placeholder={PLACEHOLDER}
        onChange={event => { setRaw(event.target.value); setDirty(true) }}
        onBlur={save}
      />

      <footer className="md-video-foot">
        <p>{t('先原样存着。解析成镜头表、调 ChatCut 剪辑是下一步。')}</p>
        <p className="md-video-tip">
          {t('写法：片段按稿子的自然段分，每段的「口播」直接抄正文；画面用 @片名 | 画面描述 | 触发=念到“…” | 效果。')}
        </p>
      </footer>
    </div>
  )
}
