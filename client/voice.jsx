// 口播稿侧栏：分段试听、改字重生成、换一版、顺序播放、一键导出。
//
// 这里的「段」是工作台口径：口播稿里的一个非空行。每段一条独立音频，
// 段尾停顿只是数字（pause），改它不用重新推理。
import React from 'react'
import { loadDesk, mediaSrc, saveSettings, setDesk, toast, useDesk, voiceAll, voiceCancel, voiceExportFile, voiceJob, voiceReroll, voiceRevealFile, voiceSave, voiceSay, voiceScript, voiceScriptState, voiceStatusInfo, voiceWhole, voiceWholeExport } from './desk.js'
import { t } from './i18n.js'
import { Dialog, Icon, Segmented } from './ui.jsx'
import { QWEN_VOICES, QWEN_VOICE_GROUPS } from './qwen-voices.js'

const FILE_BASE = 'media-desk/files/'

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 能插的标签只有这几种——ChatTTS 认 pause / uv_break / lbreak / laugh，
 * 其余（ElevenLabs 的 [excited] [emphasis] 之类）会被静默丢掉，放进来点完没反应更糟。
 * 「强调」在 ChatTTS 里没有对应标签，实际做法是前面垫一个极短的停顿再断句。
 */
const VOICE_TAGS = [
  {
    group: '停顿',
    items: [
      { label: '微停 0.3s', tag: '[pause: 0.3s]' },
      { label: '句间 0.7s', tag: '[pause: 0.7s]' },
      { label: '段落 1.2s', tag: '[pause: 1.2s]' },
      { label: '换气', tag: '[uv_break]' },
      { label: '大停顿', tag: '[lbreak]' },
    ],
  },
  {
    group: '语气',
    items: [
      { label: '轻笑', tag: '[laugh]' },
      { label: '强调前小停', tag: '[pause: 0.2s]' },
    ],
  },
]

function codeOf(line) {
  return line.split(/(\[[^\]]+\])/g).map((part, index) => (/^\[/.test(part) ? <em key={index} className="md-voice-tag">{part}</em> : part))
}

/**
 * 段尾的 [pause: X.Xs] 在服务端会被忽略（段尾停顿由 pause 字段管），
 * 所以保存时把它摘出来落到字段上，用户写在末尾也照样生效。
 */
function liftTrailingPause(text) {
  let rest = String(text ?? '')
  let total = 0
  let found = false
  for (;;) {
    const match = /\s*\[\s*pause\s*:\s*([\d.]+)\s*s?\s*\]\s*$/i.exec(rest)
    if (!match) break
    total += Number(match[1]) || 0
    rest = rest.slice(0, match.index)
    found = true
  }
  return { text: rest, pause: found ? total : null }
}

function clock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** 这一段之后该留多久：小节最后一段多喘半口气。 */
function gapAfter(script, si, pi) {
  const section = script?.sections?.[si]
  if (!section) return 0
  const paragraph = section.paragraphs?.[pi]
  const pause = Number(paragraph?.pause) || 0
  const lastInSection = pi === section.paragraphs.length - 1
  const isLast = si === script.sections.length - 1
  if (!lastInSection) return pause
  return isLast ? 0 : pause + 0.35
}

function totalSeconds(script) {
  let total = 0
  for (const [si, section] of (script?.sections ?? []).entries()) {
    section.paragraphs.forEach((paragraph, pi) => {
      total += Number(paragraph?.audio?.dur) || 0
      total += gapAfter(script, si, pi)
    })
  }
  return total
}

function audioProgress(script) {
  const rows = (script?.sections ?? []).flatMap(section => section.paragraphs).filter(row => row.text?.trim())
  const done = rows.filter(row => row.audio && !row.stale && !row.swapped).length
  return { done, total: rows.length }
}

export function VoicePanel({ post }) {
  const [script, setScript] = React.useState(post?.voiceScript ?? null)
  const [status, setStatus] = React.useState(null)
  // 哪几段正在生成（可以同时有几段排队，worker 自己串行）
  const [busy, setBusy] = React.useState({})
  const [playingId, setPlayingId] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  // 当前展开标签菜单的那一段（同一时间只有一个编辑器，所以只存一个 id）
  const [tagFor, setTagFor] = React.useState('')
  const [draftText, setDraftText] = React.useState('')
  const [job, setJob] = React.useState(null)
  const [sequence, setSequence] = React.useState('idle')
  const [error, setError] = React.useState('')
  const [exporting, setExporting] = React.useState(false)
  const [switching, setSwitching] = React.useState(false)
  // 音色选择器（整篇维度）：打开状态、搜索词、性别筛选、正在试听的音色
  const [voicePicker, setVoicePicker] = React.useState(false)
  const [voiceQuery, setVoiceQuery] = React.useState('')
  const [voiceGender, setVoiceGender] = React.useState('')
  const [previewId, setPreviewId] = React.useState('')
  const [voicing, setVoicing] = React.useState(false)
  const [voiceTab, setVoiceTab] = React.useState('all')
  // 整篇一次生成（对照组：不分段，模型一口气读完）
  const [wholeBusy, setWholeBusy] = React.useState(false)
  const [wholeExporting, setWholeExporting] = React.useState(false)
  const [scriptBusy, setScriptBusy] = React.useState(false)

  // 服务端每次都会回一份最新脚本：本地状态和工作台快照一起更新，
  // 这样关掉再打开侧栏不会退回旧数据（快照只在 loadDesk 时重取）。
  const applyScript = React.useCallback((next) => {
    if (!next) return
    setScript(next)
    setDesk((snapshot) => {
      const posts = snapshot.state?.posts
      if (!posts) return snapshot
      let hit = false
      const rows = posts.map((row) => {
        if (row.id !== post.id) return row
        hit = true
        return { ...row, voiceScript: next }
      })
      return hit ? { ...snapshot, state: { ...snapshot.state, posts: rows } } : snapshot
    })
  }, [post.id])

  const pendingRef = React.useRef({})
  const editRef = React.useRef(null)
  const previewAudioRef = React.useRef(null)
  const audioRef = React.useRef(null)
  const scriptRef = React.useRef(script)
  const stopRef = React.useRef(null)
  const voiceSize = useDesk(s => s.settings?.layout?.voiceSize) ?? 15
  const favorites = useDesk(s => s.settings?.voiceAudio?.favorites) ?? []

  scriptRef.current = script

  React.useEffect(() => {
    let alive = true
    voiceStatusInfo()
      .then((info) => { if (alive) setStatus(info) })
      .catch(() => { if (alive) setStatus({ ok: false, reason: '' }) })
    return () => { alive = false }
  }, [])

  // 卸载时把音频和顺序播放停掉，别在切页面后继续响
  React.useEffect(() => () => {
    if (stopRef.current) stopRef.current.current = true
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.src = ''
    }
    if (previewAudioRef.current) previewAudioRef.current.pause()
  }, [])

  // 后台补齐任务：跑着就轮询进度
  React.useEffect(() => {
    if (!job || job.status !== 'running') return undefined
    const timer = setInterval(async () => {
      try {
        const result = await voiceJob(post.id)
        setJob(result.job)
        if (result.script) applyScript(result.script)
        if (result.job && result.job.status !== 'running') {
          if (result.job.status === 'done') toast(t('全部生成完了'))
          else if (result.job.status === 'partial') toast(t('有几段没生成成功，可以单独重试'), { error: true })
          else if (result.job.status === 'error') toast(result.job.error || t('生成中断了'), { error: true })
        }
      } catch {
        /* 轮询失败就等下一轮 */
      }
    }, 1400)
    return () => clearInterval(timer)
  }, [job?.status, post.id])

  const ensureAudio = () => {
    if (!audioRef.current) {
      const audio = new Audio()
      audio.preload = 'auto'
      audio.addEventListener('play', () => setPlayingId(audio.dataset.para || ''))
      audio.addEventListener('ended', () => setPlayingId(''))
      audioRef.current = audio
    }
    return audioRef.current
  }

  // 播不出来时再看一眼文件本身：401/403 是令牌过期（插件重载过），404 是地址问题，200 还报错才是解码问题
  const diagnoseAudio = async (src) => {
    try {
      const res = await fetch(src, { cache: 'no-store' })
      if (res.status === 401 || res.status === 403) return Object.assign(new Error(t('音频地址过期了')), { staleToken: true })
      if (!res.ok) return new Error(t('这段播不出来（HTTP {status}），试着重生成一次', { status: res.status }))
      return new Error(t('这段播不出来（文件能取到但浏览器解不了码），试着重生成一次'))
    } catch {
      return new Error(t('这段播不出来（取不到本地音频），刷新页面后再试'))
    }
  }

  const playFile = (file, paraId, retried = false) => new Promise((resolve, reject) => {
    const audio = ensureAudio()
    audio.dataset.para = paraId || ''
    // 音频文件被就地修过（比如 wav 头长度），URL 不变会被浏览器缓存一小时，这里每次播放带一个版本参数
    const src = mediaSrc(`${FILE_BASE}${file}`, `p${Date.now()}`)
    audio.src = src
    const cleanup = () => {
      audio.removeEventListener('ended', onEnd)
      audio.removeEventListener('pause', onEnd)
      audio.removeEventListener('error', onError)
    }
    const onEnd = () => { cleanup(); resolve() }
    const fail = async () => {
      cleanup()
      const err = await diagnoseAudio(src)
      // 令牌过期（插件重载过）：重新取一次工作台快照拿新令牌，再试一次
      if (err.staleToken && !retried) {
        await loadDesk().catch(() => {})
        try { return resolve(await playFile(file, paraId, true)) } catch (next) { return reject(next) }
      }
      reject(err)
    }
    const onError = () => { fail() }
    audio.addEventListener('ended', onEnd)
    audio.addEventListener('pause', onEnd)
    audio.addEventListener('error', onError)
    audio.play().catch(() => { fail() })
  })

  const generateOne = async (para, options = {}) => {
    if (!para?.id) return null
    // 同一段已经在生成：复用那一次，别让本地模型白跑第二遍
    const running = pendingRef.current[para.id]
    if (running) return running
    setBusy(prev => ({ ...prev, [para.id]: true }))
    setError('')
    const task = (async () => {
      try {
        const result = options.reroll ? await voiceReroll(post.id, para.id) : await voiceSay(post.id, para.id)
        if (result.script) applyScript(result.script)
        return result.script ?? scriptRef.current
      } catch (err) {
        setError(err.message || String(err))
        throw err
      } finally {
        setBusy((prev) => {
          if (!prev[para.id]) return prev
          const next = { ...prev }
          delete next[para.id]
          return next
        })
      }
    })()
    pendingRef.current[para.id] = task
    // 清理用 then 而不是 finally：别再造一个没人接的 rejected promise
    task.then(() => {}, () => {}).then(() => {
      if (pendingRef.current[para.id] === task) delete pendingRef.current[para.id]
    })
    return task
  }

  const playParagraph = async (para) => {
    // 播放和生成是两件事：本地模型在跑的时候，已经有的音频照样能放
    try {
      if (!para.audio || para.stale) {
        const next = await generateOne(para)
        const fresh = next?.sections?.flatMap(section => section.paragraphs).find(row => row.id === para.id)
        if (fresh?.audio) await playFile(fresh.audio.file, fresh.id)
        return
      }
      const audio = ensureAudio()
      if (audio.dataset.para === para.id && !audio.paused) {
        audio.pause()
        setPlayingId('')
        return
      }
      await playFile(para.audio.file, para.id)
    } catch (err) {
      if (err?.name !== 'AbortError') toast(err.message || String(err), { error: true })
    }
  }

  // 生成完要不要自动试听：用户正在听别的段时不要抢，问都不问就切走很烦
  const idleToPlay = () => {
    const audio = audioRef.current
    return !audio || audio.paused
  }

  const regenerate = async (para) => {
    if (pendingRef.current[para.id]) return
    const free = idleToPlay()
    try {
      const next = await generateOne(para)
      if (!free) return
      const fresh = next?.sections?.flatMap(section => section.paragraphs).find(row => row.id === para.id)
      if (fresh?.audio) await playFile(fresh.audio.file, fresh.id)
    } catch {
      /* 错误已经显示在面板里 */
    }
  }

  const reroll = async (para) => {
    if (pendingRef.current[para.id]) return
    const free = idleToPlay()
    try {
      const next = await generateOne(para, { reroll: true })
      if (!free) return
      const fresh = next?.sections?.flatMap(section => section.paragraphs).find(row => row.id === para.id)
      if (fresh?.audio) await playFile(fresh.audio.file, fresh.id)
    } catch {
      /* 同上 */
    }
  }

  const stopSequence = () => {
    if (stopRef.current) stopRef.current.current = true
    const audio = audioRef.current
    if (audio) audio.pause()
    setSequence('idle')
    setPlayingId('')
  }

  /**
   * 顺序播放时往后预生成：本地推理是实时的 2.9 倍，播完一段的时间里大概只能生成三分之一段，
   * 所以只补下一段根本不够，一次排 3 段。已经在下游排队的段不会重复排队（generateOne 里查在途）。
   */
  const prefetchAhead = (from, si, pi, depth = 3) => {
    let found = 0
    let s = si
    let p = pi + 1
    while (found < depth && s < from.sections.length) {
      const section = from.sections[s]
      if (p >= section.paragraphs.length) {
        s += 1
        p = 0
        continue
      }
      const row = section.paragraphs[p]
      p += 1
      if (!String(row.text ?? '').trim()) continue
      if (row.audio && !row.stale) continue
      if (pendingRef.current[row.id]) continue
      found += 1
      generateOne(row).catch(() => {})
    }
  }

  const playAll = async () => {
    if (sequence === 'running') {
      stopSequence()
      return
    }
    const stop = { current: false }
    stopRef.current = stop
    setSequence('running')
    setError('')
    try {
      let current = scriptRef.current
      for (const [si, section] of current.sections.entries()) {
        for (const [pi, paragraph] of section.paragraphs.entries()) {
          if (stop.current) return
          // 预生成可能已经把这段的音频补上了，每轮都读最新的一份，别拿旧快照判断
          const snapshot = scriptRef.current ?? current
          current = snapshot
          const live = snapshot.sections[si]?.paragraphs?.[pi] ?? paragraph
          if (!String(live.text ?? '').trim()) continue
          let row = live
          if (!row.audio || row.stale) {
            setPlayingId(row.id)
            const next = await generateOne(row)
            if (stop.current) return
            current = next ?? current
            applyScript(next)
            row = next?.sections?.[si]?.paragraphs?.[pi] ?? row
          }
          if (!row?.audio) continue
          // 一边播一边把后面几段排上，少卡几次
          prefetchAhead(current, si, pi)
          await playFile(row.audio.file, row.id)
          if (stop.current) return
          const gap = gapAfter(current, si, pi)
          if (gap > 0) await sleep(gap * 1000)
        }
      }
    } catch (err) {
      if (!stop.current) toast(err.message || String(err), { error: true })
    } finally {
      if (stopRef.current === stop) stopRef.current = null
      setSequence('idle')
      setPlayingId('')
    }
  }

  const runGenerateAll = async () => {
    setError('')
    try {
      const result = await voiceAll(post.id)
      setJob(result.job)
    } catch (err) {
      setError(err.message || String(err))
    }
  }

  const runExport = async () => {
    setExporting(true)
    setError('')
    try {
      const result = await voiceExportFile(post.id)
      const stamped = scriptRef.current ? { ...scriptRef.current, lastExport: { path: result.path, duration: result.duration, at: new Date().toISOString() } } : null
      if (stamped) applyScript(stamped)
      toast(t('已导出：{path}', { path: result.path }))
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setExporting(false)
    }
  }

  const persist = async (sections) => {
    const next = { ...scriptRef.current, sections }
    applyScript(next)
    try {
      const result = await voiceSave(post.id, sections)
      if (result.script) applyScript(result.script)
    } catch (err) {
      toast(err.message || String(err), { error: true })
    }
  }

  /** 在光标处插入标签；插完把光标放到标签后面，方便接着写。 */
  const insertTag = (tag) => {
    const area = editRef.current
    const value = String(draftText ?? '')
    const start = typeof area?.selectionStart === 'number' ? area.selectionStart : value.length
    const end = typeof area?.selectionEnd === 'number' ? area.selectionEnd : value.length
    setDraftText(`${value.slice(0, start)}${tag}${value.slice(end)}`)
    setTagFor('')
    requestAnimationFrame(() => {
      const node = editRef.current
      if (!node) return
      node.focus()
      const pos = start + tag.length
      try { node.setSelectionRange(pos, pos) } catch { /* 已经不在文档里 */ }
    })
  }

  const commitText = async (si, pi) => {
    const paragraph = script?.sections?.[si]?.paragraphs?.[pi]
    if (!paragraph) return
    const value = String(draftText ?? '').trim()
    setEditing(null)
    setTagFor('')
    if (!value) return
    const lifted = liftTrailingPause(value)
    const nextText = lifted.text.trim() || value
    const nextPause = lifted.pause === null
      ? paragraph.pause
      : Math.min(3, Math.max(0.05, Math.round(lifted.pause * 100) / 100))
    if (nextText === paragraph.text && nextPause === paragraph.pause) return
    const sections = script.sections.map((section, sIdx) => ({
      ...section,
      paragraphs: section.paragraphs.map((row, pIdx) => (sIdx === si && pIdx === pi ? { ...row, text: nextText, pause: nextPause } : row)),
    }))
    await persist(sections)
  }

  const commitPause = async (si, pi, raw) => {
    const paragraph = script?.sections?.[si]?.paragraphs?.[pi]
    if (!paragraph) return
    const value = Math.min(3, Math.max(0.05, Math.round((Number(raw) || 0.45) * 100) / 100))
    if (Math.abs(value - Number(paragraph.pause || 0)) < 0.001) return
    const sections = script.sections.map((section, sIdx) => ({
      ...section,
      paragraphs: section.paragraphs.map((row, pIdx) => (sIdx === si && pIdx === pi ? { ...row, pause: value } : row)),
    }))
    await persist(sections)
  }

  // 切引擎：本地 ChatTTS ↔ 阿里云。切完重新取一次脚本，界面上「换过引擎」的段会显出来。
  const switchEngine = async (next) => {
    if (!next || next === (status?.backend ?? 'local')) return
    setSwitching(true)
    setError('')
    try {
      await saveSettings({ voiceAudio: { backend: next } }, { silent: true })
      const [info, fresh] = await Promise.all([voiceStatusInfo(), voiceScriptState(post.id).catch(() => null)])
      setStatus(info)
      if (fresh?.script) applyScript(fresh.script)
      toast(next === 'qwen' ? t('已切到云端引擎') : t('已切回本地引擎'))
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setSwitching(false)
    }
  }

  const currentVoice = React.useMemo(
    () => QWEN_VOICES.find(row => row.id === (status?.voice ?? '')) ?? null,
    [status?.voice],
  )

  const favoriteSet = React.useMemo(() => new Set(favorites), [favorites])

  const voiceOptions = React.useMemo(() => {
    const q = voiceQuery.trim().toLowerCase()
    return QWEN_VOICES.filter((row) => {
      if (voiceTab === 'fav' && !favoriteSet.has(row.id)) return false
      if (voiceGender && row.gender !== voiceGender) return false
      if (!q) return true
      return `${row.name}${row.traits}${row.id}`.toLowerCase().includes(q)
    })
  }, [voiceQuery, voiceGender, voiceTab, favoriteSet])

  // 收藏：只传一个 id 给服务端切换，别把整份列表送上去覆盖
  const toggleFavorite = async (row) => {
    if (!row?.id) return
    await saveSettings({ voiceAudio: { toggleFavorite: row.id } }, { silent: true })
  }

  // 试听用官方 demo，直接播远端音频：不花额度、不用起 worker
  const playPreview = (row) => {
    if (!row?.preview) {
      toast(t('这个音色还没有试听音频'), { error: true })
      return
    }
    if (!previewAudioRef.current) {
      const audio = new Audio()
      audio.addEventListener('ended', () => setPreviewId(''))
      audio.addEventListener('error', () => setPreviewId(''))
      previewAudioRef.current = audio
    }
    const audio = previewAudioRef.current
    if (previewId === row.id && !audio.paused) {
      audio.pause()
      setPreviewId('')
      return
    }
    audio.src = row.preview
    audio.play().then(() => setPreviewId(row.id)).catch(() => {
      setPreviewId('')
      toast(t('这个音色的试听暂时放不出来'), { error: true })
    })
  }

  // 选定音色：整篇生效（写进设置），并顺手切到云端
  const pickVoice = async (row) => {
    if (!row || voicing) return
    setVoicing(true)
    setError('')
    try {
      await saveSettings({ voiceAudio: { backend: 'qwen', qwen: { voice: row.id, model: row.model } } }, { silent: true })
      const [info, fresh] = await Promise.all([voiceStatusInfo(), voiceScriptState(post.id).catch(() => null)])
      setStatus(info)
      if (fresh?.script) applyScript(fresh.script)
      if (previewAudioRef.current) previewAudioRef.current.pause()
      setPreviewId('')
      setVoicePicker(false)
      toast(t('音色已换成 {name}', { name: row.name }))
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setVoicing(false)
    }
  }

  const whole = script?.whole ?? null

  const runWhole = async (force = false) => {
    if (wholeBusy) return
    setWholeBusy(true)
    setError('')
    try {
      const result = await voiceWhole(post.id, force)
      if (result.whole) {
        applyScript({ ...scriptRef.current, whole: result.whole })
        toast(t('整篇生成好了，{time}', { time: clock(result.whole.dur) }))
        if (result.whole.file) await playFile(result.whole.file, 'whole')
      }
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setWholeBusy(false)
    }
  }

  const exportWhole = async () => {
    if (wholeExporting) return
    setWholeExporting(true)
    setError('')
    try {
      const result = await voiceWholeExport(post.id)
      toast(t('已导出：{path}', { path: result.path }))
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setWholeExporting(false)
    }
  }

  const runScript = async () => {
    setScriptBusy(true)
    setError('')
    try {
      const result = await voiceScript(post.id)
      applyScript(result.script)
      toast(t('口播稿已更新'))
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setScriptBusy(false)
    }
  }

  const changeVoiceSize = (delta) => {
    const next = Math.min(26, Math.max(12, Number(voiceSize) + delta))
    if (next !== voiceSize) saveSettings({ layout: { voiceSize: next } }, { silent: true })
  }

  const paragraphs = script?.sections?.flatMap(section => section.paragraphs) ?? []
  const progress = audioProgress(script)
  const total = totalSeconds(script)
  const missing = progress.total - progress.done
  const ready = status?.ok !== false
  const running = job?.status === 'running'

  return (
    <div className="md-voice">
      <header className="md-voice-head">
        <b>{t('口播稿')}</b>
        <span className="md-voice-size" role="group" aria-label={t('口播稿字号')}>
          <button type="button" onClick={() => changeVoiceSize(-1)} disabled={voiceSize <= 12} aria-label={t('减小字号')}>A−</button>
          <span>{voiceSize}</span>
          <button type="button" onClick={() => changeVoiceSize(1)} disabled={voiceSize >= 26} aria-label={t('增大字号')}>A＋</button>
        </span>
        <span style={{ flex: 1 }} />
        {script ? <span className="md-voice-count">{t('{done}/{n} 段', { done: progress.done, n: progress.total })}</span> : null}
        {script ? (
          <button
            type="button"
            className="md-btn is-small"
            onClick={() => {
              const text = script.sections.map(section => `## ${section.title}\n${section.paragraphs.map(row => `${row.text}${Number(row.pause) ? `[pause: ${Number(row.pause).toFixed(1)}s]` : ''}`).join('\n')}`).join('\n\n')
              navigator.clipboard?.writeText(text).then(() => toast(t('已复制')), () => {})
            }}
          >
            {t('复制')}
          </button>
        ) : null}
      </header>

      <div className="md-voice-body" style={{ '--voice-size': `${voiceSize}px` }}>
        {!ready ? (
          <p className="md-voice-empty md-voice-warn">{status?.reason || t('本机没有可用的 ChatTTS 环境，先按文档装好再回来。')}</p>
        ) : null}

        {!script ? (
          <p className="md-voice-empty">{t('还没有口播稿。点下面按钮，用当前这篇稿子生成一份带分段和停顿标记的口播稿。')}</p>
        ) : null}

        {script && !paragraphs.length ? (
          <p className="md-voice-empty">{t('口播稿是空的，先重新生成一份。')}</p>
        ) : null}

        {script?.sections?.map((section, si) => (
          <div className="md-voice-sec" key={`${si}-${section.title}`}>
            {section.title ? <h4>{section.title}</h4> : null}
            {section.paragraphs.map((paragraph, pi) => {
              const isEditing = editing === paragraph.id
              const isBusy = Boolean(busy[paragraph.id])
              const isPlaying = playingId === paragraph.id
              const stale = Boolean(paragraph.audio && paragraph.stale)
              const missingHere = !paragraph.audio
              // 文字改过（stale）的旧音频不给播放键：放出来跟文字对不上
              const playable = Boolean(paragraph.audio && !paragraph.stale)
              return (
                <div className={`md-voice-para${isPlaying ? ' is-playing' : ''}${isBusy ? ' is-busy' : ''}`} key={paragraph.id}>
                  <div className="md-voice-row">
                    {isBusy ? (
                      <span className="md-voice-slot" aria-hidden="true"><span className="md-voice-spin" /></span>
                    ) : playable ? (
                      <button
                        type="button"
                        className={`md-voice-play${isPlaying ? ' is-on' : ''}`}
                        onClick={() => playParagraph(paragraph)}
                        title={t('试听这一段')}
                        aria-label={t('试听这一段')}
                      >
                        <Icon name={isPlaying ? 'stop' : 'play'} size={11} fill={!isPlaying} />
                      </button>
                    ) : (
                      // 没有音频就不给播放键：空位留着，文字才不会跟上面错位
                      <span className="md-voice-slot" aria-hidden="true" />
                    )}
                    <div className="md-voice-text">
                      {isEditing ? (
                        <div className="md-voice-editor">
                          <textarea
                            ref={editRef}
                            className="md-voice-edit"
                            value={draftText}
                            autoFocus
                            rows={Math.max(2, Math.ceil((draftText.length || 10) / 18))}
                            onChange={event => setDraftText(event.target.value)}
                            onBlur={() => commitText(si, pi)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') { setEditing(null); setTagFor('') }
                              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commitText(si, pi) }
                            }}
                          />
                          <div className="md-voice-tagrow">
                            {/* onMouseDown 拦掉：点菜单别让 textarea 先 blur（一 blur 就提交并关掉编辑器） */}
                            <button
                              type="button"
                              className="md-voice-tagbtn"
                              onMouseDown={event => event.preventDefault()}
                              onClick={() => setTagFor(prev => (prev === paragraph.id ? '' : paragraph.id))}
                              title={t('插入停顿、笑声这类能控制朗读的标签')}
                            >
                              ＋ {t('标签')}
                            </button>
                            <small className="md-muted">{t('插在光标处')}</small>
                          </div>
                          {tagFor === paragraph.id ? (
                            <div className="md-voice-tagmenu" onMouseDown={event => event.preventDefault()}>
                              {VOICE_TAGS.map(group => (
                                <React.Fragment key={group.group}>
                                  <b>{t(group.group)}</b>
                                  {group.items.map(item => (
                                    <button
                                      key={item.tag}
                                      type="button"
                                      onClick={() => insertTag(item.tag)}
                                      title={item.tag}
                                    >
                                      {t(item.label)}
                                    </button>
                                  ))}
                                </React.Fragment>
                              ))}
                              <small className="md-muted md-voice-tagtip">
                                {t('ChatTTS 没有专门的「强调」标签，想让某句重一点：句子前垫一个 0.2s 小停再断句。')}
                              </small>
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <p
                          role="button"
                          tabIndex={0}
                          className="md-voice-line"
                          onClick={() => { setEditing(paragraph.id); setDraftText(paragraph.text) }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditing(paragraph.id); setDraftText(paragraph.text) }
                          }}
                          title={t('点一下改这一段')}
                        >
                          {codeOf(paragraph.text)}
                        </p>
                      )}
                    </div>
                    <span className={`md-voice-time${stale || missingHere ? ' is-stale' : ''}`}>
                      {paragraph.swapped ? (
                        <em className="md-voice-engine" title={t('这段是另一个引擎生成的，可以重做')}>
                          {paragraph.audio.backend === 'qwen' ? t('云端') : t('本地')}
                        </em>
                      ) : null}
                      {isBusy ? '…' : playable ? clock(paragraph.audio.dur) : stale ? t('已过时') : t('待生成')}
                    </span>
                  </div>
                  {!isEditing ? (
                    <div className="md-voice-acts">
                      <label className="md-voice-chip" title={t('这一段之后的停顿')}>
                        <span>{t('停顿')}</span>
                        <input
                          key={`${paragraph.id}-${paragraph.pause}`}
                          type="number"
                          min="0.05"
                          max="3"
                          step="0.1"
                          defaultValue={Number(paragraph.pause || 0).toFixed(1)}
                          onBlur={event => commitPause(si, pi, event.target.value)}
                        />
                        <span>s</span>
                      </label>
                      <button
                        type="button"
                        className={`md-voice-mini${playable ? '' : ' is-primary'}`}
                        disabled={isBusy || !ready}
                        onClick={() => regenerate(paragraph)}
                        title={playable ? t('重做这一段') : t('用这段文字生成音频')}
                      >
                        {isBusy ? t('生成中…') : playable ? t('重新生成') : t('生成')}
                      </button>
                      {playable || isBusy ? (
                        <button type="button" className="md-voice-mini" disabled={isBusy || !ready} onClick={() => reroll(paragraph)} title={t('不改字，换个语气再抽一版')}>
                          {t('换一版')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ))}

        {error ? <p className="md-voice-error">{error}</p> : null}
      </div>

      <footer className="md-voice-foot is-column">
        {running ? (
          <div className="md-voice-progress">
            <div className="md-voice-progress-bar">
              <span style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 0}%` }} />
            </div>
            <small>{t('正在生成第 {done}/{n} 段…', { done: Math.min(job.done + 1, job.total), n: job.total })}</small>
          </div>
        ) : null}
        <div className="md-voice-bar">
          <Segmented
            label={t('语音引擎')}
            value={status?.backend ?? 'local'}
            options={[{ value: 'local', label: t('本地') }, { value: 'qwen', label: t('云端') }]}
            onChange={(next) => { if (!switching) switchEngine(next) }}
          />
          <button type="button" className="md-btn is-small" onClick={() => setVoicePicker(true)}>
            {t('音色')}：{currentVoice?.name ?? t('未选')}
          </button>
        </div>
        <div className="md-voice-bar">
          <button
            type="button"
            className={`md-btn is-small${sequence === 'running' ? ' is-on' : ''}`}
            onClick={playAll}
            disabled={!script || !paragraphs.length || !ready}
          >
            <Icon name={sequence === 'running' ? 'stop' : 'play'} size={12} fill={sequence !== 'running'} />
            {sequence === 'running' ? t('停止') : t('顺序播放')}
          </button>
          {running ? (
            <button type="button" className="md-btn is-small" onClick={async () => { try { await voiceCancel(post.id) } catch { /* 任务可能刚好结束 */ } }}>{t('暂停生成')}</button>
          ) : (
            <button type="button" className="md-btn is-small" onClick={runGenerateAll} disabled={!script || !paragraphs.length || !ready || !missing}>
              {missing ? t('生成全部（缺 {n}）', { n: missing }) : t('全部已生成')}
            </button>
          )}
          <button
            type="button"
            className="md-btn is-small"
            onClick={() => runWhole(Boolean(whole))}
            disabled={!script || !paragraphs.length || !ready || wholeBusy}
            title={t('不分段：把整篇一次发给模型，比较整体流畅度')}
          >
            {wholeBusy ? t('整篇生成中…') : whole ? t('重做整篇') : t('整篇生成')}
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="md-btn is-primary is-small" onClick={runExport} disabled={!progress.total || !progress.done || exporting}>
            {exporting ? t('导出中…') : t('一键导出')}
          </button>
        </div>
        {whole ? (
          <div className="md-voice-whole">
            <button
              type="button"
              className={`md-voice-whole-play${playingId === 'whole' ? ' is-on' : ''}`}
              onClick={() => playFile(whole.file, 'whole').catch(err => toast(err.message, { error: true }))}
              aria-label={t('播放整篇')}
              title={t('播放整篇')}
            >
              <Icon name={playingId === 'whole' ? 'stop' : 'play'} size={10} fill={playingId !== 'whole'} />
            </button>
            <b>{t('整篇版')}</b>
            <small>{clock(whole.dur)}</small>
            {whole.characters ? <small className="md-muted">· {t('{n} 字符', { n: whole.characters })}</small> : null}
            <span style={{ flex: 1 }} />
            <button type="button" className="md-voice-link" onClick={exportWhole} disabled={wholeExporting}>
              {wholeExporting ? t('导出中…') : t('导出整篇 mp3')}
            </button>
          </div>
        ) : null}
        <div className="md-voice-footline">
          <small className="md-muted">
            {total && progress.done < progress.total
              ? t('已有音频 {time}', { time: clock(total) })
              : total ? t('总长约 {time}', { time: clock(total) }) : null}
            {progress.done ? ` · ${t('已生成 {n} 段', { n: progress.done })}` : ''}
          </small>
          <span style={{ flex: 1 }} />
          {script?.lastExport?.path ? (
            <button type="button" className="md-voice-link" onClick={() => voiceRevealFile(post.id).catch(() => {})}>
              {t('打开上次导出')}
            </button>
          ) : null}
          {script?.at ? (
            <small className="md-muted">{t('生成于 {time}', { time: new Date(script.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) })}</small>
          ) : null}
        </div>
        <button type="button" className="md-btn is-small md-voice-gen" disabled={scriptBusy || !String(post?.draft || '').trim()} onClick={runScript}>
          {scriptBusy ? t('正在生成…') : script ? t('重新生成口播稿') : t('生成口播稿')}
        </button>
      </footer>
      {voicePicker ? (
        <Dialog title={t('选择音色（整篇生效）')} onClose={() => setVoicePicker(false)} width={560}>
          <div className="md-voice-picker">
            <div className="md-voice-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={voiceTab === 'all'}
                className={voiceTab === 'all' ? 'is-on' : ''}
                onClick={() => setVoiceTab('all')}
              >
                {t('全部音色')} <b>{QWEN_VOICES.length}</b>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={voiceTab === 'fav'}
                className={voiceTab === 'fav' ? 'is-on' : ''}
                onClick={() => setVoiceTab('fav')}
              >
                <Icon name="star" size={11} fill={voiceTab === 'fav'} /> {t('我的收藏')} <b>{favorites.length}</b>
              </button>
            </div>
            <div className="md-voice-picker-bar">
              <input
                className="md-voice-search"
                value={voiceQuery}
                onChange={event => setVoiceQuery(event.target.value)}
                placeholder={t('搜名字、声线特质')}
                aria-label={t('搜音色')}
              />
              <Segmented
                label={t('性别')}
                value={voiceGender}
                options={[{ value: '', label: t('不限') }, { value: '女', label: t('女') }, { value: '男', label: t('男') }]}
                onChange={setVoiceGender}
              />
            </div>
            <div className="md-voice-picker-list">
              {QWEN_VOICE_GROUPS.map((group) => {
                const rows = voiceOptions.filter(row => row.tier === group.tier)
                if (!rows.length) return null
                return (
                  <React.Fragment key={group.tier}>
                    <div className="md-voice-picker-group">
                      {t(group.label)} · {t('{n} 个', { n: rows.length })}
                    </div>
                    {rows.map(row => {
                      const active = (status?.voice ?? '') === row.id
                      const playing = previewId === row.id
                      return (
                        <div key={row.id} className={`md-voice-option${active ? ' is-on' : ''}`}>
                          <button
                            type="button"
                            className={`md-voice-option-play${playing ? ' is-on' : ''}`}
                            onClick={() => playPreview(row)}
                            title={t('试听')}
                            aria-label={t('试听')}
                          >
                            <Icon name={playing ? 'stop' : 'play'} size={10} fill={!playing} />
                          </button>
                          <button type="button" className="md-voice-option-main" onClick={() => pickVoice(row)} disabled={voicing}>
                            <b>{row.name}</b>
                            <small>{row.gender}{row.traits ? ` · ${t(row.traits)}` : ''}</small>
                          </button>
                          {active ? <span className="md-voice-option-mark">{t('当前')}</span> : null}
                          <button
                            type="button"
                            className={`md-voice-option-star${favoriteSet.has(row.id) ? ' is-on' : ''}`}
                            onClick={() => toggleFavorite(row)}
                            title={favoriteSet.has(row.id) ? t('取消收藏') : t('收藏')}
                            aria-label={favoriteSet.has(row.id) ? t('取消收藏') : t('收藏')}
                            aria-pressed={favoriteSet.has(row.id)}
                          >
                            <Icon name="star" size={13} fill={favoriteSet.has(row.id)} />
                          </button>
                        </div>
                      )
                    })}
                  </React.Fragment>
                )
              })}
              {voiceOptions.length ? null : (
                <p className="md-voice-empty">
                  {voiceTab === 'fav' && !favorites.length
                    ? t('还没有收藏的音色。在「全部音色」里点右边的星星收几个常用的。')
                    : t('没有匹配的音色')}
                </p>
              )}
            </div>
            <p className="md-voice-picker-tip">
              {t('换音色后，已经生成的段会标成「该重做」，但还能照常播放；点「生成全部」会按新音色重做。')}
            </p>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
