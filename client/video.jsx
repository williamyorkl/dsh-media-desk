// 视频稿：把确认后的核心视频稿自动转为剪辑卡、搜片下载电影切片（只下名场面，不下整片）、执行视觉镜头语义索引并交给 ChatCut 剪辑。
import React from 'react'
import { loadDesk, mediaFrameSrc, mediaPreviewSrc, mediaSrc, postVideoCard, postVideoPlan, toast, useDesk, videoBind, videoBuild, videoCardGen, videoExport, videoHandoff, videoJob, videoOpen, videoPick, videoPrepare, videoPrepareJob, videoReview, videoScenes, videoSegment } from './desk.js'
import { t } from './i18n.js'
import { previewBox } from './preview-layout.js'
import { jumpStuck, locate, seekVideo } from './seek.js'
import { Icon, IconButton } from './ui.jsx'
import { needsSameOriginMediaFetch } from './media.js'
import { zoomOf } from './zoom.js'

/** 卡里有几个片段：认「[片段 01｜…]」「## 片段 01｜…」「[画面：…]」这些写法。 */
export function countSegments(text) {
  const hits = String(text ?? '').match(/(?:^|\n)\s*(?:#{1,4}\s*)?[【[]?\s*片段\s*\d+\s*[｜|]/g)
  if (hits?.length) return hits.length
  const inline = String(text ?? '').match(/(?:^|\n)\s*[【[]\s*画面\s*[:：]/g)
  return inline ? inline.length : 0
}

/** 毫秒 → 3:05。 */
export function clock(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0))
  const second = Math.round(total / 1000)
  return `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`
}

function assetPreviewMode(asset) {
  const file = String(asset?.file ?? '').toLowerCase()
  if (/\.(html?|jsx|tsx)$/.test(file)) return 'frame'
  if (/\.(mp4|webm|mov|m4v)$/.test(file)) return 'video'
  return 'image'
}

/** 预览弹窗可用的窗口尺寸。 */
function useViewportSize() {
  const read = () => {
    if (typeof window === 'undefined') return { width: 1280, height: 800 }
    // CSS zoom 之后 window.innerWidth 还是屏幕像素，弹窗里的 CSS 像素是它的 1/zoom
    const z = zoomOf(document.querySelector('.md-root'))
    return { width: window.innerWidth / z, height: window.innerHeight / z }
  }
  const [size, setSize] = React.useState(read)
  React.useEffect(() => {
    const onResize = () => setSize(read())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return size
}

/**
 * 成片播放地址。浏览器直接用相对地址；桌面 dsh-app 不能跨源 fetch 宿主 http（会被来源策略
 * 403），也不能用转发流拖动，所以把同源文件整份读成 Blob 再播放：能播、可任意跳时间。
 * 剪辑重新出片后 render.at 变了，自动重新取并换掉旧 Blob。
 */
function usePlayableVideo(file, version) {
  const protocol = typeof location === 'undefined' ? 'http:' : location.protocol
  const needsFetch = needsSameOriginMediaFetch(file, protocol)
  const [attempt, setAttempt] = React.useState(0)
  const [state, setState] = React.useState({ key: '', src: '', loading: false, error: '' })
  const key = `${file ?? ''}|${version ?? ''}|${attempt}`
  const reload = React.useCallback(() => setAttempt(value => value + 1), [])
  React.useEffect(() => {
    if (!file || !needsFetch) return
    const controller = new AbortController()
    let cancelled = false
    let objectUrl = ''
    setState({ key, src: '', loading: true, error: '' })
    fetch(mediaPreviewSrc(file, version), { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.blob()
      })
      .then(blob => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setState({ key, src: objectUrl, loading: false, error: '' })
      })
      .catch(err => {
        if (!cancelled) setState({ key, src: '', loading: false, error: err?.message || t('加载失败') })
      })
    return () => {
      cancelled = true
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file, version, needsFetch, key])
  if (!file) return { src: '', loading: false, error: '', reload }
  if (!needsFetch) return { src: mediaSrc(file, version), loading: false, error: '', reload }
  if (state.key === key) return { ...state, reload }
  return { src: '', loading: true, error: '', reload }
}

/** 整段或单镜视觉资产的预览弹窗：图片看大图，HTML 动效直接用 iframe 播。 */
export function VisualPreview({ rows, index, onIndex, onClose }) {
  const current = rows[index]
  const asset = current?.asset
  const mode = assetPreviewMode(asset)
  const assetKey = `${asset?.file ?? ''}#${index}`
  const viewport = useViewportSize()
  const [natural, setNatural] = React.useState({ key: '', width: 0, height: 0 })
  const naturalSize = natural.key === assetKey ? natural : null
  const [chrome, setChrome] = React.useState({ head: 0, foot: 0 })
  const headRef = React.useRef(null)
  const footRef = React.useRef(null)
  const design = { width: Number(asset?.width) || 1080, height: Number(asset?.height) || 1920 }
  const knownWidth = Number(asset?.width) || naturalSize?.width || (mode === 'frame' ? design.width : 0)
  const knownHeight = Number(asset?.height) || naturalSize?.height || (mode === 'frame' ? design.height : 0)
  const ratio = knownWidth > 0 && knownHeight > 0 ? knownWidth / knownHeight : 9 / 16
  const layout = previewBox(viewport, ratio, chrome)
  React.useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      if (event.key === 'ArrowRight' && index < rows.length - 1) onIndex(index + 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [index, rows.length, onIndex, onClose])
  React.useLayoutEffect(() => {
    if (!current) return undefined
    const head = headRef.current
    const foot = footRef.current
    if (!head || !foot) return undefined
    const measure = () => {
      const next = { head: head.offsetHeight, foot: foot.offsetHeight }
      setChrome(prev => (prev.head === next.head && prev.foot === next.foot ? prev : next))
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(head)
    observer?.observe(foot)
    return () => observer?.disconnect()
  }, [current, index, ratio])
  if (!current) return null
  const { segment, shot } = current
  const captureNatural = (event) => {
    const el = event.currentTarget
    const width = Number(el.naturalWidth || el.videoWidth) || 0
    const height = Number(el.naturalHeight || el.videoHeight) || 0
    if (width && height) setNatural({ key: assetKey, width, height })
  }
  // 预览走同源相对地址；「打开原文件」用带媒体令牌的绝对地址（外部浏览器直接打开可播）。
  const directSrc = mode === 'frame' ? mediaFrameSrc(asset.file, asset.at) : mediaSrc(asset.file, asset.at)
  const src = mediaPreviewSrc(asset.file, asset.at)
  const typeText = mode === 'frame' ? t('SVG 动效') : mode === 'video' ? t('视频') : t('静帧')
  const segmentText = t('片段 {no}｜{title}', { no: segment.no, title: segment.title })
  const frameScale = layout.mediaWidth / design.width
  return (
    <div
      className="md-vasset-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('视觉资产预览')}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="md-vasset-card" style={{ width: layout.width, height: layout.height }}>
        <div className="md-vasset-head" ref={headRef}>
          <div>
            <b title={segmentText}>{segmentText}</b>
            <small>{shot.segmentWide ? t('整段视觉') : t('第 {n} 镜', { n: (shot.index ?? 0) + 1 })} · {typeText}</small>
          </div>
          <IconButton icon="close" label={t('关闭')} onClick={onClose} />
        </div>
        <div className="md-vasset-stage">
          {mode === 'frame' ? (
            <div className="md-vasset-viewport" style={{ width: layout.mediaWidth, height: layout.mediaHeight }}>
              <iframe
                key={src}
                className="md-vasset-frame"
                style={{ width: design.width, height: design.height, transform: `scale(${frameScale})` }}
                src={src}
                title={segmentText}
                sandbox="allow-scripts"
                scrolling="no"
              />
            </div>
          ) : null}
          {mode === 'video' ? (
            <div className="md-vasset-viewport" style={{ width: layout.mediaWidth, height: layout.mediaHeight }}>
              <video key={src} src={src} controls autoPlay loop playsInline onLoadedMetadata={captureNatural} />
            </div>
          ) : null}
          {mode === 'image' ? (
            <div className="md-vasset-viewport" style={{ width: layout.mediaWidth, height: layout.mediaHeight }}>
              <img key={src} src={src} alt={asset.prompt || segmentText} onLoad={captureNatural} />
            </div>
          ) : null}
        </div>
        <div className="md-vasset-foot" ref={footRef}>
          <div className="md-vasset-info">
            <b>{asset.prompt || segment.title}</b>
            <small>{[asset.model, asset.source, asset.file].filter(Boolean).join(' · ')}</small>
          </div>
          <div className="md-vasset-acts">
            {rows.length > 1 ? (
              <>
                <IconButton icon="chevL" label={t('上一张')} disabled={index === 0} onClick={() => onIndex(index - 1)} />
                <span className="md-vasset-count">{index + 1} / {rows.length}</span>
                <IconButton icon="chevR" label={t('下一张')} disabled={index === rows.length - 1} onClick={() => onIndex(index + 1)} />
              </>
            ) : null}
            <a className="md-pill" href={directSrc} target="_blank" rel="noreferrer">{t('打开原文件')}</a>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 从 pick（兼容数字秒数或结构化语义对象）提取起点秒数。 */
function pickSec(pick) {
  if (pick === null || pick === undefined) return undefined
  if (typeof pick === 'object') {
    const n = Number(pick.start ?? pick.t)
    return Number.isFinite(n) ? n : undefined
  }
  const n = Number(pick)
  return Number.isFinite(n) ? n : undefined
}

const PLACEHOLDER = `# 【剪辑卡】标题

一、全局剪辑设定
- 视频风格：电影感认知解说 / 深度口播
- 画幅设置：9:16 竖屏（电影切片居中保留宽银幕电影感，上下留黑边）
- 剪辑节奏：每 3-5 秒切一个景别
- BGM 情绪曲线：
  1. [片段 01-02]：低沉悬疑大提琴
  2. [片段 03-04]：史诗交响高燃鼓点

[片段 01｜开篇]
- 口播：你有没有经历过这种瞬间？
- 画面：使用《教父_葬礼搭肩与眼神》——葬礼上泰西欧笑着走近迈克尔；念到“狠狠捅了你一刀”时，硬切迈克尔眼神变冷的特写，快闪 0.5 秒。
- 字幕/音效：高亮【KPI】；切镜头处加 Boom。`

const PREPARE_STAGE_LABEL = {
  starting: '准备中',
  card: '生成剪辑卡',
  fetch: '搜片下载电影切片',
  index: '视觉镜头语义索引',
  match: '语义匹配镜头入点',
  done: '配片与索引完成',
}

export function VideoPanel({ post, mode = 'video' }) {
  const editMode = mode === 'edit'
  const [raw, setRaw] = React.useState(post.videoCard?.raw ?? '')
  const [saving, setSaving] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState(post.videoCard?.at ?? null)
  const [plan, setPlan] = React.useState(post.videoPlan ?? null)
  const [parsing, setParsing] = React.useState(false)
  const [cardGenBusy, setCardGenBusy] = React.useState(false)
  const [prepare, setPrepare] = React.useState(null)
  const [build, setBuild] = React.useState(null)
  const [handoff, setHandoff] = React.useState(null)
  const [handoffBusy, setHandoffBusy] = React.useState(false)
  const [reviewNotes, setReviewNotes] = React.useState(post.videoReview?.notes ?? '')
  const [reviewBusy, setReviewBusy] = React.useState(false)
  const [picks, setPicks] = React.useState(post.videoPicks ?? {})
  const videos = useDesk(s => s.state?.items) ?? []
  const videoItems = React.useMemo(() => videos.filter(item => item?.clip?.video?.src || item?.kind === 'video'), [videos])
  const [view, setView] = React.useState(post.videoPlan ? 'plan' : 'raw')
  const latest = React.useRef(raw)
  latest.current = raw
  const render = post.videoRender ?? null
  // 视频稿阶段只排画面，不提前把成片整份读进内存；成片留到「剪辑」阶段再看
  const playable = usePlayableVideo(editMode ? render?.file : '', editMode ? render?.at : '')

  // 后台自动配片完成后，store 刷新会带回最新的 videoCard / videoPlan / videoPicks
  React.useEffect(() => {
    if (!dirty && post.videoCard?.raw !== undefined && post.videoCard?.raw !== raw) {
      setRaw(post.videoCard?.raw ?? '')
      setSavedAt(post.videoCard?.at ?? null)
    }
    if (post.videoPlan) setPlan(post.videoPlan)
    if (post.videoPicks) setPicks(post.videoPicks)
  }, [post.videoCard?.at, post.videoPlan?.at, post.videoPrepareAt])
  React.useEffect(() => {
    setReviewNotes(post.videoReview?.notes ?? '')
  }, [post.videoReview?.at])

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
    if (parsing) return false
    if (dirty && !(await save())) return false
    setParsing(true)
    try {
      const data = await postVideoPlan(post.id)
      setPlan(data.plan)
      setView('plan')
      return true
    } catch (err) {
      toast(err.message, { error: true })
      return false
    } finally {
      setParsing(false)
    }
  }

  /** 根据已确认的核心视频稿，用 AI 生成规范剪辑卡。 */
  const genCard = async () => {
    if (cardGenBusy) return
    setCardGenBusy(true)
    try {
      const data = await videoCardGen(post.id)
      if (data?.card) {
        setRaw(data.card)
        setDirty(false)
        setSavedAt(new Date().toISOString())
      }
      if (data?.plan) {
        setPlan(data.plan)
        setView('plan')
      }
      await loadDesk().catch(() => {})
      toast(t('剪辑卡已生成，可点「自动配片」自动下载与视觉匹配'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setCardGenBusy(false)
    }
  }

  /** 一键自动配片流水线：生成剪辑卡 → 搜片下载 → 视觉镜头语义索引 → 语义匹配精确入点。 */
  const runPrepare = async (options = {}) => {
    if (prepare && !['done', 'failed'].includes(prepare.stage)) return
    if (dirty && !(await save())) return
    setPrepare({ stage: 'starting', detail: '启动自动配片与视觉索引…', log: [] })
    try {
      await videoPrepare(post.id, options)
    } catch (err) {
      toast(err.message, { error: true })
      setPrepare({ stage: 'failed', error: err.message })
      return
    }
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      let data = null
      try {
        data = await videoPrepareJob(post.id)
      } catch {
        continue
      }
      const job = data?.job ?? null
      setPrepare(job ?? { stage: 'starting', detail: '处理中…' })
      if (job && ['done', 'failed'].includes(job.stage)) {
        await loadDesk().catch(() => {})
        if (job.stage === 'done') {
          setView('plan')
          toast(job.detail || t('自动配片与视觉索引完成'))
        } else {
          toast(job.error || t('自动配片失败'), { error: true })
        }
        break
      }
    }
  }

  /** 跑一个后台任务并轮询进度：建工程和重新导出都走这里。 */
  const runJob = async (start) => {
    if (build && !['done', 'failed'].includes(build.stage)) return
    if (dirty && !(await save())) return
    setBuild({ stage: 'starting', detail: '排队中' })
    try {
      await start()
    } catch (err) {
      toast(err.message, { error: true })
      setBuild({ stage: 'failed', error: err.message })
      return
    }
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      let data = null
      try {
        data = await videoJob(post.id)
      } catch {
        continue
      }
      const job = data?.job ?? null
      setBuild(job ?? { stage: 'starting', detail: '等待 ChatCut…' })
      if (job && ['done', 'failed'].includes(job.stage)) {
        await loadDesk().catch(() => {})
        break
      }
    }
  }

  const startBuild = () => runJob(() => videoBuild(post.id))
  const reExport = () => runJob(() => videoExport(post.id))
  const openProject = async () => {
    try {
      await videoOpen(post.id)
      toast(t('已在 ChatCut 里打开工程'))
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 取一条素材的视觉镜头语义索引（带缩略图与画面描述）。 */
  const loadScenes = async (itemId, { force = false } = {}) => {
    const data = await videoScenes(post.id, itemId, { force })
    return data?.scenes ?? []
  }

  /** 记下这一镜从素材的第几秒开始（支持完整视觉对象或数字秒数）。 */
  const pickScene = async (shotKey, secondsOrPick) => {
    try {
      const data = await videoPick(post.id, shotKey, secondsOrPick)
      setPicks(data?.picks ?? {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 把当前视觉任务（生图/SVG动画/视觉审美）打包交给 Antigravity Pro（Gemini）。 */
  const sendToAntigravity = async () => {
    if (handoffBusy) return
    if (dirty && !(await save())) return
    setHandoffBusy(true)
    try {
      const data = await videoHandoff(post.id)
      setHandoff(data)
      if (data?.promptText && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.promptText).catch(() => {})
      }
      toast(t('已写入 Antigravity 视觉任务包并复制指令，切到 Antigravity 粘贴发送即可'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setHandoffBusy(false)
    }
  }

  /** 保存审片意见；send=true 时紧接着打包 handoff（带当前成片的逐段样张）。 */
  const saveReview = async (send = false) => {
    if (reviewBusy) return
    const notes = reviewNotes.trim()
    if (!notes) {
      toast(t('先写审片反馈'), { error: true })
      return
    }
    if (dirty && !(await save())) return
    setReviewBusy(true)
    try {
      await videoReview(post.id, notes)
      await loadDesk().catch(() => {})
      if (!send) {
        toast(t('审片反馈已保存；点「保存并发回 Antigravity 修订」会连同成片样张打包'))
        return
      }
      const data = await videoHandoff(post.id)
      setHandoff(data)
      if (data?.promptText && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.promptText).catch(() => {})
      }
      const frames = data?.handoff?.reviewFrames?.length ?? 0
      toast(t('已经发回 Antigravity 修订，附带 {n} 张成片样张；指令已复制', { n: frames }))
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setReviewBusy(false)
    }
  }

  /** 只给一段写审片反馈，并只打包这一段。避免整片重做。 */
  const sendSegmentReview = async (segKey, notes) => {
    if (reviewBusy) return
    const text = String(notes ?? '').trim()
    if (!text) {
      toast(t('先写这一段的审片反馈'), { error: true })
      return
    }
    if (dirty && !(await save())) return
    setReviewBusy(true)
    try {
      await videoReview(post.id, text, segKey)
      await loadDesk().catch(() => {})
      const data = await videoHandoff(post.id, segKey)
      setHandoff(data)
      if (data?.promptText && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.promptText).catch(() => {})
      }
      const frames = data?.handoff?.reviewFrames?.length ?? 0
      toast(t('已经只把这一段发给 Antigravity，附带 {n} 张本段样张；指令已复制', { n: frames }))
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setReviewBusy(false)
    }
  }

  /** 改一段的视觉卡：段落提示词、某一镜的去向（电影/生图/动效）。 */
  const patchSegment = async (segKey, patch) => {
    try {
      const data = await videoSegment(post.id, segKey, patch)
      if (data?.plan) setPlan(data.plan)
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 只重做这一段：只打包这一段的视觉任务，产物回来也只替换这一段。 */
  const regenSegment = async (segKey, promptText) => {
    if (handoffBusy) return
    setHandoffBusy(true)
    try {
      if (promptText !== undefined) {
        const segment = plan?.segments?.find(row => (row.visualKey || `s${row.no}`) === segKey)
        if (String(promptText).trim() !== String(segment?.visualPrompt ?? '').trim()) {
          const saved = await videoSegment(post.id, segKey, { prompt: promptText })
          if (saved?.plan) setPlan(saved.plan)
          await loadDesk().catch(() => {})
        }
      }
      const data = await videoHandoff(post.id, segKey)
      setHandoff(data)
      if (data?.promptText && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.promptText).catch(() => {})
      }
      toast(t('已只打包这一段并发给 Antigravity，指令已复制'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setHandoffBusy(false)
    }
  }

  /** 清除某一镜已挂载的生图/动效资产。 */
  const clearVisualAsset = async (segKey, slot) => {
    try {
      const data = await videoSegment(post.id, segKey, { slot, clearAsset: true })
      if (data?.plan) setPlan(data.plan)
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 把《片名》绑到某条视频上，绑完重新解析一遍。 */
  const bind = async (title, itemId) => {
    try {
      const data = await videoBind(post.id, title, itemId)
      if (data?.plan) setPlan(data.plan)
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  const segments = countSegments(raw)
  const chars = raw.trim().length
  const preparing = Boolean(prepare && !['done', 'failed'].includes(prepare.stage))

  return (
    <div className="md-video-panel">
      <header className="md-video-head">
        <b>{editMode ? t('剪辑与审片') : t('视频稿')}</b>
        <small>
          {segments ? t('{n} 个片段', { n: segments }) : t('待生成剪辑卡')}
          {chars ? ` · ${t('{n} 字', { n: chars })}` : ''}
        </small>
        <span className="md-grow" />
        <span className={`md-video-save ${dirty ? 'is-dirty' : ''}`}>
          {saving ? t('保存中…') : dirty ? t('未保存') : savedAt ? t('已保存') : ''}
        </span>
        {!editMode ? (
          <>
            <button
              type="button"
              className="md-btn is-small is-primary"
              disabled={preparing || cardGenBusy || (!post.draft?.trim() && !raw.trim())}
              title={t('基于确认好的视频稿：自动生成剪辑卡 → 检索下载缺失电影切片 → 多模态视觉语义索引 → 精准匹配每一镜入点')}
              onClick={() => runPrepare({ regenerateCard: false })}
            >
              <Icon name="spark" size={12} />{preparing ? t('配片中…') : t('自动配片')}
            </button>
            <button
              type="button"
              className="md-btn is-small"
              disabled={cardGenBusy || preparing || !post.draft?.trim()}
              title={t('按当前确认正文重新生成一份规范剪辑卡')}
              onClick={genCard}
            >
              {cardGenBusy ? t('生成中…') : t('重新生成剪辑卡')}
            </button>
          </>
        ) : null}
        <button type="button" className="md-btn is-small" disabled={!dirty || saving} onClick={save}>
          <Icon name="save" size={12} />{t('保存')}
        </button>
        <button type="button" className="md-btn is-small" disabled={!raw.trim() || parsing} onClick={parse}>
          {parsing ? t('拆成分镜中…') : t('拆成分镜')}
        </button>
      </header>

      {prepare ? (
        <div className={`md-video-build md-video-prepare ${prepare.stage === 'failed' ? 'is-error' : ''}`}>
          {prepare.stage === 'failed' ? (
            <b>{t('自动配片失败：{error}', { error: prepare.error || prepare.detail || '未知错误' })}</b>
          ) : prepare.stage === 'done' ? (
            <b>{prepare.detail || t('配片与视觉索引完成')}</b>
          ) : (
            <b>{t('{stage}：{detail}', { stage: PREPARE_STAGE_LABEL[prepare.stage] ?? prepare.stage, detail: prepare.detail || '' })}</b>
          )}
          {prepare.summary?.failedFetch?.length ? (
            <small>{t('未自动找到 {n} 条：{names}', { n: prepare.summary.failedFetch.length, names: prepare.summary.failedFetch.map(f => `《${f.alias}》`).join('、') })}</small>
          ) : null}
        </div>
      ) : null}

      <div className="md-video-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'raw'} className={view === 'raw' ? 'is-on' : ''} onClick={() => setView('raw')}>{t('剪辑卡')}</button>
        <button type="button" role="tab" aria-selected={view === 'plan'} className={view === 'plan' ? 'is-on' : ''} onClick={() => setView('plan')} disabled={!plan}>{t('分镜')}{plan ? <b>{plan.segments.length}</b> : null}</button>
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
        <PlanView
          plan={plan}
          stale={dirty}
          onParse={parse}
          parsing={parsing}
          build={build}
          render={render}
          videoSrc={playable.src}
          videoLoading={playable.loading}
          videoError={playable.error}
          onReloadVideo={playable.reload}
          onBuild={startBuild}
          onExport={reExport}
          onOpen={openProject}
          onReindex={() => runPrepare({ regenerateCard: false, forceIndex: true })}
          onHandoff={sendToAntigravity}
          handoff={handoff}
          handoffBusy={handoffBusy}
          review={post.videoReview ?? null}
          reviewNotes={reviewNotes}
          onReviewNotes={setReviewNotes}
          onSaveReview={() => saveReview(false)}
          onReviewHandoff={() => saveReview(true)}
          reviewBusy={reviewBusy}
          captionSpec={post.captionSpec ?? null}
          segmentReviews={post.segmentReviews ?? {}}
          onSendSegmentReview={sendSegmentReview}
          onSyncAg={async () => { await loadDesk().catch(() => {}); if (await parse()) toast(t('已同步 Antigravity 产物')) }}
          onClearVisual={clearVisualAsset}
          onSegmentPatch={patchSegment}
          onRegenSegment={regenSegment}
          preparing={preparing}
          videos={videoItems}
          onBind={bind}
          picks={picks}
          onScenes={loadScenes}
          onPick={pickScene}
          editMode={editMode}
        />
      )}

      <footer className="md-video-foot">
        <p>{editMode
          ? t('成片按当前视频稿和真实配音时长出片；点时间跳转，展开章节「改这一段」写审片反馈，或到 ChatCut 继续精修。')
          : t('先在这里把每一段画面定下来：电影名场面承担论证，动效承接逻辑转折，生图补情绪留白。下一步去「配音」，再回「剪辑」出片。')}</p>
      </footer>
    </div>
  )
}

/** 出片阶段的中文名。 */
const STAGE_LABEL = {
  starting: '准备',
  voice: '合成配音',
  project: '建 ChatCut 工程',
  assets: '导入素材',
  shots: '排画面',
  captions: '上字幕',
  music: '铺分段 BGM 与音效',
  export: '导出成片',
  done: '完成',
}

/** 解析结果：左边成片、右边镜头表；点镜头表上的时间，成片跳到那儿。 */
/** 这一镜的三种去向：电影切片 / 空镜生图 / SVG 动效。 */
const SHOT_KINDS = [
  { kind: 'clip', label: '电影' },
  { kind: 'image', label: '生图' },
  { kind: 'motion', label: '动效' },
]

/**
 * 解析结果：左边成片，右边按段落排的视觉卡。
 * 一段一张卡：段头点一下跳时间，段里每一镜能选「电影 / 生图 / 动效」，
 * 段落提示词直接改，改完只重做这一段，别的段落已经排好的东西不动。
 */
function PlanView({ plan, stale, onParse, parsing, build, render, videoSrc = '', videoLoading = false, videoError = '', onReloadVideo, onBuild, onExport, onOpen, onReindex, onHandoff, handoff, handoffBusy, review = null, reviewNotes = '', onReviewNotes, onSaveReview, onReviewHandoff, reviewBusy = false, captionSpec = null, segmentReviews = {}, onSendSegmentReview, onSyncAg, onClearVisual, onSegmentPatch, onRegenSegment, preparing, videos = [], onBind, picks = {}, onScenes, onPick, editMode = false }) {
  const [sceneFor, setSceneFor] = React.useState(null)
  const [sceneCache, setSceneCache] = React.useState({})
  const [sceneLoading, setSceneLoading] = React.useState(false)
  const [now, setNow] = React.useState(-1)
  const [stuck, setStuck] = React.useState(false)
  const [segDraft, setSegDraft] = React.useState({})
  const [segReviewDraft, setSegReviewDraft] = React.useState({})
  // 视频阶段默认展开第一段：这里本来就是要挑电影/动效/生图的；剪辑阶段保持收起先看片
  const [openSegKey, setOpenSegKey] = React.useState(() => (editMode ? '' : (plan.segments[0]?.visualKey || 's1')))
  const [pickedSegIndex, setPickedSegIndex] = React.useState(0)
  const [previewAt, setPreviewAt] = React.useState(null)
  const player = React.useRef(null)
  const chapterPlayer = React.useRef(null)
  const wanted = React.useRef(-1)
  const film = Boolean(render?.file)
  const busy = Boolean(build && !['done', 'failed'].includes(build.stage))
  // 播放头在哪一段、哪一镜：亮起来，review 时一眼知道成片走到稿子哪儿了
  const where = film ? locate(plan.segments, now) : { seg: -1, shot: -1 }
  // 预览跟着「选中的章节」走，不跟播放头抢：review 时主播放器继续走，也不会把正在看的片段换掉。
  const chapterIndex = pickedSegIndex >= 0 && pickedSegIndex < plan.segments.length
    ? pickedSegIndex
    : (where.seg >= 0 ? where.seg : 0)
  const chapterSeg = plan.segments[chapterIndex] ?? null
  const chapterStart = Math.max(0, Number(chapterSeg?.startMs) || 0) / 1000
  const chapterEnd = Math.max(0, Number(chapterSeg?.endMs) || 0) / 1000
  const syncChapterPlayer = React.useCallback(() => {
    const video = chapterPlayer.current
    if (!video || !chapterSeg) return
    try {
      if (Number.isFinite(video.duration) && Math.abs(video.currentTime - chapterStart) > 0.12) video.currentTime = chapterStart
    } catch {}
  }, [chapterSeg?.visualKey, chapterStart])
  React.useEffect(() => {
    const video = chapterPlayer.current
    if (!video) return
    try { video.pause() } catch {}
    syncChapterPlayer()
  }, [chapterSeg?.visualKey, videoSrc, syncChapterPlayer])
  const stopChapterAtEnd = (event) => {
    const video = event.target
    if (!chapterSeg || chapterEnd <= chapterStart) return
    if (video.currentTime >= chapterEnd - 0.03) {
      try { video.pause(); video.currentTime = chapterStart } catch {}
    }
  }
  const previewRows = React.useMemo(() => plan.segments.flatMap(segment => (
    (segment.shots ?? [])
      .filter(shot => shot.visualAsset?.file)
      .map(shot => ({ segment, shot, asset: shot.visualAsset }))
  )), [plan])
  const openPreview = (segment, shot) => {
    const at = previewRows.findIndex(row => row.segment.visualKey === segment.visualKey && row.shot.index === shot.index)
    if (at >= 0) setPreviewAt(at)
  }

  /** 点时间节点：成片跳到那儿（顺带播起来）；还没成片就只记下位置。 */
  const jump = (ms) => {
    if (!Number.isFinite(Number(ms))) return
    setNow(Math.round(Number(ms)))
    if (!film) return
    wanted.current = Number(ms) / 1000
    setStuck(false)
    seekVideo(player.current, ms)
  }

  /** 播放器自己动了（播放、拖进度条）：跟着更新高亮，并检查这次跳转到底成没成。 */
  const follow = (event) => {
    const video = event.target
    const current = Number(video?.currentTime) || 0
    setNow(Math.round(current * 1000))
    if (!film || wanted.current < 0) return
    const end = video.seekable?.length ? video.seekable.end(video.seekable.length - 1) : 0
    const bad = jumpStuck({ current, target: wanted.current, seekableEnd: end, duration: video.duration })
    setStuck(bad)
    if (!bad) wanted.current = -1
  }

  /** 点「场景」：展开这一条素材的视觉镜头索引缩略图与画面描述；再点一次收起。 */
  const toggleScenes = async (segment, shot, force = false) => {
    const key = `${segment.no}-${shot.index}`
    if (!force && sceneFor === key) {
      setSceneFor(null)
      return
    }
    setSceneFor(key)
    const itemId = shot.materialItemId
    if (!itemId || (!force && sceneCache[itemId])) return
    setSceneLoading(true)
    try {
      const scenes = await onScenes?.(itemId, { force })
      setSceneCache(current => ({ ...current, [itemId]: scenes ?? [] }))
    } catch {
      setSceneCache(current => ({ ...current, [itemId]: [] }))
    } finally {
      setSceneLoading(false)
    }
  }

  /** 段落提示词失焦就存，只在真改过的时候发请求。 */
  const commitPrompt = (segment, value) => {
    const next = String(value ?? '').trim()
    if (next === String(segment.visualPrompt ?? '').trim()) return
    onSegmentPatch?.(segment.visualKey, { prompt: value })
  }

  const aligned = plan.segments.filter(segment => segment.start !== null).length
  const missing = plan.refs.filter(ref => !ref.itemId)
  const planAt = Date.parse(plan.at ?? '')
  const filmAt = Date.parse(render?.at ?? '')
  const staleFilm = film && Number.isFinite(planAt) && Number.isFinite(filmAt) && planAt > filmAt + 1000
  const reviewAt = Date.parse(review?.at ?? '')
  const captionAt = Date.parse(captionSpec?.at ?? '')
  const captionPending = Boolean(review?.notes) && (!captionSpec || !Number.isFinite(captionAt) || (Number.isFinite(reviewAt) && captionAt < reviewAt))
  const captionLabel = captionSpec
    ? t('字幕规范已回传：{font} {size}px · 安全区 y：{top}–{bottom}', {
      font: captionSpec.style?.fontFamily || '—',
      size: captionSpec.style?.fontSize ?? '—',
      top: captionSpec.safeArea?.top ?? '—',
      bottom: captionSpec.safeArea?.bottom ?? '—',
    })
    : ''
  const matchedShots = Object.keys(picks ?? {}).length
  const genShots = plan.segments.flatMap(segment => segment.shots.filter(shot => shot.kind !== 'clip'))
  const genPending = genShots.filter(shot => !shot.visualAsset?.file).length
  return (
    <div className="md-video-plan">
      <div className="md-video-plan-head">
        <b>{t('{n} 段 · 约 {time}', { n: plan.segments.length, time: clock(plan.totalMs) })}</b>
        <small className={aligned === plan.segments.length ? 'is-ok' : 'is-warn'}>
          {t('{a}/{b} 段对上稿子', { a: aligned, b: plan.segments.length })}
        </small>
        {matchedShots ? <small className="is-ok">{t('已索引匹配 {n} 镜', { n: matchedShots })}</small> : null}
        {genShots.length ? (
          <small className={genPending ? 'is-warn' : 'is-ok'}>
            {t('生成镜 {n} 个 · 待生成 {m} 个', { n: genShots.length, m: genPending })}
          </small>
        ) : null}
        {plan.timing === 'estimated' ? (
          <small className="md-video-timing" title={t('还没合成配音，时间是按字数估的，出片时会自动按真实配音对齐。')}>{t('时间按字数估')}</small>
        ) : null}
        <span className="md-plan-acts">
        {stale ? <button type="button" className="md-btn is-small" disabled={parsing} onClick={onParse}>{t('卡片改过了，重新解析')}</button> : null}
        {onHandoff ? (
          <button
            type="button"
            className="md-btn is-small"
            disabled={handoffBusy || busy}
            title={t('导出任务包给 Antigravity Pro（Gemini），负责空镜生图、Nano Banana 3 与 SVG 过渡动画')}
            onClick={onHandoff}
          >
            <Icon name="spark" size={11} />{handoffBusy ? t('打包中…') : t('全部交给 Antigravity')}
          </button>
        ) : null}
        {onReindex ? (
          <button type="button" className="md-btn is-small" disabled={busy || preparing} title={t('重新做视觉镜头语义索引并匹配')} onClick={onReindex}>
            <Icon name="refresh" size={11} />{t('重新匹配画面')}
          </button>
        ) : null}
        {editMode ? (
          <button type="button" className="md-btn is-small is-primary" disabled={busy || preparing} onClick={onBuild}>
            <Icon name="film" size={12} />{busy ? t('剪着…') : t('在 ChatCut 里剪')}
          </button>
        ) : null}
        </span>
      </div>

      {!editMode ? (
        <p className="md-video-director-hint">{t('镜头不是装饰：全片 4–8 个电影名场面围绕核心命题接力，影片之间要有对照或递进；逻辑转折用动效承接，电影表达不到的地方用生图/动效补位。')}</p>
      ) : null}

      {build ? (
        <div className={`md-video-build ${build.stage === 'failed' ? 'is-error' : ''}`}>
          {build.stage === 'failed'
            ? <b>{t('出片失败：{error}', { error: build.error || build.detail || '未知错误' })}</b>
            : build.stage === 'done'
              ? <b>{t('成片好了')}</b>
              : <b>{t('正在出片：{stage}', { stage: STAGE_LABEL[build.stage] ?? build.detail ?? build.stage })}</b>}
        </div>
      ) : null}

      {handoff?.promptText ? (
        <div className="md-ag-handoff">
          <div className="md-ag-handoff-head">
            <b>{handoff.handoff?.scope === 'segment' ? t('这一段的任务包已经写好') : t('已交给 Antigravity Pro（Gemini 视觉导演）')}</b>
            <small>
              {handoff.handoff?.scope === 'segment'
                ? t('只重做第 {n} 段', { n: handoff.handoff?.segments?.[0]?.no ?? '?' })
                : handoff.handoff?.reviewFeedback
                  ? t('审片返工 · {n} 张成片样张 · 必须回传字幕规范', { n: handoff.handoff?.reviewFrames?.length ?? 0 })
                  : t('{a} 段 · 待生图 {b} 张 · 待动效 {c} 段', {
                    a: handoff.handoff?.counts?.segments ?? plan.segments.length,
                    b: handoff.handoff?.counts?.pendingImages ?? 0,
                    c: handoff.handoff?.counts?.pendingMotions ?? 0,
                  })}
            </small>
            <span className="md-grow" />
            <button type="button" className="md-btn is-small" onClick={() => { navigator.clipboard?.writeText(handoff.promptText).catch(() => {}); toast(t('已复制指令')) }}>
              {t('复制指令')}
            </button>
            <button type="button" className="md-btn is-small" onClick={onSyncAg}>
              <Icon name="refresh" size={11} />{t('同步产物')}
            </button>
          </div>
          <code>{handoff.promptText}</code>
        </div>
      ) : null}

      <div className={`md-video-body ${film ? 'has-film' : 'is-empty'} ${editMode ? '' : 'is-plan-only'}`}>
        {editMode ? (
        <div className="md-video-stage">
          {film ? (
            <>
            <div className="md-video-result">
              {videoSrc ? (
                <video
                  ref={player}
                  src={videoSrc}
                  controls
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={follow}
                  onTimeUpdate={follow}
                  onSeeked={follow}
                />
              ) : (
                <div className={`md-video-result-loading ${videoError ? 'is-error' : ''}`}>
                  <span>{videoLoading ? t('成片加载中…') : t('成片加载失败：{error}', { error: videoError || '未知错误' })}</span>
                  {!videoLoading && onReloadVideo ? (
                    <button type="button" className="md-btn is-small" onClick={onReloadVideo}>
                      <Icon name="refresh" size={11} />{t('重新加载')}
                    </button>
                  ) : null}
                </div>
              )}
              <div className="md-video-result-bar">
                <small>
                  {t('{n} 个镜头 · {m} 张字幕', { n: render.shotCount ?? 0, m: render.captionCount ?? 0 })}
                  {render.quality?.fallback ? ` · ${t('{n} 条素材回退到低清', { n: render.quality.fallback })}` : ''}
                </small>
                <div className="md-video-result-acts">
                  <button type="button" className="md-btn is-small" onClick={onOpen}><Icon name="upRight" size={11} />{t('在 ChatCut 里改')}</button>
                  <button type="button" className="md-btn is-small" disabled={busy} onClick={onExport}><Icon name="refresh" size={11} />{t('重新导出')}</button>
                </div>
              </div>
              {stuck ? <p className="md-video-stale">{t('这条成片在当前页面跳不动（播放器拿不到可定位的进度），刷新一次页面再试。')}</p> : null}
              {staleFilm ? <p className="md-video-stale">{t('这版成片是改稿前剪的，时间可能对不上，重新导出后再对。')}</p> : null}
            </div>
            <div className="md-video-review">
              <div className="md-video-review-head">
                <b>{t('审片反馈')}</b>
                {review?.notes ? <small>{t('已保存审片反馈')}</small> : null}
                <span className="md-grow" />
                {captionPending ? (
                  <small className="is-warn">{t('等待 Antigravity 回传 captionSpec（字幕样式/安全区）')}</small>
                ) : captionSpec ? (
                  <small className="is-ok">{captionLabel}</small>
                ) : null}
              </div>
              <textarea
                className="md-video-review-input"
                rows={3}
                spellCheck={false}
                value={reviewNotes}
                onChange={event => onReviewNotes?.(event.target.value)}
                placeholder={t('写下对当前成片的审美意见：动效有没有停、9:16 有没有多个观点同屏、字幕挡住了什么……')}
              />
              <div className="md-video-review-acts">
                <small>{t('打包时自动附上每段成片样张，要求 Antigravity 回传字幕样式/安全区。')}</small>
                <small>{t('只改某一段：展开右侧对应章节，写修改要求后点「只改这一段」。')}</small>
                <span className="md-grow" />
                <button
                  type="button"
                  className="md-btn is-small"
                  disabled={reviewBusy || busy || !reviewNotes.trim()}
                  onClick={onSaveReview}
                >
                  {reviewBusy ? t('保存中…') : t('保存反馈')}
                </button>
                {review?.sentAt ? (
                  <button
                    type="button"
                    className="md-btn is-small"
                    disabled={reviewBusy || busy}
                    title={t('把 Antigravity 的视觉修改、captionSpec 和修改说明一起导回工作台')}
                    onClick={onSyncAg}
                  >
                    <Icon name="refresh" size={11} />{t('导入 Antigravity 修改')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="md-btn is-small is-primary"
                  disabled={reviewBusy || busy || !reviewNotes.trim()}
                  onClick={onReviewHandoff}
                >
                  <Icon name="spark" size={11} />{reviewBusy ? t('打包中…') : t('保存并发回 Antigravity 修订')}
                </button>
              </div>
              {review?.reply?.notes ? (
                <div className="md-video-review-reply">
                  <div className="md-video-review-reply-head">
                    <b>{t('Antigravity 修改说明')}</b>
                    <small>{t('已导入')}</small>
                  </div>
                  <p>{review.reply.notes}</p>
                </div>
              ) : null}
            </div>
            </>
          ) : (
            <div className="md-video-stage-empty">
              <b>{t('成片还没出来')}</b>
              <p>{t('先在右边决定每一段哪些镜用电影、哪些要生成，再点「在 ChatCut 里剪」生成成片。')}</p>
            </div>
          )}
        </div>
        ) : null}

        <div className="md-video-script">
          {editMode && film && chapterSeg ? (
            <div className="md-chapter-now">
              <div className="md-chapter-now-head">
                <b>{t('章节预览 · 片段 {no}｜{title}', { no: chapterSeg.no, title: chapterSeg.title })}</b>
                <small>{clock(chapterSeg.startMs)}–{clock(chapterSeg.endMs)}</small>
              </div>
              {videoSrc ? (
                <video
                  ref={chapterPlayer}
                  className="md-chapter-now-video"
                  src={videoSrc}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={syncChapterPlayer}
                  onTimeUpdate={stopChapterAtEnd}
                />
              ) : (
                <div className="md-chapter-now-empty">
                  {videoLoading
                    ? t('本段预览加载中…')
                    : t('本段预览加载失败：{error}', { error: videoError || '未知错误' })}
                  {!videoLoading && onReloadVideo ? (
                    <button type="button" className="md-btn is-small" onClick={onReloadVideo}>{t('重新加载')}</button>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
          {plan.refs.length ? (
            <details className="md-video-refs-box">
              <summary>{t('素材引用 · {n}', { n: plan.refs.length })}</summary>
              <div className="md-video-refs">
              {plan.refs.map(ref => (
                <label key={ref.title} className={`md-ref-row ${ref.itemId ? 'is-ok' : 'is-missing'}`}>
                  <span className="md-ref-name">《{ref.title}》·{ref.count}</span>
                  <select
                    className="md-ref-pick"
                    value={ref.itemId ?? ''}
                    onChange={event => onBind?.(ref.title, event.target.value)}
                  >
                    <option value="">{ref.itemId ? t('取消绑定') : t('选择素材…')}</option>
                    {videos.map(item => (
                      <option key={item.id} value={item.id}>{String(item.alias || item.title || item.id).slice(0, 30)}</option>
                    ))}
                  </select>
                </label>
              ))}
              </div>
            </details>
          ) : null}

          <ol className="md-shot-list">
            {plan.segments.map((segment, segIndex) => {
              const segKey = segment.visualKey || `s${segment.no}`
              const segGen = segment.shots.filter(shot => shot.kind !== 'clip').length
              const segReview = segmentReviews[segKey] ?? null
              const reviewDraft = segReviewDraft[segKey] ?? segReview?.notes ?? ''
              const isOpen = openSegKey === segKey
              return (
                <li
                  key={segKey}
                  className={[segment.start === null ? 'is-missing' : '', where.seg === segIndex ? 'is-on' : '', chapterIndex === segIndex ? 'is-picked' : '', isOpen ? 'is-open' : ''].filter(Boolean).join(' ')}
                >
                  <header>
                    <button
                      type="button"
                      className="md-shot-head"
                      disabled={!film}
                      title={film ? t('跳到 {time}', { time: clock(segment.startMs) }) : t('成片还没出来')}
                      onClick={() => { setPickedSegIndex(segIndex); jump(segment.startMs) }}
                    >
                      <time>{clock(segment.startMs)}</time>
                      <b>{t('片段 {no}｜{title}', { no: segment.no, title: segment.title })}</b>
                    </button>
                    <button
                      type="button"
                      className="md-seg-toggle"
                      aria-expanded={isOpen}
                      onClick={() => { setPickedSegIndex(segIndex); setOpenSegKey(isOpen ? '' : segKey) }}
                    >
                      {isOpen ? t('收起') : editMode ? t('改这一段') : t('配画面')}
                    </button>
                  </header>
                  <div className="md-seg-details">
                  {editMode && segGen ? (
                    <div className="md-seg-review">
                      <div className="md-seg-review-head">
                        <b>{t('只改这一段')}</b>
                        {segReview?.sentAt ? <small className="is-ok">{t('已发给 Antigravity')}</small> : null}
                      </div>
                      <textarea
                        className="md-video-review-input"
                        rows={3}
                        spellCheck={false}
                        value={reviewDraft}
                        placeholder={t('这一段哪里有问题、怎么改？只发这一段和本段成片样张。')}
                        onChange={event => setSegReviewDraft(current => ({ ...current, [segKey]: event.target.value }))}
                      />
                      <div className="md-seg-review-acts">
                        <small>{t('只打包这一段，不会重做整片。')}</small>
                        <span className="md-grow" />
                        <button
                          type="button"
                          className="md-btn is-small is-primary"
                          disabled={reviewBusy || busy || !reviewDraft.trim()}
                          onClick={() => onSendSegmentReview?.(segKey, reviewDraft)}
                        >
                          <Icon name="spark" size={11} />{reviewBusy ? t('打包中…') : t('只改这一段')}
                        </button>
                      </div>
                      {segReview?.reply?.notes ? (
                        <div className="md-video-review-reply">
                          <div className="md-video-review-reply-head">
                            <b>{t('Antigravity 修改说明')}</b>
                            <small>{t('已导入')}</small>
                          </div>
                          <p>{segReview.reply.notes}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  <ul>
                    {segment.shots.map((shot, index) => {
                      const key = `${segment.no}-${shot.index}`
                      const rawPick = picks[key]
                      const pick = pickSec(rawPick)
                      const pickObj = rawPick && typeof rawPick === 'object' ? rawPick : null
                      const keepAudio = Boolean(pickObj?.keepAudio ?? shot.keepAudio)
                      const vAsset = shot.visualAsset ?? null
                      const isImageAsset = /\.(png|jpe?g|webp|gif|svg)$/i.test(vAsset?.file ?? '')
                      const isVisual = shot.kind === 'image' || shot.kind === 'motion'
                      const open = sceneFor === key
                      const scenes = shot.materialItemId ? sceneCache[shot.materialItemId] : null
                      return (
                        <li key={index} className={where.seg === segIndex && where.shot === index ? 'is-on' : ''}>
                          {shot.segmentWide ? (
                            <span
                              className="md-slot-kind is-wide"
                              title={shot.filmSpec ? t('Antigravity 已选定影视版本，工作台自动搜片') : t('Antigravity 为整段生成并同步的视觉卡')}
                            >
                              {shot.filmSpec ? t('整段电影') : t('整段视觉')}
                            </span>
                          ) : (
                            <span className="md-slot-kind" role="group" aria-label={t('这一镜用什么画面')}>
                              {SHOT_KINDS.map(item => (
                                <button
                                  key={item.kind}
                                  type="button"
                                  aria-pressed={shot.kind === item.kind}
                                  className={shot.kind === item.kind ? 'is-on' : ''}
                                  title={item.kind === 'clip' ? t('用电影切片') : item.kind === 'image' ? t('生成一张空镜静帧') : t('生成一段 SVG 动效')}
                                  onClick={() => onSegmentPatch?.(segKey, { slot: index, kind: item.kind })}
                                >
                                  {t(item.label)}
                                </button>
                              ))}
                            </span>
                          )}
                          <button
                            type="button"
                            className="md-shot-time"
                            disabled={!film}
                            title={film ? t('跳到 {time}', { time: clock(shot.atMs) }) : t('成片还没出来')}
                            onClick={() => { setPickedSegIndex(segIndex); jump(shot.atMs) }}
                          >
                            {clock(shot.atMs)}
                          </button>
                          <span className="md-slot-text">
                            {shot.material ? <em>《{shot.material}》</em> : null}
                            {shot.text}
                            {shot.filmSpec?.film ? <small className="md-shot-reason" title={shot.filmSpec.reason || ''}> · {shot.filmSpec.film}</small> : null}
                            {pickObj?.reason ? <b className="md-shot-reason"> · {pickObj.reason}</b> : null}
                          </span>
                          {shot.effect ? <small>{shot.effect}</small> : null}
                          {shot.kind === 'clip' && !shot.material ? <span className="md-shot-note">{t('缺片名')}</span> : null}
                          {vAsset?.file ? (
                            <span className="md-shot-vasset">
                              <button
                                type="button"
                                className="md-vasset-open"
                                title={[t('预览视觉资产'), vAsset.model].filter(Boolean).join(' · ')}
                                aria-label={t('预览视觉资产')}
                                onClick={() => openPreview(segment, shot)}
                              >
                                {isImageAsset ? (
                                  <img src={mediaPreviewSrc(vAsset.file, vAsset.at)} alt="" />
                                ) : (
                                  <Icon name="play" size={11} />
                                )}
                                <small>{t('预览')}</small>
                              </button>
                              {onClearVisual ? (
                                <button type="button" className="md-vasset-remove" aria-label={t('移除视觉资产')} onClick={() => onClearVisual(segKey, index)}>×</button>
                              ) : null}
                            </span>
                          ) : isVisual ? (
                            <span className="md-shot-pending">{t('待生成')}</span>
                          ) : null}
                          {shot.kind === 'clip' && shot.materialItemId ? (
                            <button
                              type="button"
                              className={`md-shot-audio ${keepAudio ? 'is-on' : ''}`}
                              title={keepAudio ? t('本镜保留电影原声（点击关闭）') : t('点击开启本镜电影原声气口')}
                              onClick={() => onPick?.(key, {
                                start: pick ?? 0,
                                end: pickObj?.end ?? 0,
                                sceneIndex: pickObj?.sceneIndex ?? -1,
                                keepAudio: !keepAudio,
                                reason: pickObj?.reason ?? '',
                              })}
                            >
                              {t('原声')}
                            </button>
                          ) : null}
                          {shot.kind === 'clip' && shot.materialItemId ? (
                            <button type="button" className={`md-shot-scene ${pick !== undefined ? 'is-on' : ''}`} onClick={() => toggleScenes(segment, shot)}>
                              {pick !== undefined ? t('从 {time} 起', { time: clock(pick * 1000) }) : t('场景')}
                            </button>
                          ) : null}
                          {open ? (
                            <div className="md-scene-strip">
                              {sceneLoading || !scenes ? <span className="md-scene-loading">{t('视觉索引加载中…')}</span> : null}
                              {scenes?.length ? scenes.map((scene, i) => {
                                const tSec = Number(scene.start ?? scene.t ?? 0)
                                return (
                                  <button
                                    type="button"
                                    key={i}
                                    className={pick !== undefined && Math.abs(pick - tSec) < 0.3 ? 'is-on' : ''}
                                    title={[`${clock(tSec * 1000)}`, scene.shotType, scene.desc || scene.action, scene.dialogue ? `台词：${scene.dialogue}` : ''].filter(Boolean).join(' · ')}
                                    onClick={() => onPick?.(key, {
                                      start: tSec,
                                      end: Number(scene.end ?? 0) || 0,
                                      sceneIndex: Number.isInteger(scene.index) ? scene.index : i,
                                      keepAudio,
                                      reason: scene.desc || scene.action || '',
                                    })}
                                  >
                                    {scene.thumb ? <img src={mediaPreviewSrc(scene.thumb)} alt="" loading="lazy" /> : <span className="md-scene-empty" />}
                                    <small>{clock(tSec * 1000)}{scene.shotType ? ` ${scene.shotType}` : ''}</small>
                                    {scene.desc ? <span className="md-scene-desc">{scene.desc}</span> : null}
                                  </button>
                                )
                              }) : null}
                              {scenes?.length ? (
                                <div className="md-scene-actions">
                                  <button type="button" className="md-scene-reset" onClick={() => toggleScenes(segment, shot, true)}>{t('重跑视觉索引')}</button>
                                  <button type="button" className="md-scene-reset" onClick={() => onPick?.(key, null)}>{t('从头')}</button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                  {segGen ? (
                    <div className="md-seg-prompt">
                      <textarea
                        className="md-seg-input"
                        rows={2}
                        spellCheck={false}
                        value={segDraft[segKey] ?? segment.visualPrompt ?? ''}
                        placeholder={t('这一段要什么画面、什么气质。留空就用卡片里写的那句画面描述。')}
                        onChange={event => setSegDraft(current => ({ ...current, [segKey]: event.target.value }))}
                        onBlur={event => commitPrompt(segment, event.target.value)}
                      />
                      <div className="md-seg-acts">
                        <small className="md-seg-hint">{t('改完提示词，只重做这一段，别的段不动。')}</small>
                        <span className="md-grow" />
                        <button type="button" className="md-btn is-small" disabled={handoffBusy} onClick={onSyncAg}>
                          <Icon name="refresh" size={11} />{t('同步产物')}
                        </button>
                        <button type="button" className="md-btn is-small is-primary" disabled={handoffBusy} onClick={() => onRegenSegment?.(segKey, segDraft[segKey] ?? segment.visualPrompt ?? '')}>
                          <Icon name="spark" size={11} />{handoffBusy ? t('打包中…') : t('只重做这一段')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  </div>
                </li>
              )
            })}
          </ol>

          {plan.warnings.length ? (
            <div className="md-video-warn">
              <b>{t('{n} 条要处理', { n: plan.warnings.length })}</b>
              <ul>{plan.warnings.slice(0, 8).map((text, index) => <li key={index}>{text}</li>)}</ul>
            </div>
          ) : null}
          {missing.length ? <p className="md-video-hint">{t('缺的素材可直接点顶部「自动配片」自动从 YouTube 检索下载并打视觉标签。')}</p> : null}
        </div>
      </div>
      {previewAt !== null && previewRows[previewAt] ? (
        <VisualPreview
          rows={previewRows}
          index={previewAt}
          onIndex={setPreviewAt}
          onClose={() => setPreviewAt(null)}
        />
      ) : null}
    </div>
  )
}
