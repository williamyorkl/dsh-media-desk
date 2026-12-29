// 灵感卡片：散落、瀑布流复用同一张卡。
import React from 'react'
import { mediaSrc, setDesk } from './desk.js'
import { t } from './i18n.js'
import { TagChips } from './tags.jsx'
import { Icon } from './ui.jsx'
import { KIND_LABEL, STATUS_LABEL, coverOf, displayItem, hash, relativeDay } from './util.js'

export function Media({ item, autoPlay = false, controls = false, onFirstFrame }) {
  const ref = React.useRef(null)
  const [broken, setBroken] = React.useState(false)
  React.useEffect(() => {
    const video = ref.current
    if (!video || item.kind !== 'video') return
    if (autoPlay) video.play().catch(() => {})
    else {
      video.pause()
      video.currentTime = 0
    }
  }, [autoPlay, item.kind])
  // 封面优先级：剪藏的视频首帧 → 剪藏的第一张图 → 条目自带封面
  const clipCover = item.clip?.video?.poster || item.clip?.images?.[0]?.src || null
  const src = item.kind === 'video' ? mediaSrc(item.media?.src) : mediaSrc(clipCover || item.media?.src)
  if (!src || broken) return <div className="md-media-fallback"><span>{item.title.slice(0, 1)}</span></div>
  const ratio = item.media?.w && item.media?.h ? { aspectRatio: `${item.media.w} / ${item.media.h}` } : undefined
  if (item.kind === 'video') {
    return <video ref={ref} className="md-media" style={ratio} src={src} poster={item.media?.poster || clipCover || undefined} muted={!controls} loop playsInline controls={controls} preload="metadata" onError={() => setBroken(true)} />
  }
  return <img className="md-media" style={ratio} src={src} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} onLoad={onFirstFrame} />
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

export function Card({ item: raw, onOpen, selection }) {
  const item = displayItem(raw)
  const inverted = item.pinned
  const running = item.production?.status === 'running'
  const [hover, setHover] = React.useState(false)
  const hasMedia = Boolean(coverOf(raw)) && ['image', 'video', 'web', 'note'].includes(raw.kind)
  const lines = hash(item.id) % 2 === 0
  const selecting = Boolean(selection?.active)
  const selected = Boolean(selection?.selected)

  return (
    <article
      className={`md-card kind-${item.kind} ${inverted ? 'is-inverted' : ''} ${item.status === 'published' ? 'is-published' : ''} ${selected ? 'is-selected' : ''} ${selecting ? 'is-selecting' : ''}`}
      data-card={item.id}
      tabIndex={0}
      role="button"
      aria-label={t('{kind}：{title}', { kind: t(KIND_LABEL[item.kind]), title: item.title })}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onClick={event => (selecting ? selection?.onToggle?.() : onOpen?.(raw, event))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen?.(raw, event)
        }
      }}
    >
      {selecting ? <span className={`md-card-check ${selected ? 'is-on' : ''}`} aria-hidden>{selected ? '✓' : ''}</span> : null}
      {hasMedia ? (
        <div className="md-card-media" data-media={item.id}>
          <Media item={raw} autoPlay={hover} />
          {raw.kind === 'video' ? <span className="md-card-play"><Icon name="play" size={12} fill /></span> : null}
        </div>
      ) : null}

      {item.kind === 'quote' ? (
        <blockquote className="md-card-quote">{item.title}</blockquote>
      ) : item.kind === 'note' ? (
        <div className="md-card-note">
          {item.rel ? <span className="md-card-rel">{item.rel}</span> : null}
          <h3>{item.title}</h3>
          {item.body ? <p className={lines ? 'is-ruled' : ''}>{item.body}</p> : null}
        </div>
      ) : (
        <div className="md-card-caption"><h3>{item.title}</h3><TagChips item={raw} max={3} compact /></div>
      )}

      <footer className="md-card-foot">
        <span className={`md-dot status-${item.status}`} title={t(STATUS_LABEL[item.status])} />
        <span className="md-card-source">{item.kind === 'web' && item.url ? hostOf(item.url) : item.source || t(KIND_LABEL[item.kind])}</span>
        <span className="md-card-time">{running ? <span className="md-shimmer">{t('正在成稿')}</span> : item.production?.status === 'done' ? t('已成稿') : item.scheduledAt && item.status !== 'published' ? relativeDay(item.scheduledAt) : ''}</span>
      </footer>
    </article>
  )
}

export function openCapture(tab = 'text', purpose = 'idea') {
  setDesk({ capture: { tab, purpose } })
}
