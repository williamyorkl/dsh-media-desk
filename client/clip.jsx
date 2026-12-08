// 灵感原内容：把链接里的视频、封面和正文收进成稿页，作为写作时的原始素材。
import React from 'react'
import { fetchClip, loadDesk, startClip, toast } from './desk.js'
import { t } from './i18n.js'
import { Icon, IconButton } from './ui.jsx'

const NAME = {
  xiaohongshu: '小红书',
  youtube: 'YouTube',
  x: 'X',
  bilibili: 'B站',
  douyin: '抖音',
  web: '网页',
}

const POLL_MS = 1400

/** 轮询到剪藏结束；结束时刷新整份状态，让卡片拿到最终结果。 */
function useClip(item) {
  const [clip, setClip] = React.useState(item.clip ?? null)
  const started = React.useRef(false)
  React.useEffect(() => { setClip(item.clip ?? null) }, [item.clip])

  React.useEffect(() => {
    const link = item.url || (/https?:\/\/\S+/.exec(item.body || '') || [])[0]
    if (!link) return undefined
    let alive = true
    let timer = null
    const tick = async () => {
      try {
        // 还没有任何剪藏记录时，主动开一次
        if (!started.current && !item.clip) {
          started.current = true
          await startClip(item.id).catch(() => {})
        }
        const data = await fetchClip(item.id)
        if (!alive) return
        if (data.clip) setClip(data.clip)
        const busy = data.clip?.status === 'running' || Boolean(data.live)
        if (busy) timer = setTimeout(tick, POLL_MS)
        else if (data.clip?.status === 'done') loadDesk().catch(() => {})
      } catch {
        if (alive) timer = setTimeout(tick, POLL_MS * 2)
      }
    }
    tick()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [item.id, item.url]) // eslint-disable-line react-hooks/exhaustive-deps

  return [clip, setClip]
}

function Retry({ item, onRetry }) {
  return (
    <button
      type="button"
      className="md-btn is-small"
      onClick={async () => {
        try {
          await startClip(item.id)
          toast(t('重新剪藏中'))
          onRetry()
        } catch (err) {
          toast(err.message, { error: true })
        }
      }}
    >
      <Icon name="refresh" size={13} />{t('重新剪藏')}
    </button>
  )
}

export function ClipTile({ item, open, onToggle }) {
  const [clip, setClip] = useClip(item)
  const running = clip?.status === 'running'
  const failed = clip?.status === 'error'
  const video = clip?.video
  const images = clip?.images ?? []
  const label = clip?.platform ? t(NAME[clip.platform] ?? '网页') : ''
  const rerun = () => setClip({ status: 'running' })

  return (
    <>
      <header className="md-tile-head">
        <h2>{t('灵感原内容')}</h2>
        {label ? <span className="md-tile-meta">{label}</span> : null}
        <span className="md-grow" />
        {clip?.sourceUrl ? (
          <a className="md-clip-link" href={clip.sourceUrl} target="_blank" rel="noreferrer" title={t('打开原帖')}>{t('打开原帖')}</a>
        ) : null}
        {failed ? <Retry item={item} onRetry={rerun} /> : null}
        <IconButton icon={open ? 'close' : 'expand'} label={open ? t('收起') : t('放大')} onClick={onToggle} />
      </header>
      <div className="md-clip-body">
        <div className="md-clip-media">
          {video ? (
            <video src={video.src} poster={video.poster} controls playsInline preload="metadata" />
          ) : running ? (
            <div className="md-clip-wait"><span className="md-shimmer">{t('正在下载原视频…')}</span></div>
          ) : failed ? (
            <div className="md-clip-wait">{t('没剪藏成功')}<small>{clip?.error}</small></div>
          ) : (
            <div className="md-clip-wait">{t('这条没有视频，只有文字和图片')}</div>
          )}
        </div>
        <div className="md-clip-text">
          {clip?.title ? <b>{clip.title}</b> : running ? <span className="md-shimmer">{t('正在读取标题和正文…')}</span> : null}
          {clip?.text ? <p>{clip.text}</p> : null}
          {images.length ? (
            <div className="md-clip-shots">
              {images.map((row, i) => (
                <a key={row.src || i} href={row.src} target="_blank" rel="noreferrer">
                  <img src={row.src} alt={t('原图 {n}', { n: i + 1 })} loading="lazy" />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </>
  )
}
