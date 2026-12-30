// 测试用的假 desk：给界面一份内存里的状态，网络调用全部在本地应答。
// 只用于 test/ui 的点击回归，不进生产包（esbuild 用 plugin 把 ./desk.js 指到这里）。
import React from 'react'
import { buildVideoPlan } from '../../src/video-card.js'
import { mediaFrameUrl, mediaPreviewUrl, mediaUrl } from '../../client/media.js'

let snapshot = {
  state: { posts: [], items: [], projects: [], customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {}, creators: [], creatorVideos: [] },
  settings: { layout: {}, language: 'zh' },
  view: 'post', postId: null, mode: 'scatter', focusId: null, sheetOrigin: null, dockOpen: false, studioDock: false,
  chatQuote: null, chatScope: null, chatHistory: false, pendingAsk: null, pendingRewrite: null, query: '', kindFilter: 'all',
  related: null, projectFilter: null, projectId: null, selectMode: false, selection: [], railCollapsed: {}, lightbox: null,
  live: {}, settingsOpen: false, layoutOpen: false, modelPickOpen: false, thinking: false, toast: null, capture: null, dialog: null,
  model: 'stub', modelOk: true, modelError: null, canUndo: false, error: null,
}

const listeners = new Set()
const notify = () => listeners.forEach(fn => fn())
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }

export function getDesk() { return snapshot }
export function setDesk(patch) {
  snapshot = { ...snapshot, ...(typeof patch === 'function' ? patch(snapshot) : patch) }
  notify()
}
export function useDesk(selector) {
  return React.useSyncExternalStore(subscribe, () => selector(snapshot))
}
export function seed(init) { snapshot = { ...snapshot, ...init }; notify() }

export async function loadDesk() { return snapshot }

/** 回归页是 file://，没有桌面端令牌：媒体就用相对地址（和浏览器里一样）。 */
export function mediaSrc(file, version) {
  return mediaUrl(file, snapshot.media ?? null, { protocol: 'file:', version })
}
export function mediaFrameSrc(file, version) {
  return mediaFrameUrl(file, snapshot.media ?? null, { protocol: 'file:', version })
}
export function mediaPreviewSrc(file, version) {
  return mediaPreviewUrl(file, version)
}
export function toast() {}
export function openItem() {}
export function closeItem() { setDesk({ focusId: null }) }
export function newThreadId() { return 'th_test' }
export function openChatThread(patch) { setDesk({ chatScope: patch ?? null }) }
export function setChatSelection() {}
export function setSelectMode(value) { setDesk({ selectMode: value }) }
export function toggleSelect() {}
export function clearSelection() { setDesk({ selection: [] }) }
export async function undo() { return {} }
export async function saveSettings() { return {} }
export async function projectAdd() { return { id: 'pj_new' } }
export async function projectPin() {}
export async function projectRemove() {}
export async function projectUpdate() {}
export async function postAdd() { return { id: 'po_new' } }
export async function postRemove() {}
export async function postAnnotate() {}
export async function postUnannotate() {}
export async function autolinkItem() {}
export async function generateDraft() {}
export async function applyRewrite() {}
export async function dispatchOps(ops) {
  // 回归页只关心拖动落点：update_item 的 pos 直接落到内存里，其余操作原样吞掉
  let items = snapshot.state.items
  for (const op of Array.isArray(ops) ? ops : [ops]) {
    if (op?.op === 'update_item' && op.id) {
      items = items.map(row => (row.id === op.id ? { ...row, ...(op.pos ? { pos: op.pos } : {}) } : row))
    }
  }
  setDesk({ state: { ...snapshot.state, items } })
  return { state: snapshot.state }
}
export async function captureUrl() { return 'it_new' }
export async function captureFiles() {}
export async function startClip() { return {} }
export async function fetchClip() { return {} }
export async function shareItem(id) {
  return {
    token: 'AbCdEf12345',
    url: 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345',
    markdownUrl: 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345',
    jsonUrl: 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345?format=json',
    itemId: id,
    title: 'I Finally Left New York City',
    createdAt: '2026-12-30T10:00:00.000Z',
    expiresAt: '2027-01-02T10:00:00.000Z',
    dir: '/tmp/dsh-media-desk-shares/AbCdEf12345',
    file: '/tmp/dsh-media-desk-shares/AbCdEf12345/content.md',
    counts: { videos: 1, images: 1, transcriptSegments: 4 },
    customTags: ['内容方法', '哲学思考'],
    socialTags: ['New York'],
    assets: [
      { key: 'video-01', role: 'video', label: '视频', kind: 'video', file: 'video-01.mp4', bytes: 4096, available: true, src: 'x', url: 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345/media/video-01.mp4' },
      { key: 'poster-01', role: 'poster', label: '封面图', kind: 'image', file: 'poster-01.jpg', bytes: 1024, available: true, src: 'x', url: 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345/media/poster-01.jpg' },
    ],
  }
}
export async function assignProjects() {}
export async function assignBulk() {}
export function revealSaved() {}

// 帖子的两份清单：只有它们会真的改状态，方便点完马上看结果。
// useSyncExternalStore 靠引用比较，所以每次都换一份新的 state/posts，别就地改。
function patchPost(id, patch) {
  const posts = snapshot.state.posts.map(row => (row.id === id ? { ...row, ...patch } : row))
  setDesk({ state: { ...snapshot.state, posts } })
}

export async function postLink(id, inspirationIds) {
  patchPost(id, { inspirationIds: [...inspirationIds] })
  return { state: snapshot.state }
}
export async function postFootage(id, footageIds) {
  patchPost(id, { footageIds: [...footageIds] })
  return { state: snapshot.state }
}
export async function postUpdate(id, patch) {
  patchPost(id, patch)
  return { state: snapshot.state }
}
export async function postVideoCard(id, raw) {
  patchPost(id, { videoCard: raw.trim() ? { raw, at: new Date().toISOString() } : null })
  return { posts: snapshot.state.posts }
}
export async function postVideoPlan(id) {
  const post = snapshot.state.posts.find(row => row.id === id)
  const plan = buildVideoPlan({
    raw: post?.videoCard?.raw ?? '',
    draft: post?.draft ?? '',
    items: snapshot.state.items,
    visualAssets: post?.visualAssets ?? {},
    segmentVisuals: post?.segmentVisuals ?? {},
  })
  patchPost(id, { videoPlan: plan })
  return { plan }
}

const stub = async () => ({})

// Antigravity 成果导入：列表里给两份 Markdown，导入后真的改帖子字段。
const IMPORTED_CARD = `# 《导入标题》口播视频分镜与素材规划

> **适用形式**：竖屏口播

## 逐段口播与画面分镜脚本

### 第 1 段 · 开场

- **口播正文**：
  导入的第一段。
- **画面拆分建议**：
  1. 真人口播近景。

### 第 2 段 · 结尾

- **口播正文**：
  导入的第二段。
- **画面拆分建议**：
  1. 画面定格。
`
export async function draftImportFiles() {
  return {
    dir: '/Users/test/自媒体工作台/测试帖子',
    files: [
      {
        name: '初稿-Antigravity.md',
        rel: '初稿-Antigravity.md',
        path: '/Users/test/自媒体工作台/测试帖子/初稿-Antigravity.md',
        size: 1234,
        mtimeMs: 1765700000000,
        updatedAt: '2026-12-14T12:00:00.000Z',
        kind: 'script',
        hasScript: true,
        hasStoryboard: false,
        segments: 0,
        title: '导入标题',
      },
      {
        name: '视频口播分镜脚本-Antigravity.md',
        rel: '视频口播分镜脚本-Antigravity.md',
        path: '/Users/test/自媒体工作台/测试帖子/视频口播分镜脚本-Antigravity.md',
        size: 5678,
        mtimeMs: 1765700100000,
        updatedAt: '2026-12-14T12:01:40.000Z',
        kind: 'both',
        hasScript: true,
        hasStoryboard: true,
        segments: 2,
        title: '导入标题',
      },
    ],
  }
}

export async function draftImport(id, payload = {}) {
  const target = payload.target || 'draft'
  const effective = target === 'auto' ? 'both' : target
  const post = snapshot.state.posts.find(row => row.id === id)
  if (!post) throw new Error('找不到这个帖子')
  const applied = {
    draft: effective === 'draft' || effective === 'both',
    storyboard: effective === 'storyboard' || effective === 'both',
  }
  const patch = { updatedAt: '2026-12-14T12:05:00.000Z' }
  if (applied.draft) {
    Object.assign(patch, {
      title: '导入标题',
      draft: '导入的第一段。\n\n导入的第二段。',
      citations: [],
      aiMarks: [],
    })
  }
  if (applied.storyboard) {
    const at = '2026-12-14T12:05:00.000Z'
    const draftText = '导入的第一段。\n\n导入的第二段。'
    const basePlan = buildVideoPlan({ raw: IMPORTED_CARD, draft: draftText, items: snapshot.state.items })
    const visualKey = basePlan.segments[0].visualKey
    const visualAsset = {
      kind: 'image',
      file: 'media-desk/files/ag_image_segment.jpg',
      source: 'antigravity',
      model: 'gemini-pro-image',
      prompt: '整段视觉：温暖手绘风',
      at,
    }
    const motionKey = basePlan.segments[1].visualKey
    const motionAsset = {
      kind: 'motion',
      file: 'media-desk/files/ag_motion_segment.html',
      source: 'motion-harness',
      model: 'gemini-pro-svg',
      prompt: '整段动效：线条汇聚成结论卡',
      width: 1080,
      height: 1920,
      durationMs: 6000,
      at,
    }
    const visualAssets = { [visualKey]: visualAsset, [motionKey]: motionAsset }
    Object.assign(patch, {
      videoCard: { raw: IMPORTED_CARD, at, origin: 'antigravity', source: payload.filename || '视频口播分镜脚本-Antigravity.md' },
      visualAssets,
      videoPlan: buildVideoPlan({ raw: IMPORTED_CARD, draft: draftText, items: snapshot.state.items, visualAssets }),
    })
  }
  patchPost(id, patch)
  return {
    target,
    applied,
    files: applied.draft || applied.storyboard ? {
      draft: applied.draft ? '初稿-Antigravity.md' : '',
      storyboard: applied.storyboard ? '视频口播分镜脚本-Antigravity.md' : '',
    } : {},
    file: payload.filename || '视频口播分镜脚本-Antigravity.md',
    warnings: [],
    post: snapshot.state.posts.find(row => row.id === id),
    state: snapshot.state,
  }
}

/** 模型选择器用的假目录：DeepSeek（带 1214 角标）+ Gemini。 */
const MODEL_PROVIDERS = [
  {
    provider: 'deepseek-account',
    name: 'DeepSeek',
    models: [{ id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', badge: '1214' }],
  },
  {
    provider: 'google',
    name: 'Google',
    models: [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
  },
]

function draftRouteOf() {
  const draft = snapshot.settings?.draft ?? {}
  if (!draft.provider || !draft.model) return null
  const model = MODEL_PROVIDERS.flatMap(p => p.models).find(m => m.id === draft.model)
  return {
    backend: 'harness',
    provider: draft.provider,
    model: draft.model,
    label: model?.name ?? draft.model,
    effort: draft.effort || 'max',
    source: 'settings',
  }
}

export async function fetchModels() {
  return {
    providers: MODEL_PROVIDERS,
    default: { provider: 'deepseek-account', model: 'deepseek-flash' },
    current: snapshot.settings?.assistant?.provider && snapshot.settings?.assistant?.model
      ? snapshot.settings.assistant
      : null,
    draft: {
      configured: snapshot.settings?.draft ?? null,
      route: draftRouteOf(),
      local: { available: false, signedIn: false, bin: '', models: [] },
      gemini: { hasKey: false, model: '' },
      fallback: { provider: 'deepseek-account', model: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash' },
    },
  }
}

export async function saveDraftModel(draft) {
  const settings = {
    ...snapshot.settings,
    draft: { ...(snapshot.settings?.draft ?? {}), ...draft },
  }
  setDesk({ settings })
  return true
}

export const analyzeItem = stub
export const cancelProduce = stub
export const clearChat = stub
export const exportSkills = stub
export const extractStyle = stub
export const draftHandoff = stub
export const fetchInsights = stub
export const importAccount = stub
export const learnSkills = stub
export const monidStatus = stub
export const ocrItem = stub
export const referenceItem = stub
export const regenAsset = stub
export const resetLayout = stub
export const runProduce = stub
export const saveAssistant = stub
export const saveLayout = stub
export const saveProduced = stub
export const postPolish = stub
export const sendChat = stub
export const tagAdd = stub
export const tagRemove = stub
export const testImage = stub
export const transcribeItem = stub
export const voiceAll = stub
export const voiceCancel = stub
export const voiceExportFile = stub
export const voiceJob = stub
export const voiceReroll = stub
export const voiceRevealFile = stub
export const voiceSave = stub
export const voiceSay = stub
export const voiceScript = stub
export const voiceScriptState = stub
export const voiceStatusInfo = stub
export const voiceWhole = stub
export const voiceWholeExport = stub
export const watchProduction = stub

// 出片：测试里不碰 ChatCut，直接返回一个假的完成状态
export async function videoBuild() { return { started: true } }
export const videoCardGen = stub
export const videoHandoff = stub
export const videoPrepare = stub
export const videoPrepareJob = stub
export const videoReview = stub
export const videoSegment = stub
export async function videoJob() {
  return { job: { stage: 'done', detail: '成片好了', result: { file: '', shotCount: 2, captionCount: 3 } } }
}
export async function videoBind() { return { plan: null } }
export async function videoExport() { return { started: true } }
export async function videoOpen() { return { projectId: 'p1' } }
export async function videoScenes() { return { scenes: [{ t: 0, thumb: '' }, { t: 12.4, thumb: '' }] } }
export async function videoPick() { return { picks: {} } }

// 风格库：页面回归只用渲染和点击，后台任务用不到
export const addCreator = stub
export const updateCreator = stub
export const deleteCreator = stub
export const addCreatorVideo = stub
export const deleteCreatorVideo = stub
export async function creatorVideoFromSource(payload) {
  ;(globalThis.__creatorCalls ??= []).push({ fn: 'creatorVideoFromSource', ...payload })
  return { videoId: 'cv_from_source', state: snapshot.state }
}
export async function analyzeCreatorVideo(id, options = {}) {
  ;(globalThis.__creatorCalls ??= []).push({ fn: 'analyzeCreatorVideo', id, ...options })
  return { started: true, state: snapshot.state }
}
export const retryCreatorVideoClip = stub
export const openCreatorVideoReport = stub
export const matchCreatorInspirations = stub
export const unlinkCreatorInspiration = stub
export async function fetchCreatorVideo(id) {
  return { video: snapshot.state.creatorVideos.find(video => video.id === id) ?? null, live: { clip: false, analysis: false } }
}
