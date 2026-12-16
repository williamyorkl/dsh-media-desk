// 风格库：收藏博主 → 一源一卡的素材（灵感只做来源信息）→ 用 REA Video 拆单条视频。
// 旧的写作风格预设和写作规则搬到写稿顶栏的「写作风格与规则」里，不在这一页。
import React from 'react'
import {
  addCreator, addCreatorVideo, analyzeCreatorVideo, deleteCreator, deleteCreatorVideo,
  creatorVideoFromSource, fetchCreatorVideo, matchCreatorInspirations, mediaSrc, openCreatorVideoReport, openItem, retryCreatorVideoClip,
  setDesk, toast, unlinkCreatorInspiration, updateCreator, useDesk,
} from './desk.js'
import { lang, t, useLang } from './i18n.js'
import { extractUrl } from '../src/url.js'
import { Dialog, Icon, IconButton } from './ui.jsx'
import { hash } from './util.js'
import { buildCreatorSources } from './sourced.js'

const PLATFORM_LABELS = {
  xiaohongshu: '小红书',
  douyin: '抖音',
  bilibili: 'B站',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  x: 'X',
  wechat: '公众号',
  channels: '视频号',
  web: '网页',
}

function platformLabel(platform) {
  return t(PLATFORM_LABELS[platform] ?? platform ?? '网页')
}

function platformFromUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase()
    if (host.includes('xiaohongshu') || host.includes('xhslink')) return 'xiaohongshu'
    if (host.includes('douyin')) return 'douyin'
    if (host.includes('bilibili') || host === 'b23.tv') return 'bilibili'
    if (host.includes('youtube') || host === 'youtu.be') return 'youtube'
    if (host.includes('tiktok')) return 'tiktok'
    if (host.includes('instagram')) return 'instagram'
    if (host === 'x.com' || host.includes('twitter')) return 'x'
    if (host.includes('weixin')) return 'wechat'
    return 'web'
  } catch {
    return 'web'
  }
}

function mmss(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function compactNumber(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return ''
  try {
    return new Intl.NumberFormat(lang() === 'en' ? 'en-US' : 'zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
  } catch {
    return String(n)
  }
}

function videoDuration(video) {
  const clipDur = Number(video?.clip?.video?.dur)
  if (Number.isFinite(clipDur) && clipDur > 0) return clipDur / 1000
  const reaDur = Number(video?.analysis?.rea?.source?.duration)
  return Number.isFinite(reaDur) && reaDur > 0 ? reaDur : 0
}

function firstViral(video) {
  return video?.analysis?.insights?.viral?.[0] ?? null
}

function videoStatus(video) {
  if (video.analysis?.status === 'done') return { key: 'done', label: t('已拆解') }
  if (video.analysis?.status === 'running') return { key: 'running', label: t('拆解中') }
  if (video.analysis?.status === 'error') return { key: 'error', label: t('拆解失败') }
  if (video.clip?.status === 'error') return { key: 'error', label: t('抓取失败') }
  if (video.clip?.status === 'running' || video.clip?.status === 'queued') return { key: 'running', label: t('抓取中') }
  if (video.clip?.video?.src) return { key: 'ready', label: t('待拆解') }
  if (video.clip?.status === 'done') return { key: 'empty', label: t('没有视频') }
  return { key: 'empty', label: t('待抓取') }
}

function inspirationTitle(item) {
  return item?.clip?.title || item?.title || t('未命名灵感')
}

function inspirationPlatform(item) {
  const known = item?.clip?.platform || item?.platform
  if (known) return platformLabel(known)
  const url = item?.url || extractUrl(`${item?.title ?? ''}\n${item?.body ?? ''}`)
  return platformLabel(url ? platformFromUrl(url) : 'web')
}

function inspirationPoster(item) {
  const poster = item?.clip?.video?.poster || item?.clip?.images?.[0]?.src || item?.media?.poster || ''
  if (poster) return poster
  const src = item?.media?.src || ''
  return src && !/\.(?:mp4|mov|webm|m4v)(?:\?|$)/i.test(src) ? src : ''
}

function isBusyVideo(video) {
  return video.clip?.status === 'running' || video.clip?.status === 'queued' || video.analysis?.status === 'running'
}

function statusKey(video) {
  return `${video.clip?.status ?? ''}|${video.clip?.updatedAt ?? video.updatedAt ?? ''}|${video.analysis?.status ?? ''}|${video.analysis?.finishedAt ?? ''}`
}

/** 后台抓取/拆解在轮询时只更新真正有变化的条目，避免每 2 秒把整棵风格库重画一遍。 */
function useLiveVideos(videos) {
  const busyIds = videos.filter(isBusyVideo).map(video => video.id).join(',')
  React.useEffect(() => {
    if (!busyIds) return undefined
    const ids = busyIds.split(',')
    let alive = true
    let timer = null
    const tick = async () => {
      try {
        const answers = await Promise.all(ids.map(id => fetchCreatorVideo(id).catch(() => null)))
        if (!alive) return
        const updates = new Map(answers.filter(row => row?.video).map(row => [row.video.id, row.video]))
        setDesk((state) => {
          let changed = false
          const next = (state.state.creatorVideos ?? []).map((row) => {
            const hit = updates.get(row.id)
            if (!hit) return row
            const rowKey = `${row.clip?.status ?? ''}|${row.clip?.updatedAt ?? row.updatedAt ?? ''}|${row.analysis?.status ?? ''}|${row.analysis?.finishedAt ?? ''}`
            if (rowKey === statusKey(hit)) return row
            changed = true
            return { ...row, ...hit, clip: { ...row.clip, ...hit.clip } }
          })
          return changed ? { state: { ...state.state, creatorVideos: next } } : state
        })
      } catch { /* 网络抖动下一轮再试 */ }
      if (alive) timer = setTimeout(tick, 1800)
    }
    tick()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [busyIds])
}

function editCreator(creator) {
  setDesk({
    dialog: {
      title: t('编辑博主'),
      initial: { name: creator.name, url: creator.url ?? '', note: creator.note ?? '' },
      fields: [
        { name: 'name', label: t('名字'), required: true },
        { name: 'url', label: t('主页链接'), placeholder: 'https://' },
        { name: 'note', label: t('备注（可选）'), type: 'textarea', rows: 2, placeholder: t('这个博主要学什么？比如：开头 3 秒的钩子、松弛的口播。') },
      ],
      onSubmit: (values) => {
        updateCreator({ id: creator.id, name: values.name, url: values.url, note: values.note })
      },
    },
  })
}

function confirmDeleteCreator(creator, videoCount) {
  setDesk({
    dialog: {
      title: t('删除博主「{name}」', { name: creator.name }),
      fields: [{ name: 'hint', type: 'hidden', label: t('博主下面的 {n} 条视频和拆解结果也会一起删掉。', { n: videoCount }) }],
      submitLabel: t('删除'),
      onSubmit: () => deleteCreator(creator.id),
    },
  })
}

function confirmDeleteVideo(video) {
  setDesk({
    dialog: {
      title: t('删除这条视频？'),
      fields: [{ name: 'hint', type: 'hidden', label: t('视频和它的 REA 拆解结果会一起从风格库里删掉。') }],
      submitLabel: t('删除'),
      onSubmit: () => deleteCreatorVideo(video.id),
    },
  })
}

function CreatorAvatar({ creator, large = false }) {
  const initial = (creator.name || '?').slice(0, 1).toUpperCase()
  return (
    <span className={`md-slib-avatar tone-${hash(creator.id) % 6} ${large ? 'is-large' : ''}`} aria-hidden="true">
      {creator.avatar ? <img src={creator.avatar} alt="" /> : initial}
    </span>
  )
}

function CollectDialog({ initialTab = 'creator', initialCreatorId = null, onClose }) {
  useLang()
  const creators = useDesk(s => s.state.creators ?? [])
  const [tab, setTab] = React.useState(initialTab)
  const [url, setUrl] = React.useState('')
  const [name, setName] = React.useState('')
  const [note, setNote] = React.useState('')
  const [videoUrl, setVideoUrl] = React.useState('')
  const [videoTitle, setVideoTitle] = React.useState('')
  const [owner, setOwner] = React.useState(initialCreatorId || creators[0]?.id || '__new__')
  const [newName, setNewName] = React.useState('')
  const [newUrl, setNewUrl] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    const creatorLink = extractUrl(url)
    const videoLink = extractUrl(videoUrl)
    if (tab === 'creator' && !creatorLink) {
      toast(t('没找到链接，请贴一条链接或包含链接的分享文案'), { error: true })
      return
    }
    if (tab === 'post' && !videoLink) {
      toast(t('没找到链接，请贴一条链接或包含链接的分享文案'), { error: true })
      return
    }
    setBusy(true)
    if (tab === 'creator') {
      const data = await addCreator({ url: creatorLink, name, note })
      setBusy(false)
      if (data) onClose()
      return
    }
    let creatorId = owner
    if (creatorId === '__new__') {
      if (!newName.trim()) {
        setBusy(false)
        return
      }
      let profileLink = ''
      if (newUrl.trim()) {
        profileLink = extractUrl(newUrl)
        if (!profileLink) {
          toast(t('没找到链接，请贴一条链接或包含链接的分享文案'), { error: true })
          setBusy(false)
          return
        }
      }
      const created = await addCreator({ name: newName, url: profileLink, platform: platformFromUrl(videoLink) })
      if (!created) {
        setBusy(false)
        return
      }
      creatorId = created.creatorId
    }
    const added = await addCreatorVideo({ creatorId, url: videoLink, title: videoTitle })
    setBusy(false)
    if (added) onClose()
  }
  return (
    <Dialog title={t('收藏到风格库')} onClose={onClose} width={520}>
      <div className="md-capture-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'creator'} className={tab === 'creator' ? 'is-on' : ''} onClick={() => setTab('creator')}>{t('博主主页')}</button>
        <button type="button" role="tab" aria-selected={tab === 'post'} className={tab === 'post' ? 'is-on' : ''} onClick={() => setTab('post')}>{t('单条 Post')}</button>
      </div>
      <form className="md-form" onSubmit={submit}>
        {tab === 'creator' ? (
          <>
            <label className="md-field">
              <span>{t('主页链接')}</span>
              <input type="text" inputMode="url" required value={url} onChange={e => setUrl(e.target.value)} placeholder={t('粘贴主页链接或整段分享文案')} />
              <small>{t('可以直接粘贴整段分享文案，系统会自动提取链接并抓取主页。支持小红书、抖音、B 站、YouTube、TikTok、Instagram、X。')}</small>
            </label>
            <label className="md-field">
              <span>{t('博主名字（可选）')}</span>
              <input value={name} onChange={e => setName(e.target.value)} placeholder={t('不填就用主页里的账号名')} />
            </label>
            <label className="md-field">
              <span>{t('备注（可选）')}</span>
              <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={t('这个博主要学什么？')} />
            </label>
          </>
        ) : (
          <>
            <label className="md-field">
              <span>{t('视频链接')}</span>
              <input type="text" inputMode="url" required value={videoUrl} onChange={e => setVideoUrl(e.target.value)} placeholder={t('粘贴视频链接或整段分享文案')} />
              <small>{t('可以直接粘贴整段分享文案，系统会自动提取链接；视频会挂到下面的博主下并自动抓取原视频。')}</small>
            </label>
            <label className="md-field">
              <span>{t('挂到哪个博主')}</span>
              <select value={owner} onChange={e => setOwner(e.target.value)}>
                {creators.map(creator => <option key={creator.id} value={creator.id}>{creator.name} · {platformLabel(creator.platform)}</option>)}
                <option value="__new__">{t('新增一位博主')}</option>
              </select>
            </label>
            {owner === '__new__' ? (
              <div className="md-slib-new-creator">
                <label className="md-field">
                  <span>{t('博主名字')}</span>
                  <input required value={newName} onChange={e => setNewName(e.target.value)} placeholder={t('比如：阿哲不加班')} />
                </label>
                <label className="md-field">
                  <span>{t('博主主页（可选）')}</span>
                  <input type="text" inputMode="url" value={newUrl} onChange={e => setNewUrl(e.target.value)} placeholder={t('粘贴主页链接或分享文案')} />
                </label>
              </div>
            ) : null}
            <label className="md-field">
              <span>{t('视频标题（可选）')}</span>
              <input value={videoTitle} onChange={e => setVideoTitle(e.target.value)} placeholder={t('不填就等原视频抓取后自动补上')} />
            </label>
          </>
        )}
        <div className="md-form-foot">
          <span style={{ flex: 1 }} />
          <button type="button" className="md-btn" onClick={onClose}>{t('取消')}</button>
          <button type="submit" className="md-btn is-primary" disabled={busy}>
            {busy ? (tab === 'creator' ? t('正在抓取主页…') : t('保存中…')) : tab === 'creator' ? t('收藏博主') : t('挂上视频')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function CreatorCard({ creator, sources = [], linkedCount = 0, onOpen }) {
  const cover = sources.map(source => source.cover).find(Boolean) || ''
  const analyzed = sources.filter(source => source.video?.analysis?.status === 'done').length
  const open = (event) => {
    if (event?.key && event.key !== 'Enter' && event.key !== ' ') return
    event?.preventDefault?.()
    onOpen()
  }
  return (
    <article className="md-slib-creator" role="button" tabIndex={0} onClick={open} onKeyDown={open} aria-label={t('查看 {name} 的素材', { name: creator.name })}>
      <div className="md-slib-creator-cover">
        {cover ? <img src={mediaSrc(cover)} alt="" loading="lazy" /> : <span className={`md-slib-cover-initial tone-${hash(creator.id) % 6}`} aria-hidden="true">{(creator.name || '?').slice(0, 1)}</span>}
        <span className="md-slib-cover-badge">{t('{n} 条素材', { n: sources.length })}</span>
      </div>
      <div className="md-slib-creator-body">
        <div className="md-slib-creator-row">
          <CreatorAvatar creator={creator} />
          <span className="md-slib-creator-copy">
            <strong>{creator.name}</strong>
            <small>{platformLabel(creator.platform)}{creator.handle ? ` · ${creator.handle}` : ''}</small>
          </span>
          <span className="md-slib-creator-arrow" aria-hidden="true"><Icon name="chevR" size={15} /></span>
        </div>
        {creator.note || creator.bio ? <p className="md-slib-creator-note">{creator.note || creator.bio}</p> : null}
        <div className="md-slib-creator-foot">
          <span>{analyzed ? t('已拆解 {n} 条', { n: analyzed }) : t('还没有拆解')}</span>
          {linkedCount ? <span>{t('来源灵感 {n} 条', { n: linkedCount })}</span> : null}
          {sources.some(source => source.video && isBusyVideo(source.video)) ? <span className="md-slib-live-dot">{t('后台处理中')}</span> : null}
        </div>
      </div>
    </article>
  )
}

function SourceCard({ source, onOpen, onAnalyze, onDragStart, onDragEnd, dragging }) {
  const video = source.video
  const item = source.item
  const status = video
    ? videoStatus(video)
    : { key: source.hasVideo ? 'ready' : 'empty', label: source.hasVideo ? t('待拆解') : t('没有视频') }
  const hit = video ? firstViral(video) : null
  const duration = video ? videoDuration(video) : Number(source.clip?.video?.dur) > 0 ? Number(source.clip.video.dur) / 1000 : 0
  const raw = video?.clip?.video?.poster || item?.clip?.video?.poster || ''
  const itemCount = source.items.length
  const open = (event) => {
    if (event?.key && event.key !== 'Enter' && event.key !== ' ') return
    if (event && event.target !== event.currentTarget) return
    event?.preventDefault?.()
    if (video) onOpen(video.id)
    else if (source.hasVideo) onAnalyze(source)
  }
  return (
    <article
      className={`md-slib-video-card md-slib-source-card ${status.key === 'done' ? 'is-done' : ''} ${dragging ? 'is-dragging' : ''}`}
      role="button" tabIndex={0} onClick={open} onKeyDown={open}
      aria-label={video
        ? t('查看视频拆解：{title}', { title: source.title || t('未命名视频') })
        : t('拆解这条素材：{title}', { title: source.title || t('未命名素材') })}
    >
      <div className="md-slib-video-cover">
        {raw ? <img src={mediaSrc(raw)} alt="" loading="lazy" /> : <span className={`md-slib-cover-initial tone-${hash(source.key) % 6}`} aria-hidden="true"><Icon name="film" size={30} /></span>}
        <span
          className="md-slib-source-drag" draggable title={t('拖到拆解区')} aria-label={t('拖动这条素材')}
          onClick={event => event.stopPropagation()}
          onDragStart={event => { event.stopPropagation(); onDragStart?.(event, source) }}
          onDragEnd={event => { event.stopPropagation(); onDragEnd?.() }}
        ><Icon name="grip" size={14} /></span>
        {source.hasVideo ? <span className="md-slib-video-play" aria-hidden="true"><Icon name="play" size={12} fill /></span> : null}
        {duration ? <span className="md-slib-video-duration">{mmss(duration)}</span> : null}
      </div>
      <div className="md-slib-video-body">
        <span className={`md-slib-status is-${status.key}`}>{status.label}</span>
        <strong>{source.title || t('未命名素材')}</strong>
        <small>{platformLabel(source.platform)}</small>
        {hit ? <p className="md-slib-video-hit"><b>{t('爆点')}</b> {mmss(hit.start)} · {hit.label}</p> : null}
        {itemCount ? (
          <button
            type="button" className="md-slib-source-origin"
            onClick={event => { event.stopPropagation(); openItem(item.id) }}
            title={t('打开来源灵感')}
          >
            <Icon name="link" size={11} />{itemCount > 1 ? t('关联 {n} 条灵感', { n: itemCount }) : t('关联灵感')}
          </button>
        ) : null}
        {!video && source.hasVideo ? (
          <button
            type="button" className="md-slib-source-analyze"
            onClick={event => { event.stopPropagation(); onAnalyze(source) }}
          >
            <Icon name="bolt" size={12} />{t('拆解这条素材')}
          </button>
        ) : null}
      </div>
    </article>
  )
}

function TimeChip({ start, end, onSeek }) {
  return (
    <button type="button" className="md-slib-time" onClick={() => onSeek(start)} title={t('跳到视频的这一段')}>
      {mmss(start)}{end && end > start ? `–${mmss(end)}` : ''}
    </button>
  )
}

function AnalysisPanel({ video, onSeek }) {
  const analysis = video.analysis
  const clip = video.clip
  const fetching = clip?.status === 'running' || clip?.status === 'queued'
  if (fetching) {
    return (
      <div className="md-slib-analysis-state">
        <span className="md-slib-kicker"><span className="md-slib-pulse" aria-hidden="true" />{t('正在抓取原视频')}</span>
        <b>{t('先把视频抓下来')}</b>
        <p>{t('抓取完成后就能用 REA Video 看镜头、字幕、包装和声音。')}</p>
        <div className="md-slib-skeleton"><i /><i /><i /><i /></div>
      </div>
    )
  }
  if (clip?.status === 'error') {
    return (
      <div className="md-slib-analysis-state">
        <b>{t('原视频没抓下来')}</b>
        <p>{clip.error || t('复制原链接，确认这条内容公开可见后再试。')}</p>
        <button type="button" className="md-btn is-small" onClick={() => retryCreatorVideoClip(video.id)}><Icon name="refresh" size={13} />{t('重新抓取')}</button>
      </div>
    )
  }
  if (!clip?.video?.src) {
    return (
      <div className="md-slib-analysis-state">
        <b>{t('这条链接里没有可用的视频')}</b>
        <p>{t('REA Video 需要视频文件。可以换一条有视频的 Post，或者到原链接确认内容是不是视频。')}</p>
      </div>
    )
  }
  if (analysis?.status === 'running') {
    return (
      <div className="md-slib-analysis-state">
        <span className="md-slib-kicker"><span className="md-slib-pulse" aria-hidden="true" />{t('REA Video 正在进行逆向拆解')}</span>
        <b>{t('先看镜头和声音，再归纳内容策略')}</b>
        <p>{t('这一步可能要几分钟。可以先关掉窗口，完成后回来再看。')}</p>
        <div className="md-slib-skeleton"><i /><i /><i /><i /><i /><i /></div>
      </div>
    )
  }
  if (analysis?.status === 'error') {
    return (
      <div className="md-slib-analysis-state">
        <b>{t('这次拆解没完成')}</b>
        <p>{analysis.error || t('可以重新拆解一次；如果一直失败，先在终端确认 rea-video 能正常运行。')}</p>
        <button type="button" className="md-btn is-primary is-small" onClick={() => analyzeCreatorVideo(video.id, { force: true })}><Icon name="refresh" size={13} />{t('重新拆解')}</button>
      </div>
    )
  }
  if (analysis?.status !== 'done' || !analysis.insights) {
    return (
      <div className="md-slib-analysis-cta">
        <span className="md-slib-cta-icon" aria-hidden="true"><Icon name="spark" size={22} /></span>
        <b>{t('用 REA Video 拆解这条视频')}</b>
        <p>{t('先看镜头、字幕、包装和声音，再归纳出：')}</p>
        <ul>
          <li>{t('哪一段最能抓人、为什么爆')}</li>
          <li>{t('哪一段会引起共鸣')}</li>
          <li>{t('整条视频的结构')}</li>
          <li>{t('博主的表达方式')}</li>
        </ul>
        <button type="button" className="md-btn is-primary" onClick={() => analyzeCreatorVideo(video.id)}><Icon name="bolt" size={14} />{t('拆解这条视频')}</button>
        <small>{t('只依据 REA Video 的镜头、字幕、包装和声音，不会编造播放数据。')}</small>
      </div>
    )
  }
  const { insights, rea, insightSource, model, modelError, engineVersion } = analysis
  const vlm = rea?.summary?.vlm
  const vlmText = !vlm || vlm === 'off' || vlm === 'not_configured'
    ? t('画面识别未开启')
    : vlm === 'ok' ? t('画面识别已开启')
      : vlm === 'partial' ? t('画面识别部分开启')
        : vlm === 'failed' ? t('画面识别未生效')
          : vlm
  return (
    <div className="md-slib-analysis">
      <section className="md-slib-summary">
        <span className="md-slib-kicker">{t('一句话拆解')}</span>
        <p>{insights.summary || t('这条视频的结构已经拆出，一句话概括还没生成。')}</p>
      </section>

      <section className="md-slib-section">
        <header className="md-slib-section-head">
          <h3>{t('哪一段爆')}</h3>
          <small>{insights.viral?.length ? t('点时间跳到原视频') : ''}</small>
        </header>
        {insights.viral?.length ? insights.viral.map((item, index) => (
          <article key={`${item.start}-${index}`} className="md-slib-burst">
            <header>
              <TimeChip start={item.start} end={item.end} onSeek={onSeek} />
              <span className="md-slib-burst-label">{item.label}</span>
            </header>
            {item.quote ? <blockquote>{item.quote}</blockquote> : null}
            <div className="md-slib-why">
              <b>{t('为什么爆')}</b>
              <p>{item.why || t('待确认：REA 材料里还没有足够信息说明这里为什么有效。')}</p>
            </div>
            {item.evidence ? <small className="md-slib-evidence">{t('依据：{text}', { text: item.evidence })}</small> : null}
          </article>
        )) : <p className="md-slib-empty-line">{t('还没有识别到明确的爆点段。')}</p>}
      </section>

      <section className="md-slib-section">
        <header className="md-slib-section-head">
          <h3>{t('哪一段引起共鸣')}</h3>
          <small>{insights.resonance?.length ? t('哪句话会让观众觉得说的是自己') : ''}</small>
        </header>
        {insights.resonance?.length ? insights.resonance.map((item, index) => (
          <article key={`${item.start}-${index}`} className="md-slib-resonance">
            <header>
              <TimeChip start={item.start} end={item.end} onSeek={onSeek} />
              <span className="md-slib-resonance-label">{item.label}</span>
            </header>
            {item.quote ? <blockquote>{item.quote}</blockquote> : null}
            {item.why ? <p>{item.why}</p> : null}
          </article>
        )) : <p className="md-slib-empty-line">{t('没有从这条视频里识别到明确的共鸣段。')}</p>}
      </section>

      <section className="md-slib-section">
        <header className="md-slib-section-head">
          <h3>{t('视频结构')}</h3>
          <small>{t('按原片时间顺序')}</small>
        </header>
        {insights.structure?.length ? (
          <>
            <div className="md-slib-timeline" aria-hidden="true">
              {insights.structure.map((item, index) => (
                <button
                  type="button" tabIndex={-1} key={`${item.start}-${index}`}
                  style={{ flexGrow: Math.max(0.3, item.end - item.start), opacity: 0.45 + (index % 3) * 0.2 }}
                  onClick={() => onSeek(item.start)} title={`${mmss(item.start)} · ${item.label}`}
                />
              ))}
            </div>
            <ol className="md-slib-structure-list">
              {insights.structure.map((item, index) => (
                <li key={`${item.start}-${index}`}>
                  <TimeChip start={item.start} end={item.end} onSeek={onSeek} />
                  <div>
                    <b>{item.label}</b>
                    <p>{item.description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </>
        ) : <p className="md-slib-empty-line">{t('还没有拆出明确的段落结构。')}</p>}
      </section>

      <section className="md-slib-section">
        <header className="md-slib-section-head">
          <h3>{t('表达方式')}</h3>
          <small>{t('语气、句式、节奏与包装')}</small>
        </header>
        {insights.expression?.length ? (
          <div className="md-slib-expression">
            {insights.expression.map((item, index) => (
              <article key={`${item.aspect}-${index}`}>
                <span>{item.aspect}</span>
                <p>{item.detail}</p>
              </article>
            ))}
          </div>
        ) : <p className="md-slib-empty-line">{t('还没有拆出表达方式。')}</p>}
      </section>

      <div className="md-slib-analysis-foot">
        <span>{insightSource === 'model' ? t('AI 归纳：{model}', { model: model || '—' }) : t('AI 归纳未完成，以下由 REA 结构自动提取')}</span>
        {modelError && insightSource !== 'model' ? <span title={modelError}>{t('模型调用失败')}</span> : null}
        <span>{engineVersion ? `REA Video ${engineVersion}` : 'REA Video'}</span>
        <span>{vlmText}</span>
      </div>

      <details className="md-slib-rea-raw">
        <summary>{t('REA Video 的原始判断')}</summary>
        {rea?.summary?.verdict ? <p>{rea.summary.verdict}</p> : null}
        {rea?.story?.hook ? <p><b>{t('开头怎么抓人')}</b>{rea.story.hook}</p> : null}
        {rea?.story?.highlights?.length ? (
          <>
            <b>{t('核心看点')}</b>
            <ul>{rea.story.highlights.map((row, index) => <li key={index}>{row}</li>)}</ul>
          </>
        ) : null}
      </details>
    </div>
  )
}

function VideoDialog({ video, creator, onClose }) {
  useLang()
  const modalOpen = useDesk(s => Boolean(s.dialog))
  const videoRef = React.useRef(null)
  const analysis = video.analysis
  const clip = video.clip
  const fetching = clip?.status === 'running' || clip?.status === 'queued'
  const analyzing = analysis?.status === 'running'
  const canAnalyze = Boolean(clip?.video?.src) && !fetching && !analyzing
  const seek = (seconds) => {
    const el = videoRef.current
    if (!el) return
    el.currentTime = Math.max(0, Number(seconds) || 0)
    el.play().catch(() => {})
  }
  const duration = videoDuration(video)
  return (
    <Dialog title={t('视频拆解')} onClose={() => { if (!modalOpen) onClose() }} width="min(1120px, 100%)">
      <div className="md-slib-video-dialog">
        <div className="md-slib-video-left">
          <div className="md-slib-player">
            {clip?.video?.src ? (
              <video ref={videoRef} src={mediaSrc(clip.video.src)} poster={clip.video.poster ? mediaSrc(clip.video.poster) : undefined} controls playsInline preload="metadata" />
            ) : (
              <div className="md-slib-player-empty">
                {fetching ? <span className="md-shimmer">{t('正在抓取原视频…')}</span> : <span>{t('没有可播放的视频')}</span>}
              </div>
            )}
          </div>
          <h2 className="md-slib-dialog-title">{video.title || t('未命名视频')}</h2>
          <div className="md-slib-dialog-meta">
            {creator ? <span>{creator.name}</span> : null}
            <span>{platformLabel(video.platform)}</span>
            {duration ? <span>{mmss(duration)}</span> : null}
            {video.url ? <a className="md-slib-outlink" href={video.url} target="_blank" rel="noreferrer">{t('打开原链接')}<Icon name="upRight" size={12} /></a> : null}
          </div>
          <div className="md-slib-dialog-actions">
            {clip?.status === 'error' ? (
              <button type="button" className="md-btn is-primary is-small" onClick={() => retryCreatorVideoClip(video.id)}><Icon name="refresh" size={13} />{t('重新抓取')}</button>
            ) : (
              <button type="button" className="md-btn is-primary is-small" disabled={!canAnalyze} onClick={() => analyzeCreatorVideo(video.id, { force: Boolean(analysis?.status === 'done') })}>
                <Icon name={analysis?.status === 'done' ? 'refresh' : 'bolt'} size={13} />
                {fetching ? t('原视频抓取中…') : analyzing ? t('拆解中…') : analysis?.status === 'done' ? t('重新拆解') : t('拆解这条视频')}
              </button>
            )}
            {analysis?.status === 'done' ? (
              <button type="button" className="md-btn is-small" onClick={() => openCreatorVideoReport(video.id)}><Icon name="upRight" size={13} />{t('打开完整报告')}</button>
            ) : null}
            <span className="md-grow" />
            <IconButton icon="trash" label={t('删除这条视频')} onClick={() => confirmDeleteVideo(video)} />
          </div>
        </div>
        <div className="md-slib-video-right">
          <AnalysisPanel video={video} onSeek={seek} />
        </div>
      </div>
    </Dialog>
  )
}

function InspirationLink({ item, onUnlink }) {
  const poster = inspirationPoster(item)
  return (
    <article className="md-slib-insp">
      <button type="button" className="md-slib-insp-main" onClick={() => openItem(item.id)} title={t('打开这条灵感')}>
        <span className="md-slib-insp-thumb" aria-hidden="true">
          {poster ? <img src={mediaSrc(poster)} alt="" loading="lazy" /> : <Icon name={item.kind === 'video' ? 'film' : 'spark'} size={19} />}
        </span>
        <span className="md-slib-insp-copy">
          <strong>{inspirationTitle(item)}</strong>
          <small>{inspirationPlatform(item)}</small>
        </span>
        <Icon name="chevR" size={13} />
      </button>
      <IconButton icon="close" label={t('解除关联')} onClick={() => onUnlink?.(item.id)} />
    </article>
  )
}

function CreatorDetail({
  creator, sources = [], related = [], matching = false,
  onMatch, onBack, onAddVideo, onOpenVideo, onAnalyzeSource, onUnlink,
}) {
  useLang()
  const [draggingKey, setDraggingKey] = React.useState(null)
  const [dropHover, setDropHover] = React.useState(false)
  const analyzed = sources.filter(source => source.video?.analysis?.status === 'done').length
  const beginDrag = (event, source) => {
    if (!event?.dataTransfer) return
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData('application/x-media-desk-source', source.key)
    event.dataTransfer.setData('text/plain', source.key)
    setDraggingKey(source.key)
  }
  const endDrag = () => setDraggingKey(null)
  const dragOver = (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    setDropHover(true)
  }
  const drop = (event) => {
    event.preventDefault()
    setDropHover(false)
    setDraggingKey(null)
    const key = event.dataTransfer?.getData('application/x-media-desk-source') || event.dataTransfer?.getData('text/plain') || ''
    const source = sources.find(row => row.key === key)
    if (source) onAnalyzeSource?.(source)
  }
  return (
    <>
      <button type="button" className="md-back md-slib-back" onClick={onBack}><Icon name="chevL" size={13} />{t('返回风格库')}</button>
      <section className="md-tile md-slib-profile">
        <CreatorAvatar creator={creator} large />
        <div className="md-slib-profile-copy">
          <span className="md-slib-kicker">{platformLabel(creator.platform)}{creator.handle ? ` · ${creator.handle}` : ''}</span>
          <h1>{creator.name}</h1>
          {creator.note ? <p>{creator.note}</p> : null}
          {creator.bio ? <p className="md-slib-profile-bio">{creator.bio}</p> : null}
          <div className="md-slib-profile-stats">
            <span><b>{sources.length}</b> {t('条素材')}</span>
            <span><b>{analyzed}</b> {t('条已拆解')}</span>
            {creator.followers ? <span><b>{compactNumber(creator.followers)}</b> {t('粉丝')}</span> : null}
          </div>
        </div>
        <div className="md-slib-profile-actions">
          {creator.url ? <a className="md-btn is-small md-slib-link-btn" href={creator.url} target="_blank" rel="noreferrer"><Icon name="upRight" size={13} />{t('打开主页')}</a> : null}
          <button type="button" className="md-btn is-small md-slib-link-btn" onClick={onMatch} disabled={matching}>
            <Icon name="refresh" size={13} />{matching ? t('正在匹配…') : t('重新匹配灵感')}
          </button>
          <button type="button" className="md-btn is-primary is-small" onClick={onAddVideo}><Icon name="plus" size={13} />{t('添加视频')}</button>
          <IconButton icon="edit" label={t('编辑博主')} onClick={() => editCreator(creator)} />
          <IconButton icon="trash" label={t('删除博主')} onClick={() => confirmDeleteCreator(creator, sources.length)} />
        </div>
      </section>
      <section className="md-slib-videos" aria-label={t('素材')}>
        <header className="md-slib-videos-head">
          <h2>{t('素材')}</h2>
          <span>{t('拖素材到拆解区，或用卡片开始 REA 拆解')}</span>
          <span className="md-grow" />
          <div
            className={`md-slib-dropzone ${dropHover ? 'is-over' : ''}`}
            aria-label={t('REA 拆解区')}
            onDragEnter={event => { event.preventDefault(); setDropHover(true) }}
            onDragOver={dragOver}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropHover(false) }}
            onDrop={drop}
          >
            <Icon name="grip" size={13} />
            <span>{dropHover ? t('松手开始拆解') : t('拖素材到这里拆解')}</span>
          </div>
          <button type="button" className="md-pill is-small" onClick={onAddVideo}><Icon name="plus" size={12} />{t('挂一条视频')}</button>
        </header>
        {sources.length ? (
          <div className="md-slib-video-grid">
            {sources.map(source => (
              <SourceCard
                key={source.key}
                source={source}
                onOpen={onOpenVideo}
                onAnalyze={onAnalyzeSource}
                onDragStart={beginDrag}
                onDragEnd={endDrag}
                dragging={draggingKey === source.key}
              />
            ))}
          </div>
        ) : (
          <div className="md-slib-empty">
            <span className="md-slib-empty-icon" aria-hidden="true"><Icon name="film" size={24} /></span>
            <b>{t('这个博主还没有可拆解的素材')}</b>
            <p>{t('把想学的 Post 或视频链接挂进来；关联的灵感里有视频时，也会出现在这里。')}</p>
            <button type="button" className="md-btn is-primary is-small" onClick={onAddVideo}><Icon name="plus" size={13} />{t('添加第一条视频')}</button>
          </div>
        )}
      </section>
      {related.length ? (
        <section className="md-slib-videos md-slib-related" aria-label={t('其他相关灵感')}>
          <header className="md-slib-videos-head">
            <h2>{t('其他相关灵感')}</h2>
            <span>{t('关联到这位博主，但没有可拆解的视频，仅作参考')}</span>
          </header>
          <div className="md-slib-insp-grid">
            {related.map(item => <InspirationLink key={item.id} item={item} onUnlink={onUnlink} />)}
          </div>
        </section>
      ) : null}
    </>
  )
}

export function StyleView() {
  useLang()
  const creators = useDesk(s => s.state.creators ?? [])
  const videos = useDesk(s => s.state.creatorVideos ?? [])
  const items = useDesk(s => s.state.items ?? [])
  const reaAvailable = useDesk(s => s.reaAvailable)
  const [creatorId, setCreatorId] = React.useState(null)
  const [videoId, setVideoId] = React.useState(null)
  const [collect, setCollect] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [matchingId, setMatchingId] = React.useState(null)
  const attemptedMatch = React.useRef(new Set())
  useLiveVideos(videos)
  const activeCreator = creators.find(row => row.id === creatorId) ?? null
  const activeVideo = videos.find(row => row.id === videoId) ?? null
  const library = new Map(creators.map(creator => [creator.id, buildCreatorSources(
    videos.filter(video => video.creatorId === creator.id),
    items.filter(item => (item.creatorIds ?? []).includes(creator.id)),
  )]))
  const activeEntry = activeCreator ? library.get(activeCreator.id) : null
  const sourcesTotal = [...library.values()].reduce((sum, entry) => sum + entry.sources.length, 0)
  const analyzedTotal = [...library.values()].reduce((sum, entry) => sum + entry.sources.filter(source => source.video?.analysis?.status === 'done').length, 0)
  const matchCreator = async (id) => {
    if (!id) return
    setMatchingId(id)
    await matchCreatorInspirations(id)
    setMatchingId(null)
  }
  const analyzeSource = async (source) => {
    if (!activeCreator || !source) return
    if (source.video) {
      const video = source.video
      const skipAnalyze = video.analysis?.status === 'done'
        || video.analysis?.status === 'running'
        || video.clip?.status === 'running'
        || video.clip?.status === 'queued'
        || video.clip?.status === 'error'
        || !video.clip?.video?.src
      setVideoId(video.id)
      if (!skipAnalyze) await analyzeCreatorVideo(video.id)
      return
    }
    if (!source.item) return
    if (!source.hasVideo) {
      toast(t('这条素材里没有可拆解的视频'), { error: true })
      return
    }
    const made = await creatorVideoFromSource({ creatorId: activeCreator.id, itemId: source.item.id })
    if (!made?.videoId) return
    setVideoId(made.videoId)
    await analyzeCreatorVideo(made.videoId)
  }
  const unmatchedCreators = creators.filter(creator => !creator.lastMatchedAt).map(creator => creator.id).join(',')
  React.useEffect(() => {
    const need = creators.filter(creator => !creator.lastMatchedAt && !attemptedMatch.current.has(creator.id))
    if (!need.length) return undefined
    for (const creator of need) attemptedMatch.current.add(creator.id)
    ;(async () => {
      for (const creator of need) {
        setMatchingId(creator.id)
        await matchCreatorInspirations(creator.id)
      }
      setMatchingId(null)
    })()
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unmatchedCreators])
  const q = query.trim().toLowerCase()
  const shownCreators = q
    ? creators.filter(creator => [creator.name, creator.handle, platformLabel(creator.platform), creator.note, creator.bio].some(value => String(value ?? '').toLowerCase().includes(q)))
    : creators
  return (
    <div className="md-board-page md-slib-page">
      {!activeCreator ? (
        <>
          <section className="md-tile md-i-hero md-style-hero md-slib-hero">
            <div className="md-hero-copy">
              <h1 className="md-i-line">{t('收藏博主，')}<br />{t('拆解他们怎么拍出爆款。')}</h1>
              <p className="md-slib-lead">{t('喜欢一个博主，把他的主页存下来；想拆哪条素材，就把它挂到他下面，或从已关联的灵感开始，再用 REA Video 拆开。')}</p>
              <div className="md-hero-actions">
                <button type="button" className="md-pill is-primary" onClick={() => setCollect({ tab: 'creator' })}><Icon name="plus" size={14} />{t('收藏博主')}</button>
                <button type="button" className="md-pill" onClick={() => setCollect({ tab: 'post' })}><Icon name="film" size={14} />{t('添加视频')}</button>
              </div>
              <div className="md-slib-hero-stats">
                <span><b>{creators.length}</b> {t('位博主')}</span>
                <span><b>{sourcesTotal}</b> {t('条素材')}</span>
                <span><b>{analyzedTotal}</b> {t('条已拆解')}</span>
              </div>
            </div>
          </section>
          {reaAvailable === false ? (
            <div className="md-slib-warning"><Icon name="bolt" size={14} />{t('还没找到 rea-video 命令。可以先收藏博主和视频；装好 REA Video CLI 后就能拆解。')}</div>
          ) : null}
          {creators.length ? (
            <div className="md-slib-toolbar">
              <div>
                <h2>{t('收藏的博主')}</h2>
                <span>{t('共 {n} 位', { n: creators.length })}</span>
              </div>
              <label className="md-slib-search">
                <Icon name="search" size={14} />
                <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('搜博主、账号或备注')} aria-label={t('搜博主、账号或备注')} />
              </label>
            </div>
          ) : null}
          {creators.length ? (
            shownCreators.length ? (
              <div className="md-slib-creator-grid">
                {shownCreators.map(creator => (
                  <CreatorCard
                    key={creator.id}
                    creator={creator}
                    sources={library.get(creator.id)?.sources ?? []}
                    linkedCount={items.filter(item => (item.creatorIds ?? []).includes(creator.id)).length}
                    onOpen={() => setCreatorId(creator.id)}
                  />
                ))}
              </div>
            ) : (
              <div className="md-slib-empty">
                <b>{t('没有匹配的博主')}</b>
                <p>{t('换一个关键词，或者把想收藏的博主主页贴进来。')}</p>
              </div>
            )
          ) : (
            <div className="md-slib-empty md-slib-empty-large">
              <span className="md-slib-empty-icon" aria-hidden="true"><Icon name="user" size={26} /></span>
              <b>{t('还没有收藏博主')}</b>
              <p>{t('把喜欢的博主主页存进来，再把想学的 Post 挂到他下面。灵感库继续用来收帖子和观点。')}</p>
              <div className="md-slib-empty-actions">
                <button type="button" className="md-btn is-primary is-small" onClick={() => setCollect({ tab: 'creator' })}><Icon name="plus" size={13} />{t('收藏第一位博主')}</button>
                <button type="button" className="md-btn is-small" onClick={() => setCollect({ tab: 'post' })}><Icon name="film" size={13} />{t('先贴一条 Post')}</button>
              </div>
            </div>
          )}
        </>
      ) : (
        <CreatorDetail
          creator={activeCreator}
          sources={activeEntry?.sources ?? []}
          related={activeEntry?.related ?? []}
          matching={matchingId === activeCreator.id}
          onMatch={() => matchCreator(activeCreator.id)}
          onAnalyzeSource={analyzeSource}
          onUnlink={itemId => unlinkCreatorInspiration(activeCreator.id, itemId)}
          onBack={() => { setCreatorId(null); setVideoId(null) }}
          onAddVideo={() => setCollect({ tab: 'post', creatorId: activeCreator.id })}
          onOpenVideo={setVideoId}
        />
      )}
      {collect ? <CollectDialog initialTab={collect.tab} initialCreatorId={collect.creatorId ?? null} onClose={() => setCollect(null)} /> : null}
      {activeVideo ? <VideoDialog video={activeVideo} creator={creators.find(row => row.id === activeVideo.creatorId) ?? null} onClose={() => setVideoId(null)} /> : null}
    </div>
  )
}
