// 素材库：剪辑用的片源单独放一处，不跟写稿的灵感混在一个桶里。
// 两条流水线不一样：参考要转录 + 拆解喂初稿，片源只要视频本身和镜头边界。
import React from 'react'
import { Media, openCapture } from './card.jsx'
import { dispatchOps, loadDesk, openItem, toast, useDesk } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'
import { poolsOf } from '../src/pools.js'

const EMPTY_LIST = []

const PLATFORM = { xiaohongshu: '小红书', youtube: 'YouTube', x: 'X', bilibili: 'B站', douyin: '抖音', web: '网页', wechat: '公众号' }

/** 毫秒 → 3:05；没有时长就不显示。 */
function clock(ms) {
  const total = Math.round(Number(ms) || 0)
  if (!total) return ''
  const second = Math.floor(total / 1000)
  return `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`
}

/** 一条素材的副标题：平台、分辨率、时长。 */
function metaOf(item) {
  const video = item.clip?.video
  const w = video?.w || item.media?.w
  const h = video?.h || item.media?.h
  const parts = [PLATFORM[item.clip?.platform] ?? item.source ?? '']
  if (w && h) parts.push(`${w}×${h}`)
  if (video?.dur) parts.push(clock(video.dur))
  return parts.filter(Boolean).join(' · ')
}

/** 池开关：一个标签点亮/熄灭。最后一个池不许熄灭。 */
function PoolChip({ on, label, onClick }) {
  return (
    <button type="button" className={`md-pool-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick}>{label}</button>
  )
}

/** 一张素材卡：标题、素材名（可改）、平台/分辨率/时长、两个池开关。 */
function FootageCard({ item, onTogglePool }) {
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(item.alias ?? '')

  const save = async () => {
    setEditing(false)
    const alias = value.trim().slice(0, 40)
    if (alias === (item.alias ?? '')) return
    try {
      await dispatchOps([{ op: 'update_item', id: item.id, alias }], { label: t('改素材名') })
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  return (
    <article className="md-footage-card">
      <button type="button" className="md-footage-media" onClick={() => openItem(item.id)} aria-label={t('打开 {title}', { title: item.alias || item.title })}>
        <Media item={item} />
        <span className="md-footage-open"><Icon name="play" size={12} fill /></span>
      </button>
      <div className="md-footage-body">
        <button type="button" className="md-footage-title" onClick={() => openItem(item.id)}>{item.alias || item.title}</button>
        {item.alias ? <small className="md-footage-origin" title={item.title}>{item.title}</small> : null}
        <small className="md-footage-meta">{metaOf(item)}</small>
        {editing ? (
          <input
            className="md-footage-alias-input"
            autoFocus
            value={value}
            onChange={event => setValue(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') { setValue(item.alias ?? ''); setEditing(false) }
            }}
            placeholder={t('素材名，例如 教父_葬礼搭肩与眼神')}
          />
        ) : (
          <button type="button" className="md-footage-alias" onClick={() => { setValue(item.alias ?? ''); setEditing(true) }}>
            {item.alias ? t('改素材名') : t('加素材名')}
          </button>
        )}
        <div className="md-footage-pools">
          <PoolChip on={poolsOf(item).includes('idea')} label={t('灵感')} onClick={() => onTogglePool(item, 'idea')} />
          <PoolChip on={poolsOf(item).includes('footage')} label={t('素材')} onClick={() => onTogglePool(item, 'footage')} />
        </div>
      </div>
    </article>
  )
}

export function FootageView() {
  const items = useDesk(s => s.state?.items) ?? EMPTY_LIST
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  const list = React.useMemo(() => items
    .filter(item => poolsOf(item).includes('footage'))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [items])
  const keyword = query.trim().toLowerCase()
  const shown = keyword
    ? list.filter(item => `${item.title} ${item.clip?.title ?? ''} ${item.body ?? ''}`.toLowerCase().includes(keyword))
    : list

  // 老数据里已经有视频，但还没进过素材库：给一个一键搬过来的入口
  const migratable = React.useMemo(() => items.filter(item => {
    const pools = poolsOf(item)
    return pools.includes('idea') && !pools.includes('footage') && Boolean(item.clip?.video || item.kind === 'video')
  }), [items])

  const totalMs = list.reduce((sum, item) => sum + (Number(item.clip?.video?.dur) || 0), 0)

  const togglePool = async (item, pool) => {
    const pools = poolsOf(item)
    const next = pools.includes(pool) ? pools.filter(row => row !== pool) : [...pools, pool]
    if (!next.length) {
      toast(t('至少要留在一个池里'), { error: true })
      return
    }
    try {
      await dispatchOps([{ op: 'update_item', id: item.id, pools: next }], { label: t('调整素材分区') })
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  const migrate = async () => {
    setBusy(true)
    try {
      for (const item of migratable) {
        await dispatchOps([{ op: 'update_item', id: item.id, pools: ['idea', 'footage'] }], { label: t('把视频加入素材库'), silent: true })
      }
      await loadDesk()
      toast(t('已把 {n} 条视频加入素材库', { n: migratable.length }))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="md-home md-footage">
      <div className="md-home-main">
        <header className="md-footage-head">
          <div>
            <h1>{t('素材')}</h1>
            <p>
              {t('{n} 条片源', { n: list.length })}
              {totalMs ? ` · ${t('共 {time}', { time: clock(totalMs) })}` : ''}
              {' · '}
              {t('给剪辑用，不参与写稿')}
            </p>
          </div>
          <span className="md-grow" />
          {migratable.length ? (
            <button type="button" className="md-btn is-small" disabled={busy} onClick={migrate}>
              <Icon name="save" size={13} />{busy ? t('搬运中…') : t('把已有视频加进来（{n}）', { n: migratable.length })}
            </button>
          ) : null}
          <input
            className="md-footage-search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('搜索片名、正文…')}
          />
          <button type="button" className="md-btn is-primary is-small" onClick={() => openCapture('link')}>
            <Icon name="plus" size={13} />{t('加片源')}
          </button>
        </header>

        {shown.length ? (
          <div className="md-footage-grid">
            {shown.map(item => (
              <FootageCard key={item.id} item={item} onTogglePool={togglePool} />
            ))}
          </div>
        ) : (
          <div className="md-footage-empty">
            <Icon name="film" size={26} />
            <b>{keyword ? t('没有匹配的片源') : t('素材库还是空的')}</b>
            <p>{keyword ? t('换个词试试。') : t('粘贴一个视频链接，收藏时选「片源」；也可以把已有的视频一键搬进来。')}</p>
            {keyword ? null : <button type="button" className="md-btn is-primary" onClick={() => openCapture('link')}>{t('加第一条片源')}</button>}
          </div>
        )}
      </div>
    </div>
  )
}
