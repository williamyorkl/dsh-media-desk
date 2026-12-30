// 浏览器侧的状态：Host 状态的本地镜像，加上只属于界面的选中、视图等。
import React from 'react'
import { coverDataUrl } from './cover.js'
import { lang, plural, setLanguagePreference, t } from './i18n.js'
import { mediaFrameUrl, mediaPreviewUrl, mediaUrl } from './media.js'

const BASE = 'media-desk/'

let snapshot = {
  state: null, model: null, modelOk: null, modelError: null, canUndo: false, error: null, media: null,
  reaAvailable: null,
  view: 'home', mode: 'scatter', focusId: null, sheetOrigin: null, dockOpen: false, studioDock: false, chatQuote: null, chatScope: null, chatHistory: false, pendingAsk: null, pendingRewrite: null, query: '', kindFilter: 'all', related: null, projectFilter: null, projectId: null, postId: null, selectMode: false, selection: [],
  railCollapsed: {}, lightbox: null, live: {}, settings: null, settingsOpen: false, layoutOpen: false, modelPickOpen: false, thinking: false, toast: null, capture: null, dialog: null,
}
const listeners = new Set()

export function getDesk() {
  return snapshot
}

export function setDesk(patch) {
  snapshot = { ...snapshot, ...(typeof patch === 'function' ? patch(snapshot) : patch) }
  listeners.forEach(fn => fn())
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useDesk(selector) {
  return React.useSyncExternalStore(subscribe, () => selector(snapshot))
}

async function request(path, body) {
  const res = await fetch(BASE + path, body === undefined ? { headers: { 'x-media-desk-lang': lang() } } : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-media-desk-lang': lang() }, body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || t('请求失败（{status}）', { status: res.status }))
  return data
}

let toastTimer = null
export function toast(text, { undo = false, error = false } = {}) {
  clearTimeout(toastTimer)
  setDesk({ toast: { text, undo, error, key: Date.now() } })
  toastTimer = setTimeout(() => setDesk({ toast: null }), undo || text.length > 24 ? 6000 : 3200)
}

export function report(err) {
  toast(err.message || String(err), { error: true })
}

export async function loadDesk() {
  try {
    // 先读设置拿到语言偏好，示例数据按这个语言返回
    const settings = await request('settings')
    setLanguagePreference(settings.language)
    const data = await request('state')
    setDesk({ settings, state: data.state, media: data.media ?? null, model: data.model, modelOk: data.modelOk, modelError: data.modelError, canUndo: data.canUndo, error: null, reaAvailable: Boolean(data.reaAvailable) })
  } catch (err) {
    setDesk({ error: err.message })
  }
}

/**
 * 播放器地址：桌面端换成宿主绝对地址 + 令牌，浏览器里还是相对地址。
 * @param {string} file - media-desk/files/... 或外部地址。
 * @param {string} [version] - 缓存参数，一般是渲染/生成时间。
 * @returns {string} <video>/<audio>/<img> 的 src。
 */
export function mediaSrc(file, version) {
  const protocol = typeof location === 'undefined' ? 'http:' : location.protocol
  return mediaUrl(file, snapshot.media, { protocol, version })
}

/** iframe 预览 HTML 动效用：令牌改挂 mt，避免把 ?t= 当成动画时间。 */
export function mediaFrameSrc(file, version) {
  const protocol = typeof location === 'undefined' ? 'http:' : location.protocol
  return mediaFrameUrl(file, snapshot.media, { protocol, version })
}

/** 预览弹窗用：桌面端也走相对地址，由 dsh-app 同源转发，避免跨源 403。 */
export function mediaPreviewSrc(file, version) {
  return mediaPreviewUrl(file, version)
}

export async function dispatchOps(ops, { label = t('操作'), undoable = true, silent = false } = {}) {
  try {
    const data = await request('ops', { ops, label, undoable })
    setDesk({ state: data.state, canUndo: undoable || snapshot.canUndo })
    if (data.errors?.length) toast(data.errors[0], { error: true })
    else if (!silent && data.receipts?.[0]) toast(data.receipts[0].text, { undo: undoable })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function undo() {
  try {
    const data = await request('undo', {})
    setDesk({ state: data.state, canUndo: data.canUndo, toast: null })
    if (data.label) toast(t('已撤销：{label}', { label: data.label }))
  } catch (err) {
    report(err)
  }
}

export function openItem(id, origin = null) {
  setDesk({ focusId: id, sheetOrigin: origin })
}

export function closeItem() {
  setDesk({ focusId: null, sheetOrigin: null, studioDock: false, chatQuote: null, lightbox: null })
}

/** 新的讨论会话 id：同一段话每点开一次就是一个新会话。 */
export function newThreadId() {
  return `th_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 打开一次讨论。默认开新会话；要回到旧会话就传 threadId。
 * @param {{postId: string, section?: object|null, selection?: object|null, threadId?: string, quote?: object|null, pendingAsk?: string|null}} options - 讨论对象。
 */
export function openChatThread({ postId, section = null, selection = null, threadId = null, quote = null, pendingAsk = null } = {}) {
  setDesk({
    dockOpen: true,
    chatScope: { postId, threadId: threadId ?? newThreadId(), section, selection },
    chatQuote: quote,
    pendingAsk,
    chatHistory: false,
  })
}

/**
 * 只换当前会话知道的选中句，不动会话本身（在下一次提问时带上）。
 * @param {string} postId - 帖子 id。
 * @param {{start: number, end: number, text: string}} selection - 选区。
 */
export function setChatSelection(postId, selection) {
  setDesk(state => ({ chatScope: { ...(state.chatScope ?? { threadId: newThreadId() }), postId, selection } }))
}

/** 一键成稿。任务在 Host 里跑，这里只负责启动和看进度。 */
export async function runProduce(id, { withImages } = {}) {
  try {
    const data = await request('produce', { id, ...(typeof withImages === 'boolean' ? { withImages } : {}) })
    setDesk({ state: data.state })
  } catch (err) {
    report(err)
  }
}

export async function cancelProduce(id) {
  try {
    await request('produce/cancel', { id })
  } catch (err) {
    report(err)
  }
}

export async function regenAsset(id, target) {
  try {
    const data = await request('produce/regen', { id, target })
    setDesk({ state: data.state })
  } catch (err) {
    report(err)
  }
}

function mergeProduction(id, production, status) {
  setDesk(s => ({ state: { ...s.state, items: s.state.items.map(item => (item.id === id ? { ...item, production, ...(status ? { status } : {}) } : item)) } }))
}

/** 轮询进度，返回停止函数。 */
export function watchProduction(id) {
  let stopped = false
  const tick = async () => {
    while (!stopped) {
      try {
        const data = await request(`production?id=${encodeURIComponent(id)}`)
        if (stopped) return
        setDesk(s => ({ live: { ...s.live, [id]: data.live } }))
        if (data.production) mergeProduction(id, data.production, data.status)
      } catch {
        // 连接抖动时下一轮再试
      }
      await new Promise(r => setTimeout(r, 700))
    }
  }
  tick()
  return () => { stopped = true }
}

export function fetchClip(id) {
  return request(`clip?id=${encodeURIComponent(id)}`)
}

/** 生成给 Agent 的分享短链（本地临时快照）。 */
export function shareItem(id) {
  return request('share/item', { id })
}

export function startClip(id) {
  return request('clip', { id })
}

export function analyzeItem(id, limit = 5, force = true) {
  return request('analyze', { id, limit, force })
}

export function setSelectMode(on) {
  setDesk({ selectMode: Boolean(on), selection: [] })
}

export function toggleSelect(id) {
  setDesk(state => {
    const has = state.selection.includes(id)
    return { selection: has ? state.selection.filter(entry => entry !== id) : [...state.selection, id] }
  })
}

export function clearSelection() {
  setDesk({ selection: [] })
}

export function assignBulk(itemIds, { projectId, mode }) {
  return request('project', { action: 'assign', itemIds, mode, projectId })
}

export function projectPin(id, pinned) {
  return request('project', { action: 'pin', id, pinned })
}

export function postAdd(projectId, title) {
  return request('post', { action: 'add', projectId, title })
}

export function postUpdate(id, patch) {
  return request('post', { action: 'update', id, ...patch })
}

export function postRemove(id) {
  return request('post', { action: 'remove', id })
}

export function postLink(id, inspirationIds) {
  return request('post', { action: 'link', id, inspirationIds })
}

export function postFootage(id, footageIds) {
  return request('post', { action: 'link', id, footageIds })
}

/** 存剪辑执行卡（Chat Card）的原文。 */
export function postVideoCard(id, raw) {
  return request('post', { action: 'update', id, videoCard: { raw } })
}

/** 把卡片解析成镜头表（本地解析，不调模型）。 */
export function postVideoPlan(postId) {
  return request('video/plan', { postId })
}

/** 总编级审稿与润色：结合频道人设给出结构诊断与润色稿，不直接覆盖正文。 */
export function postPolish(postId, instruction = '') {
  return request('post/polish', { postId, instruction })
}

/** 基于已确认的核心视频稿，用 AI 生成规范剪辑卡与搜片清单。 */
export function videoCardGen(postId) {
  return request('video/card-gen', { postId })
}

/** 一键自动配片流水线：生成剪辑卡 → 搜片下载 → 视觉镜头语义索引 → 精准匹配。 */
export function videoPrepare(postId, options = {}) {
  return request('video/prepare', { postId, ...options })
}

/** 轮询自动配片与语义索引进度。 */
export function videoPrepareJob(postId) {
  return request('video/prepare-job', { postId })
}

/** 对单条电影素材执行或刷新视觉镜头语义索引。 */
export function videoIndexItem(itemId, { postId = '', force = false } = {}) {
  return request('video/index-item', { itemId, postId, force })
}

/** 打包当前帖子的 Antigravity Pro（Gemini）视觉任务包；传 segKey 就只打包这一段。 */
export function videoHandoff(postId, segKey = '') {
  return request('video/handoff', { postId, segKey })
}

/** 保存成片审片反馈；带 segmentKey 时只保存这一段，空字符串等于清除。 */
export function videoReview(postId, notes, segmentKey = '') {
  return request('video/review', { postId, notes, segmentKey })
}

/** 改一段的视觉卡：段落提示词、某一镜的去向（电影/生图/动效）、清掉已生成资产。 */
export function videoSegment(postId, segKey, patch) {
  return request('video/segment', { postId, segKey, patch })
}

/** 给某个镜头挂载或清除已生成的图片 / SVG 动效资产。 */
export function videoVisualAsset(postId, shotKey, asset) {
  return request('video/visual-asset', { postId, shotKey, asset })
}

/** 把卡片里的《片名》手动绑到素材库的一条视频上（传空字符串取消）。 */
export function videoBind(postId, title, itemId) {
  return request('video/bind', { postId, title, itemId })
}

/** 一键出片：建 ChatCut 工程并导出，后台跑。 */
export function videoBuild(postId) {
  return request('video/build', { postId })
}

/** 一条素材的镜头起点（本地切镜头 + 视觉语义描述 + 缩略图）。 */
export function videoScenes(postId, itemId, { force = false } = {}) {
  return request('video/scenes', { postId, itemId, force })
}

/** 记下某个镜头从素材的第几秒开始（支持数字秒数、结构化语义对象，传 null 取消）。 */
export function videoPick(postId, shotKey, secondsOrPick) {
  if (secondsOrPick && typeof secondsOrPick === 'object') {
    return request('video/pick', { postId, shotKey, pick: secondsOrPick })
  }
  return request('video/pick', { postId, shotKey, seconds: secondsOrPick })
}

/** 重新导出：工程已经在（可能人在 ChatCut 里改过），只重跑导出。 */
export function videoExport(postId) {
  return request('video/export', { postId })
}

/** 在 ChatCut 里打开这个工程，方便手改。 */
export function videoOpen(postId) {
  return request('video/open', { postId })
}

/** 出片进度。 */
export function videoJob(postId) {
  return request('video/job', { postId })
}

export function applyRewrite(postId, payload) {
  return request('apply-rewrite', { postId, ...payload })
}

export function autolinkItem(postId, itemId, quote) {
  return request('autolink', { postId, itemId, quote })
}

export function generateDraft(id) {
  return request('draft', { id })
}

/** 把初稿任务导出给本机 Antigravity：写 Prompt + 背景材料到这篇的文件夹。 */
export function draftHandoff(id) {
  return request('draft/handoff', { id })
}

/** 这篇帖子导出目录里的 Markdown 成果（视频稿 / 视频镜头分镜稿）。 */
export function draftImportFiles(id) {
  return request(`draft/import-files?id=${encodeURIComponent(id)}`)
}

/** 导入 Antigravity 成果：target = draft | storyboard | both。 */
export function draftImport(id, payload) {
  return request('draft/import', { id, ...payload })
}

export function postAnnotate(id, annotation) {
  return request('post', { action: 'annotate', id, ...annotation })
}

export function postUnannotate(id, annotationId) {
  return request('post', { action: 'unannotate', id, annotationId })
}

export function projectAdd(name, note = '') {
  return request('project', { action: 'add', name, note })
}

/** 用当前这篇稿子生成口播稿（ChatTTS 脚本）。 */
export function voiceScript(id) {
  return request('voice-script', { id })
}

/** 口播音频：本机 ChatTTS 能不能跑、worker 在不在。 */
export function voiceStatusInfo() {
  return request('voice/status', {})
}

/** 只取当前的段落脚本（切引擎后刷新 stale / swapped 用）。 */
export function voiceScriptState(postId) {
  return request('voice/script', { postId })
}

/** 合成一段口播音频（已有且没改字就直接复用）。 */
export function voiceSay(postId, paraId) {
  return request('voice/say', { postId, paraId })
}

/** 不改字，换个语气再抽一版。 */
export function voiceReroll(postId, paraId) {
  return request('voice/reroll', { postId, paraId })
}

/** 保存段落文字 / 停顿的改动。 */
export function voiceSave(postId, sections) {
  return request('voice/save', { postId, sections })
}

/** 把还缺音频的段排到后台慢慢补。 */
export function voiceAll(postId) {
  return request('voice/all', { postId })
}

/** 查后台补齐任务的进度（顺带拿最新的脚本）。 */
export function voiceJob(postId) {
  return request('voice/job', { postId })
}

/** 让后台补齐任务停在当前这段之后。 */
export function voiceCancel(postId) {
  return request('voice/cancel', { postId })
}

/** 整篇一次生成（不分段，一次请求）。 */
export function voiceWhole(postId, force = false) {
  return request('voice/whole', { postId, force })
}

/** 把整篇音频导出成 mp3。 */
export function voiceWholeExport(postId) {
  return request('voice/whole/export', { postId })
}

/** 把所有段合成一条 mp3 导出。 */
export function voiceExportFile(postId) {
  return request('voice/export', { postId })
}

/** 在访达里打开上次导出的音频。 */
export function voiceRevealFile(postId) {
  return request('voice/reveal', { postId })
}

/** 保存一套素材排版（前台拖动、设置里改数字都走这里）。 */
export function saveLayout(profile, grid) {
  return request('layout', { profile, grid })
}

/** 恢复某套排版的默认值。 */
export function resetLayout(profile) {
  return request('layout', { profile, reset: true })
}

export function projectUpdate(id, patch) {
  return request('project', { action: 'update', id, ...patch })
}

export function projectRemove(id) {
  return request('project', { action: 'remove', id })
}

export function assignProjects(itemId, projectIds) {
  return request('project', { action: 'assign', itemId, projectIds })
}

export function referenceItem(id, force = false) {
  return request('reference', { id, force })
}

export function ocrItem(id) {
  return request('ocr', { id })
}

export function transcribeItem(id) {
  return request('transcribe', { id })
}

export function tagAdd(name, hint = '') {
  return request('tags', { action: 'add', name, hint })
}

export function tagRemove(id) {
  return request('tags', { action: 'remove', id })
}

export async function saveSettings(payload, { silent = false } = {}) {
  try {
    const settings = await request('settings', payload)
    setLanguagePreference(settings.language)
    setDesk({ settings })
    if (!silent) toast(t('设置已保存'))
    return true
  } catch (err) {
    report(err)
    return false
  }
}

export async function fetchModels(refresh = false) {
  return request(refresh ? 'models?refresh=1' : 'models')
}

/** 切换助手模型；两个字段都空表示跟随默认。 */
export async function saveAssistant(assistant) {
  try {
    const settings = await request('settings', { assistant })
    setDesk({ settings, model: settings.assistantEffective ?? snapshot.model })
    toast(t('助手模型已切换'))
    return true
  } catch (err) {
    report(err)
    return false
  }
}

/** 切换初稿模型；两个字段都空表示自动挑已接入的 Gemini，填了就固定用指定的 Harness 模型。 */
export async function saveDraftModel(draft) {
  try {
    const settings = await request('settings', { draft })
    setDesk({ settings })
    const effective = settings.draftEffective
    const backend = settings.draft?.backend || 'auto'
    toast(draft?.provider
      ? t('初稿改用 {model}', { model: draft.model })
      : backend === 'local'
        ? effective?.backend === 'agy'
          ? t('初稿改用 {model} · 思考 {level}', { model: effective.label, level: effective.effort })
          : t('已切换为本机 Antigravity（agy），在终端完成 agy login 后生效')
        : backend === 'gemini' && effective?.backend === 'gemini'
          ? t('初稿改用 {model} · 思考 {level}', { model: effective.label, level: effective.effort })
          : effective
            ? t('初稿走自动：{model} · 思考 {level}', { model: effective.label, level: effective.effort })
            : t('初稿走自动：还没接入 Gemini，先用助手模型'))
    return true
  } catch (err) {
    report(err)
    return false
  }
}

export async function testImage(payload) {
  try {
    const settings = await request('settings', payload)
    setLanguagePreference(settings.language)
    setDesk({ settings })
    const { src } = await request('settings/test', {})
    return src
  } catch (err) {
    report(err)
    return null
  }
}

function runActions(actions) {
  for (const action of actions) {
    if (action.type === 'produce' && action.id) {
      openItem(action.id)
      runProduce(action.id)
    }
    if (action.type === 'open' && action.id) openItem(action.id)
    if (action.type === 'nav' && action.view) setDesk({ view: action.view })
  }
}

/** 乐观写入：把作者这句话先挂到当前会话上，等服务端回执再对齐。 */
function pushLocalMessage(state, { postId, threadId, section, text }) {
  const at = new Date().toISOString()
  const message = { id: `tmp_${Date.now()}`, at, role: 'user', text, sectionId: section?.id ?? null }
  const posts = (state.posts ?? []).map(row => {
    if (row.id !== postId) return row
    const threads = Array.isArray(row.threads) ? row.threads.slice() : []
    const found = threads.findIndex(entry => entry.id === threadId)
    if (found < 0) threads.push({ id: threadId, sectionId: section?.id ?? null, section: section ?? null, selection: null, createdAt: at, updatedAt: at, messages: [message] })
    else threads[found] = { ...threads[found], updatedAt: at, messages: [...(threads[found].messages ?? []), message] }
    return { ...row, threads }
  })
  return { ...state, posts }
}

export async function sendChat(text) {
  const { chatQuote: quote, focusId, chatScope } = snapshot
  // 选中的段落或某一镜，随消息一起交给模型
  const message = quote ? (quote.text ? t('关于{label}「{quote}」：{text}', { label: quote.label, quote: quote.text, text }) : t('关于{label}：{text}', { label: quote.label, text })) : text

  // 帖子内对话：只走这次点击打开的会话，历史按帖子收着
  if (chatScope?.postId) {
    const { postId, threadId, section, selection } = chatScope
    setDesk(s => ({ thinking: true, chatQuote: null, state: pushLocalMessage(s.state, { postId, threadId, section, text: message }) }))
    try {
      const data = await request('chat', { message, postId, threadId, section, selection })
      const saved = (data.state?.posts ?? []).find(row => row.id === postId)
      if (Array.isArray(data.chat) && !saved?.threads?.some(row => row.id === threadId)) {
        // 后台还是旧版本（对话写进了 post.chat）：说清楚，别留一条发不出去的半截消息
        await loadDesk()
        toast(t('工作台后台还是旧版本，重启 DSH 后这段讨论才会生效。'), { error: true })
        return
      }
      setDesk({ state: data.state, modelOk: data.modelOk, modelError: data.modelError })
    } catch (err) {
      report(err)
      await loadDesk()
    } finally {
      setDesk({ thinking: false })
    }
    return
  }
  setDesk(s => ({
    thinking: true,
    chatQuote: null,
    state: { ...s.state, chat: [...s.state.chat, { id: `tmp_${Date.now()}`, role: 'user', text: message, itemId: focusId ?? undefined }] },
  }))
  try {
    const data = await request('chat', { message, focusId: focusId ?? undefined })
    setDesk({ state: data.state, canUndo: true, modelOk: data.modelOk, modelError: data.modelError })
    runActions(data.actions || [])
  } catch (err) {
    report(err)
    await loadDesk()
  } finally {
    setDesk({ thinking: false })
  }
}

export async function saveProduced(id) {
  try {
    const production = snapshot.state.items.find(row => row.id === id)?.production
    // 视频封面在浏览器里合成，一起存进文件夹
    const videoCover = await coverDataUrl({ src: production.cover?.src, text: production.coverText || production.title }).catch(() => undefined)
    const data = await request('produce/save', { id, videoCover })
    setDesk({ state: data.state })
    toast(data.backups?.length ? t('已保存到 {path}。你在文件夹里改过的稿子另存成了 {names}', { path: data.path, names: data.backups.join(lang() === 'en' ? ', ' : '、') }) : t('已保存到 {path}', { path: data.path }))
  } catch (err) {
    report(err)
  }
}

export async function revealSaved(id) {
  try {
    await request('produce/reveal', { id })
  } catch (err) {
    report(err)
  }
}

export async function clearChat() {
  try {
    const data = await request('chat/clear', {})
    setDesk({ state: data.state })
  } catch (err) {
    report(err)
  }
}

export async function captureUrl(url, extra = {}) {
  try {
    const data = await request('capture-url', { url, ...extra })
    setDesk({ state: data.state, canUndo: true })
    const footage = Array.isArray(extra.pools) && extra.pools.includes('footage') && !extra.pools.includes('idea')
    toast(footage ? t('已放进素材库') : t('已收藏到灵感墙'), { undo: true })
    return data.id
  } catch (err) {
    report(err)
    return null
  }
}

export async function uploadFile(file) {
  const res = await fetch(`${BASE}upload`, { method: 'POST', headers: { 'content-type': file.type, 'x-media-desk-lang': lang() }, body: file })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || t('上传失败'))
  return data
}

export async function captureFiles(files) {
  for (const file of files) {
    try {
      const { src, kind } = await uploadFile(file)
      const title = file.name.replace(/\.[^.]+$/, '')
      // 上传的视频默认当片源（剪辑用），图片默认当参考；都能在详情里改
      const pools = kind === 'video' ? ['footage'] : ['idea']
      await dispatchOps([{ op: 'add_item', kind, title, media: { src }, pools }], { label: t('收藏 {title}', { title }), silent: true })
      toast(pools.includes('footage') ? t('已放进素材库') : t('已放到灵感墙'), { undo: true })
    } catch (err) {
      report(err)
    }
  }
}

export async function refreshAccount(payload) {
  try {
    const data = await request('account/refresh', payload)
    setDesk({ state: data.state, canUndo: true })
    if (data.fetchError) toast(t('读取主页失败：{error}', { error: data.fetchError }), { error: true })
    else toast(t('已更新账号档案'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function extractStyle(payload) {
  try {
    const data = await request('style/extract', payload)
    setDesk({ state: data.state, canUndo: true })
    const missed = data.failures?.length ?? 0
    toast(missed ? t(plural(missed, '风格提炼好了，有 1 个链接没抓到', '风格提炼好了，有 {n} 个链接没抓到'), { n: missed }) : t('风格提炼好了，之后就按它写'), { undo: true })
    return true
  } catch (err) {
    report(err)
    return false
  }
}

export async function monidStatus() {
  try {
    return await request('monid/status')
  } catch (err) {
    return { state: 'error', message: err.message }
  }
}

export async function importAccount(payload) {
  try {
    const data = await request('monid/import', payload)
    setDesk({ state: data.state, canUndo: true })
    const spent = data.cost ? t('，花费 ${cost}', { cost: data.cost.toFixed(3) }) : ''
    const what = t(plural(data.count, '读到 {name} 的 1 条内容，新增 {added} 条', '读到 {name} 的 {count} 条内容，新增 {added} 条'), { name: data.nickname, count: data.count, added: data.added })
    toast(data.styleError ? t('{what}{spent}。风格没提炼成：{error}', { what, spent, error: data.styleError }) : t('{what}，已提炼成风格{spent}', { what, spent }), { error: Boolean(data.styleError), undo: !data.styleError })
    return true
  } catch (err) {
    report(err)
    return false
  }
}

export async function learnSkills() {
  try {
    const data = await request('skills/learn', {})
    setDesk({ state: data.state, canUndo: true })
    toast(data.added ? t(plural(data.added, '从数据里提炼出 1 条新规则，等你确认', '从数据里提炼出 {n} 条新规则，等你确认'), { n: data.added }) : t('目前的数据还提炼不出新规则'))
  } catch (err) {
    report(err)
  }
}

export async function exportSkills() {
  try {
    const data = await request('skills/export', {})
    setDesk({ state: data.state })
    toast(t(plural(data.rules, '已导出 Skill：{name}（1 条规则）', '已导出 Skill：{name}（{n} 条规则）'), { name: data.name, n: data.rules }))
  } catch (err) {
    report(err)
  }
}

export function fetchInsights() {
  return request('insights')
}

// 风格库：博主 → 视频 → REA Video 拆解

export async function addCreator(payload) {
  try {
    const data = await request('creator/add', payload)
    setDesk({ state: data.state, canUndo: true })
    const extra = data.linkedCount ? t('，关联了 {n} 条已有灵感', { n: data.linkedCount }) : ''
    if (data.existing) toast((data.profileFetched ? t('已更新博主「{name}」的主页资料', { name: data.name }) : t('这个博主已经收藏过了')) + extra, { undo: !data.existing })
    else if (data.profileError) toast(t('已收藏博主「{name}」，但主页资料没抓到：{error}', { name: data.name, error: data.profileError }) + extra, { error: true, undo: true })
    else toast((data.profileFetched ? t('已收藏博主「{name}」，主页资料也抓好了', { name: data.name }) : t('已收藏博主「{name}」', { name: data.name })) + extra, { undo: true })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function updateCreator(payload) {
  try {
    const data = await request('creator/update', payload)
    setDesk({ state: data.state, canUndo: true })
    if (data.profileError) toast(t('博主资料已更新，但主页资料没抓到：{error}', { error: data.profileError }), { error: true })
    else toast(data.profileFetched ? t('博主资料和主页资料都已更新') : t('博主资料已更新'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function matchCreatorInspirations(id) {
  try {
    const data = await request('creator/match', { id })
    setDesk({ state: data.state })
    toast(data.linked ? t('已关联 {n} 条已有灵感', { n: data.linked }) : t('没有找到新的可关联灵感'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function unlinkCreatorInspiration(creatorId, itemId) {
  try {
    const data = await request('creator/unlink-item', { creatorId, itemId })
    setDesk({ state: data.state })
    toast(t('已解除关联'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function deleteCreator(id) {
  try {
    const data = await request('creator/delete', { id })
    setDesk({ state: data.state, canUndo: true })
    toast(t('已删除博主'), { undo: true })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function addCreatorVideo(payload) {
  try {
    const data = await request('creator-video/add', payload)
    setDesk({ state: data.state, canUndo: true })
    toast(t('已挂到「{name}」下，正在抓取原视频', { name: data.creatorName }), { undo: true })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function creatorVideoFromSource({ creatorId, itemId }) {
  try {
    const data = await request('creator-video/from-source', { creatorId, itemId })
    setDesk({ state: data.state })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function deleteCreatorVideo(id) {
  try {
    const data = await request('creator-video/delete', { id })
    setDesk({ state: data.state, canUndo: true })
    toast(t('已删除这条视频'), { undo: true })
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export function fetchCreatorVideo(id) {
  return request(`creator-video?id=${encodeURIComponent(id)}`)
}

export async function analyzeCreatorVideo(id, { force = false } = {}) {
  try {
    const data = await request('creator-video/analyze', { id, force })
    setDesk({ state: data.state })
    if (data.started) toast(t('已开始用 REA Video 拆解'))
    else if (data.done) toast(t('这条视频已经拆解过了'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function retryCreatorVideoClip(id) {
  try {
    const data = await request('creator-video/clip', { id })
    setDesk({ state: data.state })
    if (data.started) toast(t('已重新抓取原视频'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}

export async function openCreatorVideoReport(id) {
  try {
    const data = await request('creator-video/open-report', { id })
    toast(t('已打开完整报告'))
    return data
  } catch (err) {
    report(err)
    return null
  }
}
