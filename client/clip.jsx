// 灵感原内容 + 深度拆解：上面是原帖，下面是「观点 → 知识点 → 可写什么」的扩散。
import React from 'react'
import GridLayout from 'react-grid-layout'
import { analyzeItem, assignProjects, dispatchOps, fetchClip, loadDesk, mediaSrc, ocrItem, saveLayout, setDesk, startClip, toast, transcribeItem, useDesk } from './desk.js'
import { t } from './i18n.js'
import { LAYOUT_DEFAULTS, PORTRAIT_RATIO, layoutProfileOf, normalizeClipGrid } from '../src/layout.js'
import { joinOcrLines } from '../src/ocr-text.js'
import { isFootageOnly, poolsOf } from '../src/pools.js'
import { useElementWidth } from './resize.js'
import { TagChips } from './tags.jsx'
import { Icon, IconButton, Skeleton } from './ui.jsx'

// useSyncExternalStore 的快照必须稳定：state 还没到时的空数组用同一个引用
const EMPTY_LIST = []

const NAME = { xiaohongshu: '小红书', youtube: 'YouTube', x: 'X', bilibili: 'B站', douyin: '抖音', web: '网页', wechat: '公众号' }
const POLL_MS = 1400
const COUNTS = [5, 10, 15, 20]

/** 轮询剪藏结果；结束后刷新整份状态。 */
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

function Media({ clip, running, failed, videoRef, onRetry, onOpenImage }) {
  const images = clip?.images ?? []
  // 公众号文章：正文和配图按原文顺序排下来
  if (clip?.article?.blocks?.length) {
    const blocks = clip.article.blocks
    return (
      <article className="md-clip-article">
        {clip.article.author || clip.article.publishedAt ? (
          <p className="md-clip-article-byline">
            {[clip.article.author, clip.article.publishedAt ? new Date(clip.article.publishedAt).toLocaleDateString('zh-CN') : ''].filter(Boolean).join(' · ')}
          </p>
        ) : null}
        {blocks.map((block, i) => block.type === 'image'
          ? (
            <button type="button" key={i} className="md-clip-article-img" title={t('点击看大图')} onClick={() => onOpenImage?.(block.src)}>
              <img src={block.src} alt={t('原文配图')} width={block.w || undefined} height={block.h || undefined} />
            </button>
          )
          : <p key={i}>{block.text}</p>)}
      </article>
    )
  }
  if (clip?.video) return <video ref={videoRef} src={mediaSrc(clip.video.src)} poster={clip.video.poster} controls playsInline preload="metadata" />
  // 还没拿到素材：先用一整块骨架按住位置
  if (running || !clip) return <Skeleton block label={t('正在下载原视频…')} />
  // 图文笔记：所有图片按框排成网格，一张不落，也不放大到溢出
  if (images.length) {
    const cols = images.length >= 5 ? 3 : images.length === 1 ? 1 : 2
    const rows = Math.ceil(images.length / cols)
    return (
      <div className={`md-clip-gallery ${images.length === 1 ? 'is-single' : ''}`} style={{ '--cols': cols, '--rows': rows }}>
        {images.map((row, i) => (
          <button type="button" key={row.src || i} className="md-clip-gallery-img" title={t('点击看大图')} onClick={() => onOpenImage?.(row.src)}>
            <img src={row.src} alt={t('原图 {n}', { n: i + 1 })} loading="lazy" />
          </button>
        ))}
      </div>
    )
  }
  if (running) return <div className="md-clip-wait"><span className="md-shimmer">{t('正在抓取原文…')}</span></div>
  if (failed) return (
    <div className="md-clip-wait">
      {t('没剪藏成功')}<small>{clip?.error}</small>
      {onRetry ? <button type="button" className="md-btn is-small" onClick={onRetry}>{t('重新抓取原文')}</button> : null}
    </div>
  )
  // 有链接却没抓到东西：给一个补救的入口，不用重新导入
  if (clip?.text && !clip?.video && !images.length) {
    return (
      <div className="md-clip-wait">
        {clip.text.length <= 200 ? t('只抓到了摘要，原文还没抓下来') : t('这条没有视频')}
        {onRetry ? <button type="button" className="md-btn is-small" onClick={onRetry}>{t('重新抓取原文')}</button> : null}
      </div>
    )
  }
  return <div className="md-clip-wait">{t('这条没有视频')}</div>
}

export function ClipTile({ item, open, onToggle }) {
  const [clip, setClip] = useClip(item)
  const [insight, setInsight] = React.useState(item.insight ?? null)
  const [analyzing, setAnalyzing] = React.useState(false)
  const [transcribing, setTranscribing] = React.useState(false)
  const [ocrBusy, setOcrBusy] = React.useState(false)
  const projects = useDesk(s => s.state?.projects) ?? EMPTY_LIST
  const [picked, setPicked] = React.useState([])
  const [pickOpen, setPickOpen] = React.useState(false)
  React.useEffect(() => { setPicked(item.projectIds ?? []) }, [item.projectIds])
  const toggleProject = async (projectId) => {
    const next = picked.includes(projectId) ? picked.filter(id => id !== projectId) : [...picked, projectId]
    setPicked(next)
    try {
      await assignProjects(item.id, next)
      loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }
  const [limit, setLimit] = React.useState(item.insight?.count ?? 5)
  const videoRef = React.useRef(null)
  const wrapRef = React.useRef(null)
  // 画幅：竖屏和横屏用两套网格，按素材自己的宽高比挑
  const layouts = useDesk(s => s.state?.layouts)
  const [ratio, setRatio] = React.useState(null)
  const videoSize = item.clip?.video
  React.useEffect(() => {
    setRatio(null)
    if (videoSize?.w && videoSize?.h) {
      setRatio(videoSize.w / videoSize.h)
      return undefined
    }
    if (item.media?.w && item.media?.h) {
      setRatio(item.media.w / item.media.h)
      return undefined
    }
    // 图文笔记没有尺寸：拿第一张图量一下，量不到就当横屏
    const first = (item.clip?.images ?? [])[0]?.src
    if (!first) return undefined
    let alive = true
    const probe = new Image()
    probe.onload = () => {
      if (alive && probe.naturalWidth && probe.naturalHeight) setRatio(probe.naturalWidth / probe.naturalHeight)
    }
    probe.src = first
    return () => { alive = false }
  }, [item.id, videoSize?.w, videoSize?.h, item.media?.w, item.media?.h, item.clip?.images])
  const portrait = ratio !== null && ratio < PORTRAIT_RATIO
  // 按媒体选排版档案：小红书视频 / 小红书图文 / 公众号 / 其他横竖屏
  const profile = clip?.profile
    ?? (clip?.status === 'running' && clip?.platform === 'xiaohongshu' && !clip?.video && !(clip?.images?.length) ? 'xhsVideo' : null)
    ?? layoutProfileOf({ platform: clip?.platform, video: clip?.video, images: clip?.images, article: clip?.article, portrait })
  const gridDefaults = LAYOUT_DEFAULTS[profile]
  const savedGrid = layouts?.[profile]
  const layout = React.useMemo(() => normalizeClipGrid(savedGrid, gridDefaults), [savedGrid, gridDefaults])
  const gridWidth = useElementWidth(wrapRef)
  const layoutRef = React.useRef(layout)
  layoutRef.current = layout
  const saveGrid = React.useCallback((next) => {
    const clean = normalizeClipGrid(next.map(row => ({ i: row.i, x: row.x, y: row.y, w: row.w, h: row.h })), gridDefaults)
    if (JSON.stringify(clean) === JSON.stringify(layoutRef.current)) return
    saveLayout(profile, clean)
      .then(data => { if (data?.state) setDesk({ state: data.state }) })
      .catch(err => toast(err.message, { error: true }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile])
  const seek = (start) => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = Math.max(0, Number(start) || 0)
    video.play().catch(() => {})
  }
  const transcript = clip?.transcript
  const mmss = (seconds) => {
    const total = Math.max(0, Math.round(Number(seconds) || 0))
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
  }
  const running = clip?.status === 'running'
  const failed = clip?.status === 'error'
  const label = clip?.platform ? t(NAME[clip.platform] ?? '网页') : ''
  const images = clip?.images ?? []

  React.useEffect(() => { setInsight(item.insight ?? null) }, [item.insight])

  const runAnalyze = React.useCallback(async (count = limit) => {
    setAnalyzing(true)
    try {
      const data = await analyzeItem(item.id, count)
      setInsight(data.insight)
      loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setAnalyzing(false)
    }
  }, [item.id, limit])

  const hasLink = Boolean(item.url || /https?:\/\/\S+/.test(item.body || ''))
  const footageOnly = isFootageOnly(item)
  React.useEffect(() => {
    if (insight || analyzing) return
    // 纯片源没有逐字稿，自动拆解只会拿标题瞎猜，跳过；要拆可以手动点
    if (footageOnly) return
    if (hasLink && clip?.status !== 'done') return
    runAnalyze(5)
  }, [clip?.status, insight, analyzing, hasLink, runAnalyze, footageOnly])

  const pickCount = (count) => {
    setLimit(count)
    runAnalyze(count)
  }

  const hasTranscript = Boolean(transcript?.segments?.length)
  // 原文配图：点开看大图（弹窗挂在根节点，不受格子 transform 的包含块影响）
  const articleImages = React.useMemo(() => (clip?.article?.blocks ?? []).filter(block => block.type === 'image').map(block => block.src), [clip?.article])
  const galleryImages = React.useMemo(() => (clip?.images ?? []).map(row => row.src).filter(Boolean), [clip?.images])
  const openImage = React.useCallback((src) => {
    const list = articleImages.length ? articleImages : galleryImages
    const index = Math.max(0, list.indexOf(src))
    if (list.length) setDesk({ lightbox: { images: list, index } })
  }, [articleImages, galleryImages])
  const rerunClip = React.useCallback(() => {
    setClip(row => ({ ...(row ?? {}), status: 'running' }))
    startClip(item.id).then(() => loadDesk().catch(() => {})).catch(err => toast(err.message, { error: true }))
  }, [item.id])

  const mediaBody = (
    <div className="md-clip-card-media">
      <Media clip={clip} running={running} failed={failed} videoRef={videoRef} onRetry={rerunClip}
        onOpenImage={openImage} />
    </div>
  )

  const metaPending = !clip?.title && !clip?.text && (running || !clip)
  const metaBody = metaPending ? (
    <Skeleton lines={4} label={t('正在读取标题和正文…')} />
  ) : (
    <>
      {clip?.title ? <b>{clip.title}</b> : null}
      <TagChips item={{ ...item, clip }} max={6} />
      {clip?.article ? (clip?.summary ? <p>{clip.summary}</p> : null) : clip?.text ? <p>{clip.text}</p> : null}
      {clip?.video && images.length ? (
        <div className="md-clip-shots">
          {images.map((row, i) => (
            <a key={row.src || i} href={row.src} target="_blank" rel="noreferrer">
              <img src={row.src} alt={t('原图 {n}', { n: i + 1 })} loading="lazy" />
            </a>
          ))}
        </div>
      ) : null}
      {clip?.ocr?.text ? (
        <details className="md-clip-ocr" open>
          <summary>{t('图片文字')} · {clip.ocr.text.length} {t('字')}{clip.ocr.images ? ` · ${t('{n} 张图', { n: clip.ocr.images })}` : ''}</summary>
          <p>{joinOcrLines(clip.ocr.text)}</p>
        </details>
      ) : null}
    </>
  )

  const transcriptBody = hasTranscript ? (
    <ol className="md-clip-lines">
      {transcript.segments.map((row, i) => (
        <li key={i}>
          <button type="button" onClick={() => seek(row.start)}>{mmss(row.start)}</button>
          <span>{row.text}</span>
        </li>
      ))}
    </ol>
  ) : clip?.transcriptError ? (
    <p className="md-clip-muted">{t('逐字稿没转成：{error}', { error: clip.transcriptError })}</p>
  ) : clip?.video || (running && !clip?.article) ? (
    // 视频还在转写（或素材还没落定）：这一格先用骨架占住，网格不会空一列、也不会跳
    <Skeleton lines={6} label={t('正在转写逐字稿…')} />
  ) : null

  const insightPending = !insight?.core && (analyzing || running)
  const insightBody = (
    <>
      <header className="md-clip-insight-head">
        <span className="md-clip-label">{t('知识点')}</span>
        <select className="md-count-select" aria-label={t('知识点数量')} value={limit} disabled={analyzing} onChange={event => pickCount(Number(event.target.value))}>
          {COUNTS.map(n => <option key={n} value={n}>{t('{n} 条', { n })}</option>)}
        </select>
        <span className="md-grow" />
        <button type="button" className="md-btn is-small" disabled={analyzing} onClick={() => runAnalyze(limit)}>
          <Icon name="refresh" size={12} />{analyzing ? t('拆解中…') : t('重新拆解')}
        </button>
      </header>

      {insightPending ? <Skeleton lines={5} label={t('正在从观点扩散知识点…')} /> : null}
      {insight?.core ? <p className="md-clip-core">{insight.core}</p> : null}

      {insight?.viewpoints?.length ? (
        <div className="md-clip-group">
          <span className="md-clip-label">{t('它最吸引人的观点')}</span>
          <ol className="md-clip-points">
            {insight.viewpoints.map((row, i) => (
              <li key={i}>
                <b>{row.point}</b>
                {row.why ? <small>{row.why}</small> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {insight?.knowledge?.length ? (
        <div className="md-clip-group">
          <span className="md-clip-label">{t('可以顺着查的知识点（{n}）', { n: insight.knowledge.length })}</span>
          <ol className="md-clip-knowledge">
            {insight.knowledge.map((row, i) => (
              <li key={i}>
                {row.url
                  ? <a href={row.url} target="_blank" rel="noreferrer"><b>{row.title}</b></a>
                  : <b>{row.title}</b>}
                {row.detail ? <small>{row.detail}</small> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}



      {insight?.sources?.length ? (
        <div className="md-clip-group">
          <span className="md-clip-label">{t('检索到的参考（{n}）', { n: insight.sources.length })}</span>
          <div className="md-clip-sources">
            {insight.sources.map((row, i) => (
              <a key={row.url || i} href={row.url} target="_blank" rel="noreferrer" title={row.title}>
                <span>{row.title || row.host}</span>
                <small>{row.host}</small>
              </a>
            ))}
          </div>
        </div>
      ) : null}

      {insight?.ideas?.length ? (
        <div className="md-clip-group">
          <span className="md-clip-label">{t('可以长成这些新选题')}</span>
          <ul className="md-clip-ideas">
            {insight.ideas.map((row, i) => (
              <li key={i}>
                <b>{row.title}</b>
                {row.hook ? <small>{row.hook}</small> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  )

  const mediaPending = !clip?.video && !(clip?.images?.length) && !clip?.article && (running || !clip)
  const modules = [
    { id: 'media', label: t('原素材'), flush: true, body: mediaBody, pending: mediaPending },
    { id: 'meta', label: t('标题与正文'), body: metaBody, pending: metaPending },
    ...(transcriptBody ? [{
      id: 'transcript',
      label: t('逐字稿'),
      meta: hasTranscript ? `${transcript.segments.length} ${t('段')} · ${mmss(transcript.segments.at(-1)?.end)}` : '',
      body: transcriptBody,
      pending: clip?.video && !hasTranscript && !clip?.transcriptError,
    }] : []),
    { id: 'insight', label: t('灵感拆解'), body: insightBody, pending: insightPending },
  ]

  // 参考 / 片源：两个都能亮（两用），最后一个不能熄灭
  const pools = poolsOf(item)
  const togglePool = async (pool) => {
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

  const card = (module) => (
    <div key={module.id} className={`md-clip-card is-${module.id}`}>
      <header className="md-clip-card-head">
        <span className="md-clip-grip-handle" aria-hidden="true" />
        <b>{module.label}</b>
        {module.meta ? <small>{module.meta}</small> : null}
      </header>
      <div key={module.pending ? 'pending' : 'ready'} className={`md-clip-card-body ${module.flush ? 'is-flush' : ''}`}>{module.body}</div>
    </div>
  )

  return (
    <>
      <header className="md-tile-head">
        <h2>{t('灵感原内容')}</h2>
        {label ? <span className="md-tile-meta">{label}</span> : null}
        <span className="md-pools" role="group" aria-label={t('素材分区')}>
          <button type="button" className={`md-pool-chip ${pools.includes('idea') ? 'is-on' : ''}`} onClick={() => togglePool('idea')}>{t('灵感')}</button>
          <button type="button" className={`md-pool-chip ${pools.includes('footage') ? 'is-on' : ''}`} onClick={() => togglePool('footage')}>{t('素材')}</button>
        </span>
        {clip?.stage === 'transcribing' ? <span className="md-tile-meta md-shimmer">{t('转写中…')}</span> : null}
        <button type="button" className={`md-btn is-small ${picked.length ? 'is-on' : ''}`} onClick={() => setPickOpen(open => !open)}>
          <Icon name="branch" size={13} />{picked.length ? t('项目 {n}', { n: picked.length }) : t('归入项目')}
        </button>
        <span className="md-grow" />
        {!clip?.video && (clip?.images?.length ?? 0) > 0 && !clip?.ocr && !running ? (
          <button type="button" className="md-btn is-small" disabled={ocrBusy} onClick={async () => {
            setOcrBusy(true)
            try {
              const data = await ocrItem(item.id)
              setClip(current => ({ ...(current ?? {}), ocr: data.ocr }))
              if (data.insight) setInsight(data.insight)
              loadDesk().catch(() => {})
              toast(t('图片文字已识别'))
            } catch (err) {
              toast(err.message, { error: true })
            } finally {
              setOcrBusy(false)
            }
          }}>
            <Icon name="search" size={13} />{ocrBusy ? t('识别中…') : t('识别图片文字')}
          </button>
        ) : null}
        {clip?.video && !transcript && !running ? (
          <button type="button" className="md-btn is-small" disabled={transcribing} onClick={async () => {
            setTranscribing(true)
            try {
              const data = await transcribeItem(item.id)
              setClip(current => ({ ...(current ?? {}), transcript: data.transcript }))
              if (data.insight) setInsight(data.insight)
              loadDesk().catch(() => {})
            } catch (err) {
              toast(err.message, { error: true })
            } finally {
              setTranscribing(false)
            }
          }}>
            <Icon name="pen" size={13} />{transcribing ? t('转写中…') : t('补逐字稿')}
          </button>
        ) : null}
        {clip?.sourceUrl ? <a className="md-clip-link" href={clip.sourceUrl} target="_blank" rel="noreferrer">{t('打开原帖')}</a> : null}
        {failed ? (
          <button type="button" className="md-btn is-small" onClick={() => startClip(item.id).then(() => setClip(c => ({ ...(c ?? {}), status: 'running' }))).catch(err => toast(err.message, { error: true }))}>
            <Icon name="refresh" size={13} />{t('重新剪藏')}
          </button>
        ) : null}
        <IconButton icon={open ? 'close' : 'expand'} label={open ? t('收起') : t('放大')} onClick={onToggle} />
      </header>

      {pickOpen ? (
        <div className="md-project-picker">
          {projects.length ? projects.map(project => (
            <label key={project.id} className={`md-project-option ${picked.includes(project.id) ? 'is-on' : ''}`}>
              <input type="checkbox" checked={picked.includes(project.id)} onChange={() => toggleProject(project.id)} />
              <span>{project.name}</span>
            </label>
          )) : <span className="md-clip-muted">{t('还没有项目，去首页左侧新建一个')}</span>}
        </div>
      ) : null}

      <div className={`md-clip-grid-wrap ${portrait ? 'is-portrait' : 'is-landscape'}`} ref={wrapRef}>
        {gridWidth >= 720 ? (
          <GridLayout
            className="md-clip-grid"
            layout={layout}
            cols={24}
            rowHeight={26}
            margin={[10, 10]}
            containerPadding={[0, 0]}
            width={gridWidth}
            draggableHandle=".md-clip-grip-handle"
            draggableCancel="button, a, input, select, textarea, video"
            onDragStop={saveGrid}
            onResizeStop={saveGrid}
            compactType="vertical"
            resizeHandles={['se']}
            useCSSTransforms
          >
            {modules.map(card)}
          </GridLayout>
        ) : (
          <div className="md-clip-stack">{modules.map(card)}</div>
        )}
      </div>

    </>
  )
}
