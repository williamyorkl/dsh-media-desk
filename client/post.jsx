// 帖子页：左边是我的草稿（演讲稿），右边是关联的灵感和标注。
// 侧栏保持显示，方便随时切项目/回灵感墙。
import React from 'react'
import { Rail } from './rail.jsx'
import { applyRewrite, autolinkItem, draftHandoff, draftImport, draftImportFiles, generateDraft, getDesk, loadDesk, newThreadId, openChatThread, openItem, postAnnotate, postFootage, postLink, postRemove, postUnannotate, postUpdate, setChatSelection, setDesk, toast, useDesk } from './desk.js'
import { candidateMaterials, locateQuote, rebaseRanges, sectionForMark, sectionOf } from '../src/draft.js'
import { pickableFor, postRefs, toggleId, withoutId } from '../src/pools.js'
import { threadForMark } from '../src/threads.js'
import { DurationMeter } from './duration.jsx'
import { t } from './i18n.js'
import { createTipLinger, REF_LINGER_MS, TIP_LINGER_MS } from './tip.js'
import { Icon } from './ui.jsx'
import { PolishPanel } from './polish.jsx'
import { VideoPanel } from './video.jsx'
import { VoicePanel } from './voice.jsx'

const mmss = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

const TIP_WIDTH = 288

function segmentList(item) {
  const rows = item?.clip?.transcript?.segments ?? []
  return rows.filter(row => row?.text).slice(0, 40)
}

export function PostView() {
  const posts = useDesk(s => s.state?.posts) ?? []
  const items = useDesk(s => s.state?.items) ?? []
  const projects = useDesk(s => s.state?.projects) ?? []
  const postId = useDesk(s => s.postId)
  const post = posts.find(row => row.id === postId)
  const project = projects.find(row => row.id === post?.projectId)

  const [title, setTitle] = React.useState(post?.title ?? '')
  const [draft, setDraft] = React.useState(post?.draft ?? '')
  const [tab, setTab] = React.useState('refs')
  const [openRef, setOpenRef] = React.useState(null)
  const [picker, setPicker] = React.useState('')
  const [sel, setSel] = React.useState({ start: 0, end: 0, text: '' })
  const [cites, setCites] = React.useState(post?.citations ?? [])
  const [genBusy, setGenBusy] = React.useState(false)
  const [handoffBusy, setHandoffBusy] = React.useState(false)
  // 导入 Antigravity 成果：Markdown 可分别进正文（视频稿）或「视频稿」面板（分镜稿）
  const [importOpen, setImportOpen] = React.useState(false)
  const [importLoading, setImportLoading] = React.useState(false)
  const [importFiles, setImportFiles] = React.useState([])
  const [importDir, setImportDir] = React.useState('')
  const [importPicked, setImportPicked] = React.useState(null)
  const [importBusy, setImportBusy] = React.useState('')
  const [importError, setImportError] = React.useState('')
  const importInputRef = React.useRef(null)
  const [fontSize, setFontSize] = React.useState(post?.fontSize ?? 15)
  const [aiMarks, setAiMarks] = React.useState(post?.aiMarks ?? [])
  const [aiDots, setAiDots] = React.useState([])
  const [dirty, setDirty] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState(post?.updatedAt ?? null)
  const [confirmGen, setConfirmGen] = React.useState(false)
  // 口播稿对照：右侧栏换成 ChatTTS 脚本
  const [voiceOpen, setVoiceOpen] = React.useState(false)
  // 视频稿：右侧栏换成 ChatCut 的剪辑执行卡
  const [videoOpen, setVideoOpen] = React.useState(false)
  // AI 审稿润色：右侧栏换成总编级 Review 面板
  const [polishOpen, setPolishOpen] = React.useState(false)
  const [hover, setHover] = React.useState(null)
  const [menu, setMenu] = React.useState(null)
  const [menuSource, setMenuSource] = React.useState(null)
  const [autoBusy, setAutoBusy] = React.useState(null)
  const marksRef = React.useRef(null)
  const mirrorRef = React.useRef(null)
  const wrapRef = React.useRef(null)
  const [busy, setBusy] = React.useState(false)
  const areaRef = React.useRef(null)
  const timer = React.useRef(null)

  // 悬浮卡：指针移开后先留几秒再消失，指针进卡片就取消这次消失
  const tipLinger = React.useMemo(() => createTipLinger({ show: setHover, hide: () => setHover(null) }), [])
  const showTip = tipLinger.show
  const hideTip = tipLinger.hide
  const keepTip = tipLinger.keep
  const lingerTip = tipLinger.linger
  React.useEffect(() => () => tipLinger.dispose(), [tipLinger])

  // 高亮层与 AI 圆点都靠镜像层对齐：宽度、滚动、字体一起同步
  const syncMarks = React.useCallback(() => {
    const area = areaRef.current
    const marks = marksRef.current
    if (!area || !marks) return
    marks.style.width = `${area.clientWidth}px`
    marks.scrollTop = area.scrollTop
    const mirror = mirrorRef.current
    const wrap = wrapRef.current
    if (!mirror || !wrap) return
    const wrapRect = wrap.getBoundingClientRect()
    mirror.style.width = `${area.clientWidth}px`
    mirror.style.height = `${area.clientHeight}px`
    const next = []
    for (const mark of aiMarks) {
      mirror.textContent = draft.slice(0, Math.max(0, mark.start))
      const probe = document.createElement('span')
      probe.textContent = '\u200b'
      mirror.appendChild(probe)
      const rect = probe.getBoundingClientRect()
      const top = rect.top - wrapRect.top - area.scrollTop
      if (top < -4 || top > area.clientHeight) continue
      next.push({ mark, left: 2, top: top + Math.max(6, fontSize * 0.55) })
    }
    setAiDots(next)
  }, [draft, aiMarks, fontSize])

  React.useEffect(() => { syncMarks() }, [draft, cites, syncMarks])
  React.useEffect(() => {
    window.addEventListener('resize', syncMarks)
    return () => window.removeEventListener('resize', syncMarks)
  }, [syncMarks])
  React.useEffect(() => {
    const area = areaRef.current
    if (!area || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => syncMarks())
    observer.observe(area)
    return () => observer.disconnect()
  }, [syncMarks])

  React.useEffect(() => {
    setTitle(post?.title ?? '')
    setDraft(post?.draft ?? '')
    setCites(post?.citations ?? [])
    setFontSize(post?.fontSize ?? 15)
    setAiMarks(post?.aiMarks ?? [])
  }, [post?.id])

  // 最新内容放在 ref 里，卸载/切页时能拿到，不受闭包影响
  const latest = React.useRef(null)
  latest.current = { title, draft, citations: cites, aiMarks }

  const persist = async (patch) => {
    if (!post?.id) return
    setSaving(true)
    try {
      await postUpdate(post.id, patch)
      setDirty(false)
      setSavedAt(new Date().toISOString())
    } finally {
      setSaving(false)
    }
  }

  // 输入后 900ms 存一次；失焦、手动保存、切页再兜底
  const queueSave = (patch) => {
    setDirty(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      persist(patch).catch(() => {})
    }, 900)
  }
  const flush = () => {
    clearTimeout(timer.current)
    persist({ ...latest.current }).then(() => loadDesk()).catch(() => {})
  }

  // 手动保存：Cmd/Ctrl + S
  React.useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        flush()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id])

  // 切走页面/刷新前尽量把最后一点改动送出去
  React.useEffect(() => {
    const onHide = () => {
      if (!latest.current) return
      if (document.visibilityState === 'hidden') postUpdate(post.id, latest.current).catch(() => {})
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onHide)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id])

  React.useEffect(() => () => {
    clearTimeout(timer.current)
    if (post?.id && latest.current) postUpdate(post.id, latest.current).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id])

  // 打开一篇稿子时拉一次最新状态：别的页面/窗口刚加的灵感也能立刻出现在「可关联」里
  React.useEffect(() => {
    if (!post?.id) return
    loadDesk()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id])

  // 每次打开帖子都从空白会话开始；从「历史」跳回来时保留选中的那条
  React.useEffect(() => {
    if (!post?.id) return
    if (getDesk().chatScope?.postId === post.id) return
    setDesk({ chatScope: { postId: post.id, threadId: newThreadId(), section: null, selection: null } })
  }, [post?.id])
  React.useEffect(() => () => setDesk({ chatScope: null }), [])

  // 助手给出的改写 → 按段落重写后应用，并留下 AI 标记
  const pendingRewrite = useDesk(s => s.pendingRewrite)
  React.useEffect(() => {
    if (!pendingRewrite || pendingRewrite.postId !== post?.id) return
    setDesk({ pendingRewrite: null })
    const selection = pendingRewrite.selection ?? null
    ;(async () => {
      try {
        const result = await applyRewrite(post.id, {
          start: selection?.start ?? 0,
          end: selection?.end ?? 0,
          selected: selection?.text ?? '',
          replacement: pendingRewrite.text,
          threadId: pendingRewrite.threadId ?? null,
        })
        // 服务端已经落了库，这里只把本地状态对齐
        if (result?.post) {
          setDraft(result.post.draft ?? '')
          setCites(result.post.citations ?? [])
          setAiMarks(result.post.aiMarks ?? [])
        }
        await loadDesk()
        toast(t('已按段落重写并应用'))
      } catch (err) {
        toast(err.message, { error: true })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRewrite])

  if (!post) {
    return (
      <div className="md-page-row">
        <Rail scope="editor" />
        <div className="md-page-body"><div className="md-page"><p className="md-muted">{t('这个帖子不存在，可能已经被删除了。')}</p></div></div>
      </div>
    )
  }

  // 参考和片源是帖子上的两份独立清单：inspirationIds / footageIds。
  // 在片源里删一条，参考里那条还在——两个页签不共享同一个列表。
  const { idea: ideaRefs, footage: footageRefs } = postRefs(post, items)
  // 上次生成初稿用到的材料凭据（主机记在帖子上）
  const draftSources = post.draftSources ?? null
  const sourcesTip = draftSources
    ? draftSources.refs.map(row => [
        row.title || t('未命名素材'),
        t('逐字稿 {a} 段 · 图片文字 {b} 字 · 原帖 {c} 字', { a: row.transcript, b: row.ocr, c: row.clipText }),
        row.insight ? t('拆解 {v} 观点 · {k} 知识点 · {i} 选题', { v: row.insight.viewpoints, k: row.insight.knowledge, i: row.insight.ideas }) : t('还没拆解'),
      ].join('\n')).join('\n\n')
    : ''
  // 所有还没关联的灵感都能加：本项目的排在前面，刚加的笔记也在里面
  // 两边的候选各自排除已关联的：参考按池筛（只挑灵感），片源只要有视频就能挑
  const ideaCandidates = candidateMaterials(items, post.projectId, post.inspirationIds ?? []).filter(row => pickableFor(row, 'idea'))
  const footageCandidates = candidateMaterials(items, post.projectId, post.footageIds ?? []).filter(row => pickableFor(row, 'footage'))
  const annotations = post.annotations ?? []

  const captureSel = () => {
    const area = areaRef.current
    if (!area) return
    const next = { start: area.selectionStart, end: area.selectionEnd, text: draft.slice(area.selectionStart, area.selectionEnd) }
    setSel(next)
    if (next.text.trim().length < 2) setMenu(null)
    return next
  }

  // 用隐藏镜像量出「选区末尾」的坐标，菜单放在这句下面
  const placeMenu = (offset) => {
    const area = areaRef.current
    const mirror = mirrorRef.current
    if (!area || !mirror) return
    mirror.style.width = `${area.clientWidth}px`
    mirror.style.height = `${area.clientHeight}px`
    mirror.textContent = draft.slice(0, Math.max(0, offset))
    const marker = document.createElement('span')
    marker.textContent = '\u200b'
    mirror.appendChild(marker)
    mirror.scrollTop = area.scrollTop
    const rect = marker.getBoundingClientRect()
    const width = 300
    const height = 320
    setMenu({
      left: Math.min(Math.max(8, rect.left), window.innerWidth - width - 8),
      top: Math.min(Math.max(8, rect.bottom + 6), window.innerHeight - height - 8),
    })
  }

  // 鼠标松开时，如果选中了文字，就在选中句末尾的下方弹出菜单
  const openMenu = () => {
    const picked = captureSel()
    if (!picked || !picked.text.trim()) {
      setMenu(null)
      setMenuSource(null)
      return
    }
    placeMenu(picked.end)
    setMenuSource(null)
    // 让助手知道当前选中的是哪一句（不动这次讨论本身）
    setChatSelection(post.id, { start: picked.start, end: picked.end, text: picked.text })
  }

  const autoLink = async (item) => {
    setAutoBusy(item.id)
    try {
      const result = await autolinkItem(post.id, item.id, sel.text)
      const match = result?.match
      if (!match) {
        toast(t('AI 判断这条素材没有合适的关联'))
        return
      }
      await postAnnotate(post.id, {
        inspirationId: item.id,
        segmentStart: match.segmentStart,
        segmentEnd: match.segmentEnd,
        segmentText: match.segmentText,
        quote: sel.text,
        point: sel.start,
        note: match.why,
      })
      await loadDesk()
      setMenu(null)
      toast(match.why ? t('已关联：{why}', { why: match.why }) : t('已关联'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setAutoBusy(null)
    }
  }

  const annotate = async (item, segment) => {
    setBusy(true)
    try {
      await postAnnotate(post.id, {
        inspirationId: item.id,
        segmentStart: segment.start,
        segmentEnd: segment.end,
        segmentText: segment.text,
        quote: sel.text,
        point: sel.start,
      })
      await loadDesk()
      toast(sel.text ? t('已标注给选中的文字') : t('已标注在光标处'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  const changeFont = (delta) => {
    const next = Math.max(13, Math.min(24, fontSize + delta))
    if (next === fontSize) return
    setFontSize(next)
    postUpdate(post.id, { fontSize: next }).catch(() => {})
  }

  const runGenerate = async () => {
    setGenBusy(true)
    const replacing = Boolean(draft.trim())
    // 先把还没存的改动落库，再整篇重写：不然 900ms 的定时器会把旧草稿写回去
    clearTimeout(timer.current)
    try {
      await persist({ ...latest.current }).catch(() => {})
      const result = await generateDraft(post.id)
      if (result?.post) {
        setDraft(result.post.draft ?? '')
        setCites(result.post.citations ?? [])
        setAiMarks(result.post.aiMarks ?? [])
        if (result.post.title) setTitle(result.post.title)
      }
      await loadDesk()
      // 整篇换过：旧的 AI 标记和分节讨论都清掉了，对话从这一篇重新开始
      if (replacing) setDesk({ chatScope: { postId: post.id, threadId: newThreadId(), section: null, selection: null }, chatHistory: false })
      // 告诉作者这次是谁写的：接了 Gemini 就是 Gemini 的那一档，没接就是默认模型
      const usedModel = result?.model || ''
      const usedEffort = result?.effort || ''
      const modelText = usedModel ? `${usedModel}${usedEffort ? ` · ${t('思考 {level}', { level: usedEffort })}` : ''}` : ''
      toast(modelText
        ? t('初稿已生成（{model}），含 {n} 处引用', { model: modelText, n: result?.post?.citations?.length ?? 0 })
        : t('初稿已生成，含 {n} 处引用', { n: result?.post?.citations?.length ?? 0 }))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setGenBusy(false)
    }
  }

  // 导出给本机 Antigravity：Prompt + 背景材料写进这篇的文件夹，Prompt 顺手复制到剪贴板
  const runHandoff = async () => {
    setHandoffBusy(true)
    try {
      const result = await draftHandoff(post.id)
      let copied = false
      try {
        await navigator.clipboard.writeText(result.prompt)
        copied = true
      } catch {}
      toast(copied
        ? t('已写入 {path}，Prompt 已复制；到 Antigravity 粘贴，生成后点「导入 AntiGravity 成果」', { path: result.promptPath })
        : t('已写入 {path}，打开 Prompt 文件复制；生成后点「导入 AntiGravity 成果」', { path: result.promptPath }))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setHandoffBusy(false)
    }
  }

  // 自动导入没找到成果时，才把手动选择作为兜底展开
  const openImportFallback = async (message) => {
    setImportError(message || '')
    setImportOpen(true)
    setImportPicked(null)
    setImportFiles([])
    setImportLoading(true)
    try {
      const data = await draftImportFiles(post.id)
      setImportFiles(Array.isArray(data.files) ? data.files : [])
      setImportDir(data.dir ?? '')
    } catch (err) {
      if (!message) setImportError(err.message)
    } finally {
      setImportLoading(false)
    }
  }

  const pickImportFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImportError('')
    try {
      if (file.size > 2_000_000) throw new Error(t('Markdown 文件太大，最多 2MB'))
      const text = await file.text()
      if (!text.trim()) throw new Error(t('Markdown 文件是空的'))
      if (text.length > 200_000) throw new Error(t('Markdown 太长，超过 20 万字'))
      setImportPicked({ name: file.name, text, size: file.size })
    } catch (err) {
      setImportPicked(null)
      setImportError(err.message)
    }
  }

  const finishImport = async (result, auto = false) => {
    const applied = result?.applied ?? {}
    if (applied.draft) {
      setTitle(result.post?.title ?? result.title ?? '')
      setDraft(result.post?.draft ?? result.draft ?? '')
      setCites(result.post?.citations ?? [])
      setAiMarks(result.post?.aiMarks ?? [])
    }
    setDirty(false)
    setSavedAt(result.post?.updatedAt ?? new Date().toISOString())
    await loadDesk()
    if (applied.storyboard) {
      setVideoOpen(true)
      setVoiceOpen(false)
      setPolishOpen(false)
      setImportOpen(false)
      setImportPicked(null)
    }
    if (applied.draft && applied.storyboard) toast(t(auto ? '已自动导入视频稿和分镜稿' : '视频稿和分镜稿已导入'))
    else if (applied.draft) toast(t(auto ? '已自动导入视频稿，正文和标题已更新' : '视频稿已导入，正文和标题已更新'))
    else if (applied.storyboard) toast(t(auto ? '已自动导入口播分镜稿' : '分镜稿已导入「视频稿」面板'))
    else toast(t('没有可导入的内容'), { error: true })
    if (result?.warnings?.length) toast(result.warnings.join(' '), { error: true })
  }

  // 点一下自动读完导出目录：按指引文件识别视频稿和口播稿（分镜稿），不用选文件
  const runAutoImport = async () => {
    if (importBusy) return
    setImportBusy('auto')
    setImportError('')
    setImportOpen(false)
    setImportPicked(null)
    clearTimeout(timer.current)
    try {
      // 有没落库的正文改动先存下；自动导入只导到口播稿时，不能把这部分丢掉
      if (dirty) {
        await postUpdate(post.id, { ...latest.current }).catch(() => {})
        setDirty(false)
      }
      const result = await draftImport(post.id, { target: 'auto' })
      await finishImport(result, true)
    } catch (err) {
      await openImportFallback(err.message)
    } finally {
      setImportBusy('')
    }
  }

  const runImport = async (target, source) => {
    if (!source || importBusy) return
    const key = `${target}:${source.path || source.name}`
    setImportBusy(key)
    setImportError('')
    // 视频稿会整篇替换：先停掉还没落库的自动保存，免得旧稿子把新导入的内容写回去
    clearTimeout(timer.current)
    try {
      // 只导分镜稿时，正文里还没保存的改动先存一下
      if (dirty && target === 'storyboard') {
        await postUpdate(post.id, { ...latest.current }).catch(() => {})
        setDirty(false)
      }
      const payload = source.text !== undefined
        ? { target, text: source.text, filename: source.name }
        : { target, path: source.path }
      const result = await draftImport(post.id, payload)
      await finishImport(result, false)
    } catch (err) {
      setImportError(err.message)
    } finally {
      setImportBusy('')
    }
  }

  const editDraft = (next) => {
    setCites(current => rebaseRanges(draft, next, current))
    setAiMarks(current => rebaseRanges(draft, next, current))
    setDraft(next)
    queueSave({ draft: next, citations: rebaseRanges(draft, next, cites), aiMarks: rebaseRanges(draft, next, aiMarks) })
  }

  // 高亮区间 = AI 生成时写入的引用 + 手动/自动关联的标注（标注按引用原文在草稿里定位）
  const markRanges = React.useMemo(() => {
    const ranges = []
    for (const cite of cites) {
      if (cite.end > cite.start && cite.end <= draft.length) ranges.push({ ...cite, kind: 'cite' })
    }
    for (const note of annotations) {
      const quote = String(note.quote || '').trim()
      if (quote.length < 2) continue
      const point = Math.max(0, Number(note.point) || 0)
      const exact = draft.slice(point, point + quote.length) === quote ? { start: point, end: point + quote.length } : locateQuote(draft, quote)
      if (!exact) continue
      ranges.push({ ...exact, kind: 'note', note })
    }
    return ranges
      .sort((a, b) => a.start - b.start)
      .filter((range, index, list) => index === 0 || range.start >= list[index - 1].end)
  }, [draft, cites, annotations])

  const markParts = React.useMemo(() => {
    if (!markRanges.length) return [draft]
    const parts = []
    let at = 0
    markRanges.forEach((range, index) => {
      if (range.start > at) parts.push(draft.slice(at, range.start))
      parts.push(
        <mark
          key={`mark-${index}`}
          className={`md-draft-mark ${range.kind === 'note' ? 'is-note' : ''}`}
          onMouseEnter={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            showTip({ left: Math.min(rect.left, window.innerWidth - TIP_WIDTH - 8), top: rect.bottom + 8, range })
          }}
          onMouseLeave={() => lingerTip(REF_LINGER_MS)}
          onClick={() => {
            const area = areaRef.current
            if (!area) return
            area.focus()
            area.setSelectionRange(range.start, range.end)
          }}
        >{draft.slice(range.start, range.end)}</mark>,
      )
      at = range.end
    })
    if (at < draft.length) parts.push(draft.slice(at))
    return parts
  }, [draft, markRanges, showTip, lingerTip])

  // 正文滚到某一段并选中它：标注、AI 标记都走这一个动作
  const reveal = (start, end) => {
    const area = areaRef.current
    if (!area) return
    const from = Math.max(0, Math.min(Number(start) || 0, draft.length))
    const to = Math.max(from, Math.min(Number(end) || from, draft.length))
    area.focus()
    area.setSelectionRange(from, to)
    const ratio = draft.length ? from / draft.length : 0
    area.scrollTop = Math.max(0, ratio * area.scrollHeight - area.clientHeight / 2)
  }

  const jump = (annotation) => {
    const point = annotation.point ?? 0
    const quote = String(annotation.quote || '')
    // 草稿可能改过：先按锚点，再容错定位
    let start = point
    if (quote && draft.slice(point, point + quote.length) !== quote) {
      const located = locateQuote(draft, quote)
      if (located) start = located.start
    }
    reveal(start, start + (quote.length || 0))
  }

  // 点 AI 标记回到产生这次改写的那次讨论（不是新开一个空会话）
  const openMarkThread = (mark) => {
    const section = sectionForMark(draft, mark)
    const thread = threadForMark(post, mark, section)
    // 区间对不上段落（比如整篇重写过）时不要乱跳位置，只把那次讨论打开
    const resolved = section.index > 0
    if (resolved) reveal(section.start, section.end)
    openChatThread({
      postId: post.id,
      threadId: thread?.id ?? null,
      // 对不上段落时交给后台沿用会话自己的节，别把它重新算成另一段
      section: resolved ? section : null,
    })
  }

  // 参考：只改 inspirationIds，片源那份不动
  const toggleRef = async (id) => {
    try {
      await postLink(post.id, toggleId(post.inspirationIds, id))
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  // 片源：只改 footageIds，参考那份不动
  const toggleFootage = async (id) => {
    try {
      await postFootage(post.id, toggleId(post.footageIds, id))
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  // 把一条素材移出参考：只断开关联，正文、标注和讨论都不动（再加回来就都还在）
  const removeRef = async (item) => {
    if (busy) return
    setBusy(true)
    try {
      await postLink(post.id, withoutId(post.inspirationIds, item.id))
      setOpenRef(current => (current === item.id ? null : current))
      await loadDesk()
      toast(t('已把「{title}」移出参考', { title: item.title }))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  // 移出片源：只动 footageIds
  const removeFootage = async (item) => {
    if (busy) return
    setBusy(true)
    try {
      await postFootage(post.id, withoutId(post.footageIds, item.id))
      await loadDesk()
      toast(t('已把「{title}」移出片源', { title: item.title }))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  const removePost = async () => {
    try {
      await postRemove(post.id)
      await loadDesk()
      setDesk({ view: 'project', projectId: post.projectId })
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  return (
    <div className="md-page-row">
      <Rail scope="editor" />
      <div className="md-page-body">
        <div className="md-post-view">
          <header className="md-post-head">
            <button type="button" className="md-back" onClick={() => setDesk({ view: 'project', projectId: post.projectId })}>
              <Icon name="chevL" size={14} />{project?.name ?? t('项目')}
            </button>
            <input
              className="md-post-title"
              value={title}
              onChange={event => { setDirty(true); setTitle(event.target.value); queueSave({ title: event.target.value }) }}
              onBlur={flush}
              placeholder={t('帖子标题')}
            />
            <span className="md-post-stats">{t('{a} 条参考 · {b} 条片源', { a: ideaRefs.length, b: footageRefs.length })} · {t('{n} 处标注', { n: annotations.length })}{aiMarks.length ? ` · ${t('{n} 段 AI 改写', { n: aiMarks.length })}` : ''}</span>
            <span className={`md-post-save ${dirty ? 'is-dirty' : ''}`}>
              {saving ? t('保存中…') : dirty ? t('未保存') : savedAt ? t('已保存 {time}', { time: new Date(savedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }) : ''}
            </span>
            <button type="button" className={`md-btn is-small ${polishOpen ? 'is-on' : ''}`} onClick={() => { setVoiceOpen(false); setVideoOpen(false); setPolishOpen(open => !open) }}>
              <Icon name="spark" size={12} />{t('审稿润色')}
            </button>
            <button type="button" className={`md-btn is-small ${voiceOpen ? 'is-on' : ''}`} onClick={() => { setVideoOpen(false); setPolishOpen(false); setVoiceOpen(open => !open) }}>
              <Icon name="play" size={12} />{t('口播稿')}
            </button>
            <button type="button" className={`md-btn is-small ${videoOpen ? 'is-on' : ''}`} onClick={() => { setVoiceOpen(false); setPolishOpen(false); setVideoOpen(open => !open) }}>
              <Icon name="film" size={12} />{t('视频稿')}
            </button>
            <button type="button" className="md-btn is-small" onClick={flush} disabled={saving}>{saving ? t('保存中…') : t('保存')}</button>
            <button type="button" className="md-post-trash" aria-label={t('删除帖子')} onClick={removePost}><Icon name="trash" size={14} /></button>
          </header>

          <div className="md-post-main">
            <div className="md-post-editor">
              <div className="md-post-tiprow">
                <p className="md-post-tip">{t('语音输入或直接打字。要引用素材时：先在草稿里选中文字（或放光标），再点右边片段的「引用」。')}</p>
                <div className="md-draft-size" role="group" aria-label={t('字号')}>
                  <button type="button" onClick={() => changeFont(-1)} disabled={fontSize <= 13} aria-label={t('减小字号')}>A−</button>
                  <span>{fontSize}</span>
                  <button type="button" onClick={() => changeFont(1)} disabled={fontSize >= 24} aria-label={t('增大字号')}>A＋</button>
                </div>
              </div>
              <DurationMeter text={draft} />
              <div className="md-draft-wrap" ref={wrapRef} style={{ '--draft-size': `${fontSize}px` }}>
                <textarea
                  ref={areaRef}
                  className="md-post-draft"
                  value={draft}
                  placeholder={t('在这里写你的演讲稿……')}
                  onChange={event => editDraft(event.target.value)}
                  onBlur={flush}
                  onSelect={captureSel}
                  onClick={captureSel}
                  onMouseUp={() => openMenu()}
                  onKeyUp={(event) => { captureSel(); if (event.key === 'Escape') { setMenu(null); hideTip() } }}
                  onScroll={() => { syncMarks(); setMenu(null); hideTip() }}
                />
                <div ref={marksRef} className="md-draft-marks" aria-hidden="true">{markParts}</div>
                <div ref={mirrorRef} className="md-draft-mirror" aria-hidden="true" />
                {aiDots.map((dot, index) => (
                  <button
                    type="button"
                    key={`ai-${index}`}
                    className="md-draft-ai"
                    style={{ left: dot.left, top: dot.top }}
                    aria-label={t('这段和 AI 讨论过')}
                    onMouseEnter={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect()
                      showTip({ left: Math.min(rect.right + 8, window.innerWidth - TIP_WIDTH - 8), top: rect.top, aiMark: dot.mark })
                    }}
                    onMouseLeave={() => lingerTip(TIP_LINGER_MS)}
                    onFocus={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect()
                      showTip({ left: Math.min(rect.right + 8, window.innerWidth - TIP_WIDTH - 8), top: rect.top, aiMark: dot.mark })
                    }}
                    onBlur={() => lingerTip(TIP_LINGER_MS)}
                    onClick={() => { hideTip(); openMarkThread(dot.mark) }}
                  />
                ))}
                {hover?.aiMark ? (
                  <button
                    type="button"
                    className="md-draft-tip is-ai is-clickable"
                    style={{ left: hover.left, top: hover.top }}
                    onMouseEnter={keepTip}
                    onMouseLeave={() => lingerTip(TIP_LINGER_MS)}
                    onClick={() => { hideTip(); openMarkThread(hover.aiMark) }}
                  >
                    <div className="md-draft-tip-head">
                      <span className="md-draft-tip-badge">AI</span>
                      <b>{t('这段由助手改写过')}</b>
                      <small>{new Date(hover.aiMark.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</small>
                    </div>
                    {hover.aiMark.question ? <p className="md-draft-tip-q">{String(hover.aiMark.question).slice(0, 60)}</p> : null}
                    {hover.aiMark.answer ? <p className="md-draft-tip-a">{String(hover.aiMark.answer).slice(0, 140)}</p> : null}
                    <span className="md-draft-tip-hint">{t('点击打开这段讨论')}</span>
                  </button>
                ) : hover ? (() => {
                  const row = hover.range
                  const note = row.note
                  const source = items.find(entry => entry.id === (note ? note.inspirationId : row.inspirationId))
                  const start = note ? note.segmentStart : row.segmentStart
                  const end = note ? note.segmentEnd : row.segmentEnd
                  const time = start !== null && start !== undefined ? `${mmss(start)}–${mmss(end)}` : ''
                  return (
                    <div
                      className="md-draft-tip is-live"
                      style={{ left: hover.left, top: hover.top }}
                      onMouseEnter={keepTip}
                      onMouseLeave={() => lingerTip(REF_LINGER_MS)}
                    >
                      <b>{source?.title || t('已移出的素材')}</b>
                      {time ? <small>{time}</small> : null}
                      <p>{note ? (note.note || note.segmentText || t('已标注')) : (row.segmentText || t('这段正文引用自这条素材'))}</p>
                    </div>
                  )
                })() : null}
              </div>
            </div>

            {menu ? (
              <div className="md-sel-menu" style={{ left: menu.left, top: menu.top }} onMouseDown={event => event.preventDefault()}>
                <div className="md-sel-menu-head">
                  <b>{menuSource ? (ideaRefs.find(ref => ref.id === menuSource)?.title || t('灵感')) : t('引用选中的文字')}</b>
                  <button type="button" aria-label={t('关闭')} onClick={() => setMenu(null)}><Icon name="close" size={12} /></button>
                </div>
                {menuSource ? (
                  <div className="md-sel-menu-list">
                    {segmentList(ideaRefs.find(ref => ref.id === menuSource)).map((segment, index) => (
                      <button type="button" key={index} className="md-sel-menu-seg" onClick={async () => {
                        const item = ideaRefs.find(ref => ref.id === menuSource)
                        if (!item) return
                        setMenu(null)
                        await annotate(item, segment)
                      }}>
                        <span className="md-sel-menu-time">{segment.start !== null ? mmss(segment.start) : t('正文')}</span>
                        <span className="md-sel-menu-text">{segment.text}</span>
                      </button>
                    ))}
                    <button type="button" className="md-sel-menu-back" onClick={() => setMenuSource(null)}>{t('返回')}</button>
                  </div>
                ) : (
                  <div className="md-sel-menu-list">
                    <button type="button" className="md-sel-menu-ask" onClick={() => {
                      setMenu(null)
                      openChatThread({
                        postId: post.id,
                        section: sectionOf(draft, sel.start, sel.end),
                        selection: { start: sel.start, end: sel.end, text: sel.text },
                        quote: { label: t('草稿选段'), text: sel.text },
                        pendingAsk: t('我选中了草稿里的这句：「{quote}」。1）它能不能和已关联的灵感建立引用关系？2）这句还能引出哪些拓展或引入点？如果值得改，给一版可直接替换的改写。', { quote: sel.text }),
                      })
                    }}>
                      <Icon name="spark" size={12} />{t('问助手：能引什么、能拓展什么')}
                    </button>
                    {ideaRefs.length ? ideaRefs.map(item => (
                      <div key={item.id} className="md-sel-menu-item">
                        <button type="button" className="md-sel-menu-pick" onClick={() => setMenuSource(item.id)}>
                          <span>{item.title}</span>
                          <Icon name="chevR" size={11} />
                        </button>
                        <button type="button" className="md-sel-menu-auto" disabled={autoBusy === item.id} onClick={() => autoLink(item)}>{autoBusy === item.id ? t('分析中…') : t('自动关联')}</button>
                      </div>
                    )) : <p className="md-sel-menu-empty">{t('先关联一条灵感，再来引用')}</p>}
                  </div>
                )}
                <div className="md-sel-menu-quote">“{sel.text.slice(0, 60)}{sel.text.length > 60 ? '…' : ''}”</div>
              </div>
            ) : null}

            <aside className={`md-post-side ${voiceOpen ? 'is-voice' : ''} ${videoOpen ? 'is-video' : ''} ${polishOpen ? 'is-polish' : ''}`}>
              {polishOpen ? (
                <PolishPanel
                  key={post.id}
                  post={post}
                  project={project}
                  hasDraft={Boolean(draft.trim())}
                  onBeforeRun={async () => {
                    clearTimeout(timer.current)
                    await persist({ ...latest.current }).catch(() => {})
                  }}
                  onApply={async ({ title: nextTitle, draft: nextDraft }) => {
                    clearTimeout(timer.current)
                    const resolvedTitle = nextTitle || title
                    setTitle(resolvedTitle)
                    setDraft(nextDraft)
                    setCites([])
                    setAiMarks([])
                    await persist({ title: resolvedTitle, draft: nextDraft, citations: [], aiMarks: [] })
                    await loadDesk()
                    toast(t('已采用润色稿！接下来可以点「视频稿 → 一键配片并索引」'))
                  }}
                  onGoVideo={() => { setPolishOpen(false); setVideoOpen(true) }}
                />
              ) : null}
              {voiceOpen ? <VoicePanel key={post.id} post={post} /> : null}
              {videoOpen ? <VideoPanel key={post.id} post={post} /> : null}
              <div className="md-post-tabs" style={voiceOpen || videoOpen || polishOpen ? { display: 'none' } : undefined}>
                <button type="button" className={tab === 'refs' ? 'is-on' : ''} onClick={() => setTab('refs')}>{t('参考')} <b>{ideaRefs.length}</b></button>
                <button type="button" className={tab === 'footage' ? 'is-on' : ''} onClick={() => setTab('footage')}>{t('片源')} <b>{footageRefs.length}</b></button>
                <button type="button" className={tab === 'marks' ? 'is-on' : ''} onClick={() => setTab('marks')}>{t('标注')} <b>{annotations.length + aiMarks.length}</b></button>
              </div>

              {tab === 'refs' ? (
                <div className="md-post-refs">
                  <div className="md-post-suggest">
                    <b>{t('梳理并生成初稿')}</b>
                    <p>{t('读这 {n} 条参考，提炼线索，生成一篇可编辑的初稿。', { n: ideaRefs.length })}</p>
                    {post.draftStats ? <small className="md-post-suggest-stat">{t('上次：{used} 处引用（模型标了 {seen} 处）', { used: post.draftStats.quotesUsed ?? 0, seen: post.draftStats.quotesSeen ?? 0 })}</small> : null}
                    {draftSources ? (
                      <small className="md-post-suggest-stat" title={sourcesTip}>
                        {t('本次依据：{n} 条灵感 · 逐字稿 {seg} 段 · 图片文字 {ocr} 字 · 拆解 {vp} 条观点{model}', {
                          n: draftSources.refs.length,
                          seg: draftSources.refs.reduce((sum, row) => sum + row.transcript, 0),
                          ocr: draftSources.refs.reduce((sum, row) => sum + row.ocr, 0),
                          vp: draftSources.refs.reduce((sum, row) => sum + (row.insight?.viewpoints ?? 0), 0),
                          model: draftSources.model
                            ? t(' · {model}{effort}', { model: draftSources.model, effort: draftSources.effort ? `（${t('思考 {level}', { level: draftSources.effort })}）` : '' })
                            : '',
                        })}
                      </small>
                    ) : null}
                    <button type="button" className="md-btn is-primary is-small" disabled={!ideaRefs.length || genBusy} title={t('交给已接入的 Gemini 里最强的一档，思考开到最大；没接 Gemini 时用默认模型。')} onClick={() => {
                      // 已经有草稿时，先确认再覆盖
                      if (draft.trim() && !confirmGen) {
                        setConfirmGen(true)
                        setTimeout(() => setConfirmGen(false), 4000)
                        return
                      }
                      setConfirmGen(false)
                      runGenerate()
                    }}>
                      {genBusy ? t('正在梳理…') : confirmGen ? t('确认覆盖当前草稿') : draft.trim() ? t('重新生成初稿') : t('生成初稿')}
                    </button>
                    {confirmGen ? <small className="md-post-suggest-stat">{t('覆盖会清空这篇稿子的 AI 标记、标注和讨论记录。')}</small> : null}
                    <button type="button" className="md-btn is-small" disabled={!ideaRefs.length || handoffBusy} title={t('把材料背景和写稿要求写进这篇的文件夹，并复制 Prompt；到本机 Antigravity 粘贴即可。')} onClick={runHandoff}>
                      {handoffBusy ? t('打包中…') : t('导出给 Antigravity')}
                    </button>
                    <button type="button" className="md-btn is-small" disabled={Boolean(importBusy)} title={t('按导出目录里的指引文件自动识别：视频稿进正文，口播稿（分镜稿）进「视频稿」面板，无需选择文件。')} onClick={runAutoImport}>
                      {importBusy === 'auto' ? t('自动导入中…') : t('导入 AntiGravity 成果')}
                    </button>
                    {importOpen ? (
                      <div className="md-ag-import">
                        <div className="md-ag-import-head">
                          <b>{t('手动选择 Markdown（备用）')}</b>
                          <button type="button" className="md-ag-import-close" aria-label={t('关闭')} onClick={() => setImportOpen(false)}>
                            <Icon name="close" size={12} />
                          </button>
                        </div>
                        <p className="md-ag-import-hint">{t('正常只需点「导入 AntiGravity 成果」自动导入。这里用于自动找不到时手动选择：视频稿进正文，分镜稿进「视频稿」面板。')}</p>
                        {importLoading ? <small className="md-ag-import-note">{t('正在查找导出目录里的 Markdown…')}</small> : null}
                        {!importLoading && importError ? <small className="md-ag-import-error">{importError}</small> : null}
                        {!importLoading && importFiles.length ? (
                          <div className="md-ag-import-files">
                            {importFiles.map(file => {
                              const badge = file.kind === 'both'
                                ? t('视频稿 + 分镜稿')
                                : file.kind === 'storyboard'
                                  ? t('分镜稿')
                                  : file.kind === 'script'
                                    ? t('视频稿')
                                    : t('未识别')
                              return (
                                <div className="md-ag-import-file" key={file.path}>
                                  <div className="md-ag-import-name">
                                    <b title={file.rel || file.name}>{file.name}</b>
                                    <span className={`md-ag-import-badge is-${file.kind}`}>{badge}</span>
                                  </div>
                                  <small className="md-ag-import-meta">
                                    {file.rel && file.rel !== file.name ? `${file.rel} · ` : ''}
                                    {new Date(file.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                    {' · '}{Math.max(1, Math.round((file.size ?? 0) / 1024))} KB
                                  </small>
                                  <div className="md-ag-import-actions">
                                    {file.kind === 'both' ? (
                                      <>
                                        <button type="button" className="md-btn is-primary is-small" disabled={Boolean(importBusy)} onClick={() => runImport('both', { path: file.path, name: file.name })}>
                                          {importBusy === `both:${file.path}` ? t('导入中…') : t('全部导入')}
                                        </button>
                                        <button type="button" className="md-btn is-small" disabled={Boolean(importBusy)} onClick={() => runImport('draft', { path: file.path, name: file.name })}>
                                          {importBusy === `draft:${file.path}` ? t('导入中…') : t('仅视频稿')}
                                        </button>
                                        <button type="button" className="md-btn is-small" disabled={Boolean(importBusy)} onClick={() => runImport('storyboard', { path: file.path, name: file.name })}>
                                          {importBusy === `storyboard:${file.path}` ? t('导入中…') : t('仅分镜稿')}
                                        </button>
                                      </>
                                    ) : file.kind === 'script' ? (
                                      <button type="button" className="md-btn is-primary is-small" disabled={Boolean(importBusy)} onClick={() => runImport('draft', { path: file.path, name: file.name })}>
                                        {importBusy === `draft:${file.path}` ? t('导入中…') : t('导入视频稿')}
                                      </button>
                                    ) : file.kind === 'storyboard' ? (
                                      <button type="button" className="md-btn is-primary is-small" disabled={Boolean(importBusy)} onClick={() => runImport('storyboard', { path: file.path, name: file.name })}>
                                        {importBusy === `storyboard:${file.path}` ? t('导入中…') : t('导入分镜稿')}
                                      </button>
                                    ) : (
                                      <small className="md-ag-import-note">{t('这个文件里没有识别到视频稿或分镜稿')}</small>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        ) : null}
                        {!importLoading && !importFiles.length && !importError ? (
                          <small className="md-ag-import-note">{t('导出目录里还没有 Markdown 成果。先点「导出给 Antigravity」，或从本机选择文件。')}</small>
                        ) : null}
                        {importDir ? <code className="md-ag-import-dir" title={importDir}>{importDir}</code> : null}
                        <input
                          ref={importInputRef}
                          className="md-ag-import-input"
                          type="file"
                          accept=".md,.markdown,text/markdown,text/plain"
                          onChange={pickImportFile}
                        />
                        <button type="button" className="md-btn is-small" onClick={() => importInputRef.current?.click()}>
                          {t('选择本机 Markdown 文件…')}
                        </button>
                        {importPicked ? (
                          <div className="md-ag-import-file is-picked">
                            <div className="md-ag-import-name">
                              <b title={importPicked.name}>{importPicked.name}</b>
                            </div>
                            <small className="md-ag-import-meta">{Math.max(1, Math.round((importPicked.size ?? 0) / 1024))} KB</small>
                            <div className="md-ag-import-actions">
                              <button type="button" className="md-btn is-primary is-small" disabled={Boolean(importBusy)} onClick={() => runImport('both', importPicked)}>
                                {importBusy === `both:${importPicked.name}` ? t('导入中…') : t('全部导入')}
                              </button>
                              <button type="button" className="md-btn is-small" disabled={Boolean(importBusy)} onClick={() => runImport('draft', importPicked)}>
                                {importBusy === `draft:${importPicked.name}` ? t('导入中…') : t('仅视频稿')}
                              </button>
                              <button type="button" className="md-btn is-small" disabled={Boolean(importBusy)} onClick={() => runImport('storyboard', importPicked)}>
                                {importBusy === `storyboard:${importPicked.name}` ? t('导入中…') : t('仅分镜稿')}
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {ideaRefs.map(item => {
                    const segments = segmentList(item)
                    const expanded = openRef === item.id
                    return (
                      <section key={item.id} className="md-post-ref">
                        <div className="md-post-ref-row">
                          <button type="button" className="md-post-ref-head" onClick={() => setOpenRef(expanded ? null : item.id)}>
                            <Icon name={expanded ? 'chevD' : 'chevR'} size={11} />
                            <span>{item.title}</span>
                            <small>{segments.length ? t('{n} 段', { n: segments.length }) : item.kind}</small>
                          </button>
                          <button type="button" className="md-post-ref-del" aria-label={t('移出「{title}」', { title: item.title })} title={t('移出「{title}」', { title: item.title })} disabled={busy} onClick={() => removeRef(item)}>
                            <Icon name="close" size={11} />
                          </button>
                        </div>
                        {expanded ? (
                          <div className="md-post-ref-body">
                            <button type="button" className="md-post-ref-open" onClick={() => openItem(item.id)}>{t('打开素材')}</button>
                            {segments.length ? segments.map((segment, index) => (
                              <div key={index} className="md-post-seg">
                                <button type="button" className="md-post-seg-time" onClick={() => annotate(item, segment)} disabled={busy}>{segment.start !== null ? mmss(segment.start) : t('引用')}</button>
                                <span>{segment.text}</span>
                              </div>
                            )) : <p className="md-post-ref-empty">{t('这条素材没有逐字稿，补一份才能按段落引用。')}</p>}
                          </div>
                        ) : null}
                      </section>
                    )
                  })}

                  <div className="md-post-add">
                    <input value={picker} onChange={event => setPicker(event.target.value)} placeholder={t('搜索要关联的灵感')} />
                    <div className="md-post-add-list">
                      {ideaCandidates
                        .filter(row => !picker.trim() || `${row.title} ${row.clip?.text ?? ''} ${row.body ?? ''}`.toLowerCase().includes(picker.trim().toLowerCase()))
                        .slice(0, 20)
                        .map((row, index, list) => {
                          const own = (row.projectIds ?? []).includes(post.projectId)
                          const prev = list[index - 1]
                          // 本项目的排前面，后面的统一归到「其他灵感」
                          const firstOther = !own && (!prev || (prev.projectIds ?? []).includes(post.projectId))
                          const segs = row.clip?.transcript?.segments?.length ?? 0
                          return (
                            <React.Fragment key={row.id}>
                              {firstOther ? <p className="md-post-add-head">{t('其他灵感')}</p> : null}
                              <button type="button" onClick={() => toggleRef(row.id)}>
                                <Icon name="plus" size={11} />
                                <span>{row.title}</span>
                                <small>{segs ? t('{n} 段', { n: segs }) : row.kind}</small>
                              </button>
                            </React.Fragment>
                          )
                        })}
                    </div>
                  </div>
                </div>
              ) : tab === 'footage' ? (
                <div className="md-post-refs">
                  <div className="md-post-suggest">
                    <b>{t('片源只给剪辑用')}</b>
                    <p>{t('这里的素材不进初稿、不进口播、不进帖子讨论，只在剪视频时用。')}</p>
                  </div>
                  {footageRefs.length ? footageRefs.map(item => (
                    <section key={item.id} className="md-post-ref">
                      <div className="md-post-ref-row">
                        <button type="button" className="md-post-ref-head" onClick={() => openItem(item.id)}>
                          <Icon name="film" size={11} />
                          <span>{item.title}</span>
                          <small>{item.clip?.video?.w && item.clip?.video?.h ? `${item.clip.video.w}×${item.clip.video.h}` : t('片源')}</small>
                        </button>
                        <button type="button" className="md-post-ref-del" aria-label={t('移出片源「{title}」', { title: item.title })} title={t('移出片源「{title}」', { title: item.title })} disabled={busy} onClick={() => removeFootage(item)}>
                          <Icon name="close" size={11} />
                        </button>
                      </div>
                    </section>
                  )) : <p className="md-post-ref-empty">{t('还没有片源。到「素材」里加视频，再关联到这篇稿子。')}</p>}

                  <div className="md-post-add">
                    <input value={picker} onChange={event => setPicker(event.target.value)} placeholder={t('搜索要关联的片源')} />
                    <div className="md-post-add-list">
                      {footageCandidates
                        .filter(row => !picker.trim() || `${row.title} ${row.clip?.text ?? ''} ${row.body ?? ''}`.toLowerCase().includes(picker.trim().toLowerCase()))
                        .slice(0, 20)
                        .map(row => (
                          <button type="button" key={row.id} onClick={() => toggleFootage(row.id)}>
                            <Icon name="plus" size={11} />
                            <span>{row.title}</span>
                            <small>{row.clip?.platform ?? row.kind}</small>
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="md-post-marks">
                  {annotations.length === 0 ? <p className="md-post-ref-empty">{t('还没有标注。选中草稿里的文字，再去「关联的灵感」里点一个时间戳。')}</p> : null}
                  {aiMarks.map((mark, index) => (
                    <div key={`ai-${index}`} className="md-post-mark is-ai">
                      <button type="button" className="md-post-mark-main" onClick={() => openMarkThread(mark)}>
                        <b>{t('AI 讨论过的段落')}</b>
                        <small>{new Date(mark.at).toLocaleString('zh-CN')}{mark.question ? ` · ${mark.question.slice(0, 40)}` : ''}</small>
                        {mark.answer ? <em className="md-post-mark-why">{mark.answer.slice(0, 90)}</em> : null}
                      </button>
                      <button type="button" className="md-post-mark-del" aria-label={t('删除标记')} onClick={async () => {
                        try {
                          const next = aiMarks.filter((_, i) => i !== index)
                          setAiMarks(next)
                          await postUpdate(post.id, { aiMarks: next })
                          await loadDesk()
                        } catch (err) {
                          toast(err.message, { error: true })
                        }
                      }}><Icon name="close" size={11} /></button>
                    </div>
                  ))}
                  {annotations.map(annotation => {
                    const source = items.find(row => row.id === annotation.inspirationId)
                    const segmentTime = annotation.segmentStart !== null && annotation.segmentStart !== undefined ? mmss(annotation.segmentStart) : null
                    return (
                      <div key={annotation.id} className="md-post-mark">
                        <button type="button" className="md-post-mark-main" onClick={() => jump(annotation)}>
                          <b>{annotation.quote || annotation.segmentText || t('光标处')}</b>
                          <small>{source?.title || t('已移出的素材')}{segmentTime ? ` · ${segmentTime}` : ''}</small>
                          {annotation.note ? <em className="md-post-mark-why">{annotation.note}</em> : null}
                        </button>
                        <button type="button" className="md-post-mark-del" aria-label={t('删除标注')} onClick={async () => {
                          try {
                            await postUnannotate(post.id, annotation.id)
                            await loadDesk()
                          } catch (err) {
                            toast(err.message, { error: true })
                          }
                        }}><Icon name="close" size={11} /></button>
                      </div>
                    )
                  })}
                </div>
              )}
            </aside>
          </div>
        </div>
      </div>
    </div>
  )
}
