// 写稿页右侧的「参考项目素材」：AI 从同项目素材里挑出能引用的原句和时间点。
import React from 'react'
import { mediaSrc, referenceItem } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

const mmss = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function ReferencePanel({ item, onClose }) {
  const [data, setData] = React.useState(item.reference ?? null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  const [player, setPlayer] = React.useState(null)
  const videoRef = React.useRef(null)

  const run = React.useCallback(async (force) => {
    setBusy(true)
    setError(null)
    try {
      const result = await referenceItem(item.id, force)
      setData(result.reference)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }, [item.id])

  React.useEffect(() => {
    if (item.reference) setData(item.reference)
    else run(false)
  }, [item.id, item.reference, run])

  React.useEffect(() => {
    const video = videoRef.current
    if (!player || !video) return
    video.currentTime = Number(player.start) || 0
    video.play().catch(() => {})
  }, [player])

  const materials = data?.materials ?? []

  return (
    <aside className="md-ref" aria-label={t('参考项目素材')}>
      <header className="md-ref-head">
        <b>{t('参考项目素材')}</b>
        {data?.at ? <small>{new Date(data.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</small> : null}
        <span style={{ flex: 1 }} />
        <button type="button" className="md-ref-close" aria-label={t('关闭')} onClick={onClose}><Icon name="close" size={14} /></button>
      </header>

      {busy ? (
        <div className="md-ref-status"><span className="md-ref-spin" aria-hidden="true" />{t('正在理解文稿并筛选项目素材…')}</div>
      ) : null}
      {error ? <p className="md-ref-error">{error}</p> : null}

      <div className="md-ref-body">
        {materials.map(group => (
          <section key={group.itemId} className="md-ref-group">
            <div className="md-ref-title" title={group.title}>{group.title || t('未命名素材')}</div>
            {group.quotes.map((quote, index) => (
              <button type="button" key={index} className="md-ref-quote" onClick={() => quote.start !== null && setPlayer({ src: group.video, start: quote.start, poster: group.poster })}>
                <span className="md-ref-time">{quote.start !== null ? `${mmss(quote.start)}–${mmss(quote.end)}` : t('正文')}</span>
                <span className="md-ref-text">{quote.text}</span>
                {quote.why ? <small>{quote.why}</small> : null}
              </button>
            ))}
          </section>
        ))}
        {!busy && !error && !materials.length ? (
          <p className="md-ref-empty">{data?.empty || data?.via === 'empty' ? t('项目里没有可引用的逐字稿。先给素材补逐字稿。') : t('没有找到能直接引用的片段。')}</p>
        ) : null}
      </div>

      {player?.src ? (
        <video ref={videoRef} className="md-ref-video" src={mediaSrc(player.src)} poster={player.poster || undefined} controls playsInline preload="metadata" />
      ) : null}

      <footer className="md-ref-foot">
        <span>{data ? t('{n} 条可引用', { n: materials.reduce((sum, group) => sum + group.quotes.length, 0) }) : t('等待筛选')}</span>
        <button type="button" className="md-btn is-small" onClick={() => run(true)} disabled={busy}>{busy ? t('筛选中…') : t('重新筛选')}</button>
      </footer>
    </aside>
  )
}
