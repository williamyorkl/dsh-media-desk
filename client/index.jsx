// dsh-media-desk 浏览器半片：侧栏入口 + main 全局面板。
import React from 'react'
import { HomeView } from './canvas.jsx'
import { FootageView } from './footage.jsx'
import { ChatDock } from './chat.jsx'
import { ContentView } from './content.jsx'
import { PostView } from './post.jsx'
import { ProjectView } from './project.jsx'
import { captureFiles, captureUrl, dispatchOps, loadDesk, setDesk, toast, undo, useDesk } from './desk.js'
import { InsightsView } from './insights.jsx'
import { StyleView } from './style.jsx'
import { ScheduleView } from './schedule.jsx'
import { ModelButton, ModelPicker } from './modelpick.jsx'
import { LayoutDialog, SettingsDialog } from './settings.jsx'
import { Studio } from './studio.jsx'
import css from './styles.css'
import { lang, subscribeLang, t, useLang } from './i18n.js'
import { updateUrl, useVersionInfo } from './version.js'
import { Dialog, FormDialog, Icon, IconButton, Toast } from './ui.jsx'
import { extractUrl } from '../src/url.js'
import { readZoom, writeZoom, zoomAction, zoomIn, zoomOf, zoomOut, zoomPercent } from './zoom.js'

const PANEL_ID = 'media-desk'

// navKey：同一个中文在别处意思不同（单数的“灵感”“风格”），英文导航另查一条
const NAV = [
  { id: 'home', label: '灵感', navKey: '灵感（导航）' },
  { id: 'footage', label: '素材', navKey: '素材（导航）' },
  { id: 'content', label: '内容' },
  { id: 'schedule', label: '排期' },
  { id: 'insights', label: '复盘' },
  { id: 'style', label: '风格库', navKey: '风格库（导航）' },
]

const VIEWS = { home: HomeView, footage: FootageView, project: ProjectView, post: PostView, content: ContentView, schedule: ScheduleView, insights: InsightsView, style: StyleView }

function CaptureDialog() {
  const capture = useDesk(s => s.capture)
  const [tab, setTab] = React.useState('text')
  const [text, setText] = React.useState('')
  const [url, setUrl] = React.useState('')
  const [purpose, setPurpose] = React.useState('idea')
  const [busy, setBusy] = React.useState(false)
  const fileInput = React.useRef(null)
  React.useEffect(() => {
    if (!capture) return
    setTab(capture.tab ?? 'text')
    setText('')
    setUrl('')
    setPurpose('idea')
  }, [capture])
  if (!capture) return null
  const close = () => setDesk({ capture: null })
  const save = async (event) => {
    event.preventDefault()
    setBusy(true)
    if (tab === 'link') {
      const link = extractUrl(url)
      if (!link) {
        toast(t('没找到链接，请贴一条链接或包含链接的分享文案'), { error: true })
        setBusy(false)
        return
      }
      const id = await captureUrl(link, {
        pools: purpose === 'both' ? ['idea', 'footage'] : [purpose],
      })
      if (id) close()
    } else if (tab === 'quote' || tab === 'text') {
      const value = text.trim()
      if (value) {
        await dispatchOps([{ op: 'add_item', kind: tab === 'quote' ? 'quote' : 'note', title: tab === 'quote' ? value : value.split(/[。！？\n]|[.!?](?=\s|$)/)[0].slice(0, 40), body: tab === 'quote' ? '' : value }], { label: t('记下灵感') })
        close()
      }
    }
    setBusy(false)
  }
  const tabs = [['text', t('笔记')], ['quote', t('金句')], ['link', t('链接')], ['file', t('图片/视频')]]
  return (
    <Dialog title={t('记下一个灵感')} onClose={close} width={480}>
      <div className="md-capture-tabs" role="tablist">
        {tabs.map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <form className="md-form" onSubmit={save}>
        {tab === 'link' ? (
          <>
            <label className="md-field">
              <span>{t('链接')}</span>
              <input type="text" inputMode="url" required value={url} onChange={e => setUrl(e.target.value)} placeholder={t('粘贴链接或整段分享文案')} />
              <small>{t('可以直接粘贴整段分享文案，系统会自动提取链接并读取标题、简介和封面。')}</small>
            </label>
            <div className="md-field">
              <span>{t('放进哪里')}</span>
              <div className="md-chips">
                <button type="button" className={purpose === 'idea' ? 'is-on' : ''} onClick={() => setPurpose('idea')}>{t('灵感')}</button>
                <button type="button" className={purpose === 'footage' ? 'is-on' : ''} onClick={() => setPurpose('footage')}>{t('素材')}</button>
                <button type="button" className={purpose === 'both' ? 'is-on' : ''} onClick={() => setPurpose('both')}>{t('两用')}</button>
              </div>
              <small>{purpose === 'footage' ? t('素材只存视频，不转录、不拆解，留给剪辑用。') : purpose === 'both' ? t('既拆解也留着剪辑。') : t('灵感会转录、拆解，用来写稿。')}</small>
            </div>
          </>
        ) : tab === 'file' ? (
          <button type="button" className="md-dropzone" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={22} />
            <span>{t('选择图片或视频')}</span>
            <small>{t('也可以直接把文件拖到灵感墙上')}</small>
            <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={async (e) => { const files = [...e.target.files]; close(); await captureFiles(files) }} />
          </button>
        ) : (
          <label className="md-field">
            <span>{tab === 'quote' ? t('这句话') : t('想法')}</span>
            <textarea rows={4} required value={text} onChange={e => setText(e.target.value)} placeholder={tab === 'quote' ? t('好的选题不是想出来的……') : t('想到什么就写什么，之后再让助手补全。')} />
          </label>
        )}
        {tab === 'file' ? null : (
          <div className="md-form-foot">
            <span style={{ flex: 1 }} />
            <button type="button" className="md-btn" onClick={close}>{t('取消')}</button>
            <button type="submit" className="md-btn is-primary" disabled={busy}>{busy ? t('保存中…') : t('放到灵感墙')}</button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

function UpdateBadge() {
  const info = useVersionInfo()
  const href = updateUrl(info)
  if (!href) return null
  return (
    <a className="md-update" href={href} target="_blank" rel="noreferrer" title={t('新版本 {version} 已发布，点击查看更新说明', { version: info.latest })}>
      ↑ v{info.latest}
    </a>
  )
}

function SampleBadge() {
  const hasSample = useDesk(s => s.state.items.some(i => i.sample))
  if (!hasSample) return null
  return (
    <button type="button" className="md-sample" title={t('现在看到的内容都是示例，可以一键清空')} onClick={() => setDesk({
      dialog: {
        title: t('清空示例数据'),
        submitLabel: t('清空'),
        fields: [],
        onSubmit: () => dispatchOps([{ op: 'clear_samples' }], { label: t('清空示例数据') }),
      },
    })}>{t('示例数据 · 清空')}</button>
  )
}

/** 渲染兜底：组件崩了显示文字和原因，别让整页变成黑的。 */
class DeskBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[dsh-media-desk] render failed', error, info?.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#bbb', fontSize: 13, lineHeight: '22px', fontFamily: 'system-ui, sans-serif' }}>
          <b style={{ color: '#e88' }}>自媒体工作台渲染出错</b>
          <div style={{ marginTop: 8 }}>{String(this.state.error?.message || this.state.error)}</div>
          <div style={{ marginTop: 8, opacity: 0.7 }}>刷新页面可重试；原因也会打到控制台。</div>
        </div>
      )
    }
    return this.props.children
  }
}

export function Desk() {
  // 切换语言时整棵树重新渲染
  useLang()
  const ready = useDesk(s => Boolean(s.state))
  const error = useDesk(s => s.error)
  const view = useDesk(s => s.view)
  const dockOpen = useDesk(s => s.dockOpen)
  const canUndo = useDesk(s => s.canUndo)
  const rootRef = React.useRef(null)
  const [width, setWidth] = React.useState(1600)
  const narrow = width < 1020
  // 整棵界面的缩放（⌘+ / ⌘0）。存在 localStorage，刷新/重开还在；默认 100%。
  const [zoom, setZoom] = React.useState(readZoom)
  const zoomRef = React.useRef(zoom)
  zoomRef.current = zoom
  const setZoomLevel = React.useCallback((next) => {
    zoomRef.current = next
    setZoom(next)
    writeZoom(next)
  }, [])

  React.useEffect(() => { loadDesk() }, [])
  // 窗口窄的时候对话栏会盖住内容，默认收起，需要时再打开
  React.useEffect(() => {
    if (narrow) setDesk({ dockOpen: false })
  }, [narrow])
  React.useEffect(() => {
    const el = rootRef.current
    if (!el) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  React.useEffect(() => {
    const onKey = (event) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable
      if ((event.metaKey || event.ctrlKey) && event.key === 'z' && !event.shiftKey && !typing && canUndo) {
        event.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canUndo])
  // 字号缩放：和浏览器一样，⌘+ 放大、⌘− 缩小、⌘0 复位。换成自己的 CSS zoom，
  // 所以要先拦掉页面默认缩放；工作台不在屏幕上时（比如切去别的面板）不抢快捷键。
  React.useEffect(() => {
    const onKey = (event) => {
      const action = zoomAction(event)
      if (!action) return
      const el = rootRef.current
      if (!el || !el.isConnected || el.getClientRects().length === 0) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const current = zoomRef.current
      const next = action === 'in' ? zoomIn(current) : action === 'out' ? zoomOut(current) : 1
      setZoomLevel(next)
      toast(t('界面缩放 {percent}%', { percent: Math.round(next * 100) }))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [setZoomLevel])
  // 缩放换了以后，等尺寸的代码（图表、选区菜单、预览）要按新的窗口尺寸重算一遍
  React.useEffect(() => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('resize'))
  }, [zoom])

  // 工作区有自己的对话栏
  const focused = useDesk(s => Boolean(s.focusId))
  const showDock = dockOpen && !focused
  const layoutOpen = useDesk(s => s.layoutOpen)
  const Active = VIEWS[view] ?? HomeView
  return (
    <div className={`md-root ${narrow ? 'is-narrow' : ''} ${width < 780 ? 'is-compact' : ''} ${showDock ? 'has-dock' : ''}`} ref={rootRef} data-zoom={zoom} style={{ '--md-zoom': zoom }}>
      <style>{css}</style>
      <div className="md-ambient" aria-hidden="true"><i /><i /><i /></div>
      <div className="md-main">
        <header className="md-topbar" data-window-drag="">
          <nav className="md-nav" aria-label={t('工作台导航')}>
            {NAV.map(entry => (
              <button type="button" key={entry.id} className={view === entry.id ? 'is-on' : ''} aria-current={view === entry.id ? 'page' : undefined} onClick={() => setDesk({ view: entry.id, focusId: null })}>{entry.navKey && lang() === 'en' ? t(entry.navKey) : t(entry.label)}</button>
            ))}
          </nav>
          <span style={{ flex: 1 }} />
          {ready ? <SampleBadge /> : null}
          {canUndo ? <IconButton icon="undo" label={t('撤销上一步')} onClick={undo} /> : null}
          {ready ? <ModelButton /> : null}
          {ready ? <UpdateBadge /> : null}
          <IconButton icon="gear" label={t('设置')} onClick={() => setDesk({ settingsOpen: true })} />
          {zoom !== 1 ? (
            <button type="button" className="md-zoom-chip" aria-label={t('界面缩放 {percent}%（⌘+ 放大，⌘0 恢复 100%）', { percent: Math.round(zoom * 100) })}
              title={t('界面缩放 {percent}%（⌘+ 放大，⌘0 恢复 100%）', { percent: Math.round(zoom * 100) })}
              onClick={() => { setZoomLevel(1); toast(t('界面缩放 {percent}%', { percent: 100 })) }}>{zoomPercent(zoom)}</button>
          ) : null}
          <span className="md-plug-ver" title="插件版本">v2.29.2</span>
          {showDock ? null : <button type="button" className="md-open-dock" onClick={() => setDesk({ dockOpen: true })}><Icon name="chat" size={15} />{t('助手')}</button>}
        </header>
        <main className="md-content" key={view}>
          {error ? (
            <div className="md-page"><p className="md-muted">{t('工作台加载失败：{error}', { error })}</p><button type="button" className="md-btn" onClick={loadDesk}>{t('重试')}</button></div>
          ) : ready ? <Active /> : <div className="md-loading"><span className="md-shimmer">{t('正在铺开灵感…')}</span></div>}
        </main>
        {ready ? <Studio /> : null}
      </div>
      <Lightbox />
      {ready && showDock ? <ChatDock /> : null}
      {ready ? <CaptureDialog /> : null}
      <FormDialog />
      {ready ? <SettingsDialog /> : null}
      {layoutOpen ? <LayoutDialog onClose={() => setDesk({ layoutOpen: false })} /> : null}
      {ready ? <ModelPicker /> : null}
      <Toast />
    </div>
  )
}

/** 原文配图的大图弹窗：占视窗 80%，双指捏合缩放、拖动平移（Mac 三指拖移也能用）。 */
function Lightbox() {
  const box = useDesk(s => s.lightbox)
  const images = box?.images ?? []
  const index = Math.max(0, Math.min(box?.index ?? 0, images.length - 1))
  const src = images[index]
  const stageRef = React.useRef(null)
  const dragRef = React.useRef(null)
  const [view, setView] = React.useState({ scale: 1, x: 0, y: 0 })
  const [dragging, setDragging] = React.useState(false)

  const close = () => setDesk({ lightbox: null })
  const go = next => setDesk({ lightbox: { images, index: next } })
  const reset = () => setView({ scale: 1, x: 0, y: 0 })

  // 以某个点为锚缩放：该点（舞台坐标）在屏幕上保持不动
  const zoomTo = (scale, cx, cy) => setView(v => {
    const next = Math.min(8, Math.max(1, scale))
    if (next === v.scale) return v
    const img = stageRef.current?.querySelector('img')
    const ox = img?.offsetLeft ?? 0
    const oy = img?.offsetTop ?? 0
    const k = next / v.scale
    return { scale: next, x: cx - ox - (cx - ox - v.x) * k, y: cy - oy - (cy - oy - v.y) * k }
  })
  const zoomAt = (factor, cx, cy) => setView(v => {
    const next = Math.min(8, Math.max(1, v.scale * factor))
    if (next !== v.scale) {
      const img = stageRef.current?.querySelector('img')
      const ox = img?.offsetLeft ?? 0
      const oy = img?.offsetTop ?? 0
      const k = next / v.scale
      return { scale: next, x: cx - ox - (cx - ox - v.x) * k, y: cy - oy - (cy - oy - v.y) * k }
    }
    return v
  })

  const zoomBy = (factor) => {
    const el = stageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const z = zoomOf(el)
    zoomAt(factor, rect.width / z / 2, rect.height / z / 2)
  }

  React.useEffect(() => { reset() }, [index, box])

  React.useEffect(() => {
    if (!box) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      // ⌘+ / ⌘− / ⌘0 交给整页的字号缩放（见 Desk），这里不抢
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowRight' && index < images.length - 1) go(index + 1)
      if (event.key === 'ArrowLeft' && index > 0) go(index - 1)
      if (event.key === '+' || event.key === '=') zoomBy(1.25)
      if (event.key === '-') zoomBy(0.8)
      if (event.key === '0') reset()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [box, index, images])

  // 触控板：双指捏合 = ctrl + wheel（缩放），双指滑动 = wheel（放大后平移）
  React.useEffect(() => {
    const el = stageRef.current
    if (!el || !src) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const z = zoomOf(el)
      if (event.ctrlKey) {
        zoomAt(Math.exp(-event.deltaY * 0.01), (event.clientX - rect.left) / z, (event.clientY - rect.top) / z)
        return
      }
      setView(v => (v.scale > 1 ? { ...v, x: v.x - event.deltaX / z, y: v.y - event.deltaY / z } : v))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [src, index])

  const onPointerDown = (event) => {
    if (event.button !== 0 || view.scale <= 1) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    setDragging(true)
  }
  const onPointerMove = (event) => {
    const start = dragRef.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    dragRef.current = { ...start, x: event.clientX, y: event.clientY }
    const z = zoomOf(event.currentTarget)
    setView(v => ({ ...v, x: v.x + dx / z, y: v.y + dy / z }))
  }
  const onPointerUp = (event) => {
    if (dragRef.current?.id !== event.pointerId) return
    dragRef.current = null
    setDragging(false)
  }
  const onDoubleClick = (event) => {
    const el = stageRef.current
    if (!el) return
    if (view.scale > 1) { reset(); return }
    const rect = el.getBoundingClientRect()
    const z = zoomOf(el)
    zoomTo(2.5, (event.clientX - rect.left) / z, (event.clientY - rect.top) / z)
  }

  if (!box || !src) return null
  const pannable = view.scale > 1
  return (
    <div className="md-lightbox" role="dialog" aria-modal="true" aria-label={t('原文配图 {n}', { n: index + 1 })}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="md-lightbox-card">
        <div ref={stageRef} className={`md-lightbox-stage ${pannable ? 'is-pannable' : ''} ${dragging ? 'is-dragging' : ''}`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}>
          <img src={src} alt={t('原文配图 {n}', { n: index + 1 })} draggable={false}
            style={{ transform: `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px) scale(${view.scale.toFixed(3)})` }} />
        </div>
        <footer className="md-lightbox-bar">
          <span className="md-lightbox-count">{index + 1} / {images.length}</span>
          <span className="md-lightbox-hint">{pannable ? t('拖动平移 · 双指捏合继续放大') : t('双指捏合缩放 · 双击放大')}</span>
          <span style={{ flex: 1 }} />
          <IconButton icon="chevL" label={t('上一张')} disabled={index === 0} onClick={() => go(index - 1)} />
          <IconButton icon="chevR" label={t('下一张')} disabled={index === images.length - 1} onClick={() => go(index + 1)} />
          <IconButton icon="zoomOut" label={t('缩小')} disabled={!pannable} onClick={() => zoomBy(0.8)} />
          <button type="button" className="md-lightbox-zoom" title={t('恢复适应窗口')} onClick={reset}>{Math.round(view.scale * 100)}%</button>
          <IconButton icon="zoomIn" label={t('放大')} disabled={view.scale >= 8} onClick={() => zoomBy(1.25)} />
          <a className="md-pill" href={src} download target="_blank" rel="noreferrer"><Icon name="save" size={13} />{t('下载')}</a>
          <IconButton icon="close" label={t('关闭')} onClick={close} />
        </footer>
      </div>
    </div>
  )
}

function PanelIcon({ size }) {
  return <Icon name="scatter" size={size} />
}

export const inject = ['slots']

export function apply(ctx) {
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Desk))
  // 侧栏的名字只在注册时读一次，换语言时重新注册
  ctx.effect(() => {
    let release = null
    const mount = () => {
      release?.()
      release = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 5,
        label: () => t('自媒体工作台'),
      }, PanelIcon))
    }
    mount()
    const off = subscribeLang(mount)
    return () => { off(); release?.() }
  }, 'dsh-media-desk: sidebar entry')
  mountBetterSidebar(ctx)
}

/**
 * 装了 dsh-better-sidebar 就再挂一个右侧栏的页面（#10）：左侧栏被别的插件整个接管时，
 * 这是唯一还点得到的入口。没装就什么都不做——它是软依赖，不进顶层的 inject。
 */
function mountBetterSidebar(ctx) {
  const register = inner => {
    const sidebar = inner.betterSidebar ?? inner.get?.('betterSidebar')
    if (typeof sidebar?.registerTab !== 'function') return
    inner.effect(() => sidebar.registerTab({
      id: `${PANEL_ID}:workbench`,
      title: () => t('自媒体工作台'),
      description: () => t('灵感、内容、排期、复盘、风格库'),
      icon: size => <PanelIcon size={size} />,
      order: 60,
      single: true,
      component: () => <DeskBoundary><Desk /></DeskBoundary>,
    }), 'dsh-media-desk: better-sidebar tab')
  }
  try {
    // 服务晚于我们就绪、或者中途被卸掉再装回，子作用域都会跟着重来
    if (typeof ctx.inject === 'function') ctx.inject(['betterSidebar'], register)
    else register(ctx)
  } catch (error) {
    console.warn('[dsh-media-desk] better-sidebar tab skipped:', error)
  }
}
