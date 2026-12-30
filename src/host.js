// dsh-media-desk host 半片：/media-desk/* 接口、文件服务和模型调用。
import { createReadStream, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assistantModelOverride, callModel, chatPrompts, cleanVoiceScript, defaultSelection, extractJson, modelInfo, modelStatus, pickEffort, resetModelRouteCache, resolveDraftRoute, setAssistantModel, voiceScriptPrompts } from './ai.js'
import { defaultExportDir, resolveExportDir, saveProduction } from './export.js'
import { harvest, harvestText } from './harvest.js'
import { generateImage } from './images.js'
import { generateToolImage, imageTool } from './image-tool.js'
import { localIntent } from './intents.js'
import { computeInsights, exportSkill, proposeRules } from './learn.js'
import { createMonidRunner, fetchAccount, importPosts, monidStatus, postsToMaterial, resolveAccount, saveCovers } from './monid.js'
import { buildClip, platformOf, refreshCookies } from './clip.js'
import { transcribe } from './asr.js'
import { ocrFiles } from './ocr.js'
import { analyzePrompts, ensureCustomTags, fallbackInsight, normalizeInsight, socialTagsOf } from './insight.js'
import { attachSources, buildQueries, collectSources } from './research.js'
import { draftOf, normalizeQuotes, pickCandidates, referencePrompts } from './reference.js'
import { LAYOUT_DEFAULTS, LAYOUT_META, normalizeClipGrid } from './layout.js'
import { applyParagraphRewrite, applyRewritePrompt, bestParagraphFor, composeDraft, digestOf, draftPrompt, draftRepairPrompt, draftSourcesOf, normalizeMarks, normalizeParagraph, overwriteDraft, paragraphBounds, sectionOf, tagNamesOf } from './draft.js'
import { autolinkPrompt, candidateSegments, normalizeMatch } from './autolink.js'
import { applyOps, newId } from './ops.js'
import { boardOf, legacyPostPatch } from './pools.js'
import { buildVideoPlan, sameVideoPlan } from './video-card.js'
import { createMediaToken } from './media-token.js'
import { ChatCutClient } from './chatcut.js'
import { agyBinary, agyDraft, agyModels, agySignedIn, resetAgyStatusCache } from './agy.js'
import { DEFAULT_GEMINI_BASE, geminiDraft, resetGeminiHealth } from './gemini.js'
import { detectSceneCuts, extractFrame } from './scenes.js'
import { buildVideoChatCut, exportProject } from './video-build.js'
import { applyAgPatches, buildHandoffPayload, normalizeVisualAsset, readPendingAgManifests, writeHandoff } from './ag-bridge.js'
import { patchRecord, recordFor } from './segment-visual.js'
import { channelContextBlock, normalizePersona } from './persona.js'
import { postFolderOf, writeDraftHandoff } from './antigravity.js'
import { AG_IMPORT_MAX_BYTES, listAgMarkdownFiles, parseStoryboardMarkdown, parseVideoScriptMarkdown, pickAutoImportFiles, readAgGuide, resolveInsideDirs } from './ag-import.js'
import { normalizePolishResult, polishPrompts } from './polish.js'
import { cardGenPrompts, findExistingFilmItem, formatSection, normalizeFilmSpecs, resolveClipSource } from './film-fetch.js'
import { fallbackMatchShots, hasVisualIndex, indexVideoScenes, matchShotsPrompts, normalizeShotMatches, visionConfig } from './visual-index.js'
import { applyRevision, Producer } from './produce.js'
import { extractReviewFrames } from './review-frames.js'
import { captionSpecPending } from './caption-spec.js'
import { publicSettings, Settings, imageReady } from './settings.js'
import { normalizeStyle, referenceExcerpt, stylePrompts } from './style.js'
import { creatorInsightPrompts, extractReaBreakdown, linkKey, normalizeCreatorInsights, parseLink, platformLabel as creatorPlatformLabel, sameCreator } from './creator.js'
import { reaBinary, runReaDecompose } from './rea.js'
import { extractUrl, unwrapXhsLoginUrl } from './url.js'
import { fetchCreatorProfile, resolveSharedLink } from './creator-profile.js'
import { itemSourceUrl, reconcileCreatorMatches, unlinkCreatorInspiration } from './creator-match.js'
import { resolveSourceKey } from './source.js'
import { dshHome, Store } from './store.js'
import {
  findVoiceParagraph, joinWholeText, mergeVoice, normalizeVoiceScript, probeAudioDuration, qwenSynthesize, splitVoiceScript,
  stripVoiceTags, sweepVoiceFiles, VOICE_SEED, VOICE_WHOLE_MAX, voiceFileName, voiceHash, voiceModelDir, voicePlan, voicePython,
  voiceBuildReadiness, voiceMarks, voiceScriptForStore, voiceStatus, VoiceWorker, QWEN_TTS_MODEL, QWEN_TTS_VOICE,
} from './voice.js'
import { postChatTurn } from './post-chat.js'
import { lastQuestion } from './threads.js'
import { currentLang, platformName, tr, withLang } from './i18n.js'
import { localizeSamples, samplesNeedLocale } from './seed.js'
import { createVersionCheck } from './version.js'
import { buildShareMarkdown, cleanupShares, createShare, readShare, shareClientPayload, shareExpired, sharePathInfo } from './share.js'

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const MAX_JSON = 4_000_000
const MAX_UPLOAD = 250_000_000
// 桌面端页面用 ?t= 令牌直接取媒体文件（相对地址会被 dsh-app:// 转发成不可拖动的流）
export const mediaToken = createMediaToken()

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' }
// 上传只收图片和视频：音频（.mp3/.wav）是口播功能自己产生的，不让用户上传，免得 kind 判错
const UPLOAD_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'])
const UPLOAD_EXT = Object.fromEntries(Object.entries(MIME).filter(([, type]) => UPLOAD_MIME.has(type)).map(([ext, type]) => [type, ext]))

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readBuffer(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error(tr('内容太大')), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const raw = await readBuffer(req, MAX_JSON)
  if (!raw.length) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error(tr('请求不是有效的 JSON')), { status: 400 })
  }
}

/** 模型列表下发的角标（如 DeepSeek 的 1214）按当前界面语言取文案。 */
function modelBadgeText(badge) {
  const text = badge?.text
  if (typeof text === 'string') return text
  if (text && typeof text === 'object') {
    const value = text[currentLang()] ?? text.en ?? Object.values(text).find(row => typeof row === 'string')
    return typeof value === 'string' ? value : ''
  }
  return ''
}

/** 支持 Range，视频才能正常拖动和循环。 */
async function sendFile(req, res, file) {
  const type = MIME[extname(file).toLowerCase()]
  if (!type) return json(res, 404, { error: tr('不支持的文件类型') })
  let info
  try {
    info = await stat(file)
  } catch {
    return json(res, 404, { error: tr('文件不存在') })
  }
  res.setHeader('content-type', type)
  res.setHeader('accept-ranges', 'bytes')
  // 音频会被就地修（wav 头、重新合成），别让浏览器缓存一小时
  const audioFile = ['.wav', '.mp3', '.m4a'].includes(extname(file).toLowerCase())
  res.setHeader('cache-control', audioFile ? 'private, no-cache' : 'private, max-age=3600')
  res.setHeader('x-content-type-options', 'nosniff')
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1
    if (start >= info.size || start > end) {
      res.statusCode = 416
      res.setHeader('content-range', `bytes */${info.size}`)
      return res.end()
    }
    res.statusCode = 206
    res.setHeader('content-range', `bytes ${start}-${end}/${info.size}`)
    res.setHeader('content-length', end - start + 1)
    return createReadStream(file, { start, end }).pipe(res)
  }
  res.statusCode = 200
  res.setHeader('content-length', info.size)
  if (req.method === 'HEAD') return res.end()
  return createReadStream(file).pipe(res)
}

function engineLabel(ctx) {
  const info = modelInfo(ctx)
  return info ? info.label : null
}

/** 同一次故障只提醒一次，用人话说。原始错误放在模型状态的提示里。 */
function outageNotice(ctx, wasDown, fallback) {
  if (wasDown) return null
  return modelInfo(ctx) ? tr('模型暂时用不了，{fallback}。可以到设置里检查账号或密钥。', { fallback }) : tr('当前没有连接模型，{fallback}。', { fallback })
}

/** 解析失败时的兜底：从半截 JSON 里尽量抠出 reply，抠不出来就说人话，不把 JSON 原文丢给用户。 */
function replyFromText(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return tr('我没有听懂，可以换个说法吗？')
  const match = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(raw)
  if (match) {
    let value = match[1]
    try {
      value = JSON.parse(`"${value}"`)
    } catch {}
    if (value.trim()) return value.trim().slice(0, 1200)
  }
  if (/^\s*[{[]/.test(raw)) return tr('模型这次没按格式回话，可以再说一次。')
  return raw.slice(0, 1200)
}

async function chatTurn(ctx, store, desk, body) {
  const message = String(body.message || '').trim()
  if (!message) throw Object.assign(new Error(tr('消息为空')), { status: 400 })
  if (body.postId) {
    // 帖子内的一次讨论：每次点开一段就是一个会话，上下文只带这个会话自己的历史
    return postChatTurn(ctx, store, {
      postId: String(body.postId),
      message,
      threadId: typeof body.threadId === 'string' ? body.threadId : undefined,
      section: body.section && typeof body.section === 'object' ? body.section : null,
      selection: body.selection || null,
    })
  }
  const focusId = typeof body.focusId === 'string' ? body.focusId : undefined
  const state = await store.read()
  const snapshot = JSON.parse(JSON.stringify(state))
  let plan
  let engine = 'local'
  let notice = null
  const wasDown = modelStatus.ok === false
  try {
    const history = snapshot.chat.filter(row => (row.itemId ?? null) === (focusId ?? null))
    const { system, user } = chatPrompts(snapshot, message, { focusId, history })
    const editing = snapshot.items.find(row => row.id === focusId)?.production?.status === 'done'
    const { text, model } = await callModel(ctx, { system, user, maxTokens: editing ? 8000 : 2000, light: true, signal: AbortSignal.timeout(editing ? 240_000 : 90_000) })
    engine = model
    try {
      plan = extractJson(text)
      if (typeof plan.reply !== 'string') plan.reply = tr('处理好了。')
    } catch {
      // 模型没按格式回话时，至少把 reply 抠出来给用户看，不要把 JSON 原文丢到气泡里
      plan = { reply: replyFromText(text), ops: [] }
    }
  } catch {
    notice = outageNotice(ctx, wasDown, tr('先用本地规则处理'))
    plan = localIntent(snapshot, message, { focusId })
  }
  const settings = await desk.settings.read()
  const canDraw = desk.producer.ready(settings)
  // 只把真正改了数据的那一步放进撤销；问一句话不占撤销位
  const changed = await store.mutate(tr('对话：{text}', { text: message.slice(0, 18) }), (draft) => {
    const target = focusId ? draft.items.find(row => row.id === focusId) : null
    const production = target?.production?.status === 'done' ? target.production : null
    // 本地规则只会改灵感标题；有成稿时要改的是成稿标题
    const ops = (Array.isArray(plan.ops) ? plan.ops : []).map((op) => {
      if (production && op?.op === 'update_item' && op.id === focusId && typeof op.title === 'string') return { op: 'update_production', id: focusId, title: op.title }
      return op
    })
    const { receipts, errors } = applyOps(draft, ops)
    let targets = []
    if (production && plan.revise) {
      // 没接生图时，图不会重画，回执要说实话
      const revision = applyRevision(production, plan.revise, { canDraw })
      receipts.push(...revision.receipts.map(text => ({ text })))
      errors.push(...revision.errors)
      targets = canDraw ? revision.targets : []
    }
    return { receipts, errors, targets, done: Boolean(production) }
  })
  const result = await store.mutate('对话记录', (draft) => {
    const { receipts, errors, targets, done } = changed
    const at = new Date().toISOString()
    const itemId = focusId ?? undefined
    // 已经做好的成稿不会因为一句话被整篇重做，要重做请点「重新成稿」
    const actions = (Array.isArray(plan.actions) ? plan.actions : [])
      .filter(a => a && ['produce', 'open', 'nav'].includes(a.type))
      .filter(a => !(a.type === 'produce' && (done && a.id === focusId || draft.items.find(row => row.id === a.id)?.production?.status === 'done')))
    draft.chat.push({ id: newId('c'), at, role: 'user', text: message, itemId })
    const answer = { id: newId('c'), at, role: 'assistant', text: plan.reply, receipts, errors, engine, notice, undoable: receipts.length > 0, itemId }
    draft.chat.push(answer)
    draft.chat = draft.chat.slice(-300)
    return { answer, actions, targets, state: draft, modelOk: modelStatus.ok, modelError: modelStatus.error }
  }, { undoable: false })
  if (canDraw) {
    await Promise.all(result.targets.map(target => desk.producer.regenerate(focusId, target).catch(() => {})))
    return { ...result, state: await store.read() }
  }
  return result
}

async function extractStyle(ctx, store, body) {
  const urls = (Array.isArray(body.urls) ? body.urls : []).map(row => String(row).trim()).filter(Boolean).slice(0, 5)
  const parts = [String(body.text ?? '').trim()].filter(Boolean)
  const failures = []
  for (const url of urls) {
    try {
      const page = await harvestText(url)
      if (page.text.length >= 80) parts.push(`${page.title ?? ''}\n${page.text}`)
      else failures.push(tr('{url}：页面上几乎没有文字，可能需要登录', { url }))
    } catch (err) {
      failures.push(tr('{url}：{error}', { url, error: err.message }))
    }
  }
  const material = parts.join('\n\n---\n\n')
  if (material.length < 80) {
    throw Object.assign(new Error(failures.length ? tr('抓不到内容。{reason}。可以把内容直接贴进来。', { reason: failures[0] }) : tr('内容太少了，至少贴一段完整的文字')), { status: 400 })
  }
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : ''
  const source = urls.length && parts.length === urls.length ? tr('链接') : urls.length ? tr('内容和链接') : tr('内容')
  return styleFromMaterial(ctx, store, { material, name, source, sourceUrls: urls, failures })
}

/** 提炼一张风格卡并设为当前风格。同一个账号再抓一次时更新原来那张。 */
async function styleFromMaterial(ctx, store, { material, name, source, sourceUrls = [], failures = [], accountKey = null }) {
  let style
  try {
    const { system, user } = stylePrompts(material, name)
    const { text } = await callModel(ctx, { system, user, maxTokens: 1500, light: true, signal: AbortSignal.timeout(120_000) })
    style = normalizeStyle(extractJson(text), name)
  } catch (err) {
    throw Object.assign(new Error(tr('提炼风格需要文字模型：{error}', { error: err.message })), { status: 502 })
  }
  return store.mutate(tr('提炼风格「{name}」', { name: style.name }), (draft) => {
    const existing = accountKey ? (draft.styles ?? []).find(row => row.accountKey === accountKey) : null
    const id = existing?.id ?? newId('st')
    const row = { id, ...style, reference: referenceExcerpt(material), source, sourceUrls, ...(accountKey ? { accountKey } : {}), createdAt: existing?.createdAt ?? new Date().toISOString() }
    draft.styles = existing ? draft.styles.map(entry => (entry.id === id ? row : entry)) : [row, ...(draft.styles ?? [])]
    draft.activeStyleId = id
    return { id, failures, state: draft }
  })
}

/** 导入用户自己的账号。钱花在 Monid 上，所以先把内容存好，提炼失败也不会白花。 */
async function importAccountRoute(ctx, store, desk, body) {
  if (desk.importing) throw Object.assign(new Error(tr('上一个账号还在导入，等它结束再试')), { status: 409 })
  desk.importing = true
  try {
    const account = await resolveAccount(body.text)
    const { posts, profile, cost } = await fetchAccount(account, desk.monid)
    const covers = await saveCovers(posts, account.platform, await store.read(), store.filesDir)
    const added = await store.mutate(tr('导入{platform}账号', { platform: platformName(account.platform) }), draft => importPosts(draft, { account, profile, posts, covers }).added)
    const nickname = profile.nickname || platformName(account.platform)
    let styleError = null
    const material = postsToMaterial(posts)
    if (material.length >= 80) {
      try {
        await styleFromMaterial(ctx, store, { material, name: nickname, source: tr('{platform}账号', { platform: platformName(account.platform) }), sourceUrls: [account.url], accountKey: `${account.platform}:${account.id}` })
      } catch (err) {
        styleError = err.message
      }
    } else {
      styleError = tr('这个账号的文字太少，提炼不出风格')
    }
    return { platform: account.platform, nickname, count: posts.length, added, cost, styleName: styleError ? null : nickname, styleError, state: await store.read() }
  } finally {
    desk.importing = false
  }
}

/**
 * 链接预览要保存的字段。
 * 小红书 App 分享直链的桌面预览请求会被 302 到登录页：登录页的标题和图标不能当成原帖数据，
 * 原链接也必须保住（登录页的 redirectPath 里才有原帖地址）。
 * @param {string} url - 交给 harvest 的链接。
 * @param {object} info - harvest 返回的预览。
 * @returns {{url: string, title: string, description: string, image: string|null, siteName: string}}
 */
export function previewAfterHarvest(url, info) {
  if (unwrapXhsLoginUrl(info?.url)) {
    return { url, title: '', description: '', image: null, siteName: info?.siteName || '' }
  }
  return {
    url: info?.url || url,
    title: info?.title || '',
    description: info?.description || '',
    image: info?.image || null,
    siteName: info?.siteName || '',
  }
}

async function addFromUrl(ctx, store, desk, body) {
  const input = String(body.url || '').trim()
  const found = extractUrl(input) || input
  const url = unwrapXhsLoginUrl(found) || found
  if (!/^https?:\/\//i.test(url)) throw Object.assign(new Error(tr('没找到链接，请贴一条链接或包含链接的分享文案')), { status: 400 })
  const info = await harvest(url)
  const preview = previewAfterHarvest(url, info)
  const op = {
    op: 'add_item', kind: 'web', title: body.title || preview.title || preview.url, body: body.note || preview.description || '', url: preview.url, source: preview.siteName, tags: Array.isArray(body.tags) ? body.tags : [],
    media: preview.image ? { src: preview.image } : null,
    // 收藏时就说清楚放哪个池：片源不跑转录和拆解
    ...(Array.isArray(body.pools) ? { pools: body.pools } : {}),
  }
  const result = await store.mutate(tr('收藏《{title}》', { title: op.title.slice(0, 12) }), (draft) => {
    const { receipts, errors } = applyOps(draft, [op])
    return { receipts, errors, id: receipts[0]?.target, state: draft }
  })
  // 收藏完顺手把原内容剪进来，失败不影响收藏本身
  if (result.id) startClip(ctx, store, desk, result.id).catch(() => {})
  return result
}

/**
 * 灵感分析：这条素材值什么、能挂到哪些已有灵感、能长成什么新选题，顺便归类。
 * 模型失败时退回关键词匹配，至少把标签打上。
 */
async function analyzeItem(ctx, store, desk, id, limit = 5, { force = false } = {}) {
  if (!id) throw Object.assign(new Error(tr('缺少条目')), { status: 400 })
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const recent = item.insight?.at ? Date.now() - Date.parse(item.insight.at) : Infinity
  if (!force && item.insight && recent < 180_000) return { insight: item.insight, state }
  if (!(state.customTags ?? []).length) {
    await store.mutate(tr('初始化自定义标签'), (draft) => (ensureCustomTags(draft), draft), { undoable: false })
  }
  const fresh = await store.read()
  const target = fresh.items.find(row => row.id === id)
  // 先联网找素材，再把结果交给模型做拆解（不是拿用户自己的帖子关联）
  const web = ctx.get('web')
  const queries = buildQueries(target, socialTagsOf(target))
  const sources = await collectSources(web, queries, {
    llmProvider: defaultSelection(ctx)?.provider,
    maxResults: 6,
    limit: 12,
    signal: AbortSignal.timeout(60_000),
  }).catch(() => [])
  let parsed = null
  let model = ''
  try {
    const { system, user } = analyzePrompts(target, fresh, limit, sources)
    const result = await callModel(ctx, { system, user, maxTokens: 1400, light: true, signal: AbortSignal.timeout(120_000) })
    model = result.model
    parsed = extractJson(result.text)
  } catch {
    parsed = null
  }
  const base = parsed ? normalizeInsight(parsed, fresh, target) : fallbackInsight(fresh, target)
  const cited = attachSources(base.knowledge, sources)
  const insight = {
    ...base,
    knowledge: cited.knowledge,
    sources: cited.sources,
    count: limit,
    queries,
    at: new Date().toISOString(),
    model,
    via: parsed ? 'model' : 'fallback',
  }
  const updated = await store.mutate(tr('灵感分析'), (draft) => {
    const row = draft.items.find(entry => entry.id === id)
    if (row) {
      row.insight = insight
      row.customTags = insight.tagIds
    }
    return draft
  }, { undoable: false })
  return { insight, state: updated }
}

/**
 * 图片素材补 OCR：本地文件直读，云端图片先下载，识别结果存进 clip.ocr。
 */
async function ocrItem(store, id) {
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const images = (item.clip?.images ?? []).slice(0, 9)
  if (!images.length) throw Object.assign(new Error(tr('这条没有图片')), { status: 400 })
  const dir = await mkdtemp(join(tmpdir(), 'desk-ocr-'))
  try {
    const files = []
    for (const [index, image] of images.entries()) {
      const src = String(image?.src || '')
      if (!src) continue
      if (src.startsWith('media-desk/files/')) {
        files.push(join(store.filesDir, src.slice('media-desk/files/'.length)))
        continue
      }
      const res = await fetch(src)
      if (!res.ok) continue
      const file = join(dir, `img-${index}.jpg`)
      await writeFile(file, Buffer.from(await res.arrayBuffer()))
      files.push(file)
    }
    if (!files.length) throw Object.assign(new Error(tr('图片下载失败')), { status: 502 })
    const result = await ocrFiles(files)
    const ocr = { text: result.text, engine: 'vision', images: result.items.length, at: new Date().toISOString() }
    await store.mutate(tr('识别图片文字'), (draft) => {
      const row = draft.items.find(entry => entry.id === id)
      if (row) row.clip = { ...row.clip, ocr }
      return draft
    }, { undoable: false })
    return { ocr, state: await store.read() }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 应用改写：以段落为单位重写，保证应用后这一段完整、连贯。
 * 返回新的整段文本和它在草稿里的区间。
 */
async function applyRewriteTurn(ctx, store, desk, { postId, start, end, selected, replacement, threadId }) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const draft = String(post.draft || '')
  // 没有选区时按改写文本找最像的段落，避免「点了没反应」
  let from = Number(start)
  let to = Number(end)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    const guess = bestParagraphFor(draft, replacement)
    from = guess ? guess.start : 0
    to = guess ? guess.end : 0
  }
  const bounds = paragraphBounds(draft, from, to)
  const prevBounds = paragraphBounds(draft, Math.max(0, bounds.start - 1), Math.max(0, bounds.start - 1))
  const nextBounds = paragraphBounds(draft, Math.min(draft.length, bounds.end + 1), Math.min(draft.length, bounds.end + 1))
  let paragraph = bounds.text
  let model = ''
  try {
    const { system, user } = applyRewritePrompt({
      paragraph: bounds.text,
      selected: String(selected || '').slice(0, 600),
      replacement: String(replacement || '').slice(0, 1200),
      prev: prevBounds.text.slice(0, 400),
      next: nextBounds.text.slice(0, 400),
      channelContext: channelContextBlock(state, post),
    })
    const result = await callModel(ctx, { system, user, maxTokens: 1600, light: false, signal: AbortSignal.timeout(120_000) })
    model = result.model
    const rewritten = normalizeParagraph(extractJson(result.text))
    if (rewritten) paragraph = rewritten
  } catch {
    // 模型失败时退回「只替换选中的句子」，至少不阻断
    paragraph = draft.slice(bounds.start, from) + String(replacement || '') + draft.slice(to, bounds.end)
  }
  // 这一段的身份：改写之后那一段就是新的一段，标记上留的是改写前的 sectionId
  const section = sectionOf(draft, bounds.start, bounds.end)
  // 一次性落库：替换段落、重定位引用/AI 标记、追加这次讨论的标记
  const now = new Date().toISOString()
  const nextState = await store.mutate(tr('应用改写'), (postState) => {
    const row = (postState.posts ?? []).find(entry => entry.id === postId)
    if (!row) return postState
    const question = lastQuestion(row, threadId)
    const applied = applyParagraphRewrite({
      draft,
      citations: row.citations ?? [],
      aiMarks: row.aiMarks ?? [],
      start: bounds.start,
      end: bounds.end,
      paragraph,
      at: now,
      question,
      answer: String(replacement || ''),
      sectionId: section.id,
      threadId,
    })
    row.draft = applied.draft
    row.citations = applied.citations
    row.aiMarks = applied.aiMarks
    row.updatedAt = now
    return postState
  })
  return {
    paragraph,
    start: bounds.start,
    end: bounds.end,
    model,
    post: (nextState.posts ?? []).find(row => row.id === postId),
    state: nextState,
  }
}

/**
 * 自动关联：把选中的草稿句子和一条灵感的逐字稿交给模型判断能不能引。
 * 返回片段编号、理由；判断不成立时返回 match: null。
 */
async function autolinkItem(ctx, store, desk, postId, itemId, quote) {
  const text = String(quote || '').trim()
  if (text.length < 2) throw Object.assign(new Error(tr('先选中一句草稿')), { status: 400 })
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  const item = state.items.find(row => row.id === itemId)
  if (!post || !item) throw Object.assign(new Error(tr('找不到帖子或素材')), { status: 404 })
  if (!(post.inspirationIds ?? []).includes(itemId)) throw Object.assign(new Error(tr('这条灵感还没关联到这个帖子')), { status: 400 })
  const segments = candidateSegments(item)
  if (!segments.length) return { match: null, reason: tr('这条素材没有可引用的内容') }
  let parsed = null
  try {
    const { system, user } = autolinkPrompt(text, item, segments)
    const result = await callModel(ctx, { system, user, maxTokens: 500, light: true, signal: AbortSignal.timeout(60_000) })
    parsed = extractJson(result.text)
  } catch {
    parsed = null
  }
  return { match: parsed ? normalizeMatch(parsed, segments) : null }
}

/**
 * 生成初稿：把关联的灵感压成摘要交给模型，产出带出处的可编辑初稿。
 * 出处换算成正文的字符区间，前端负责高亮和悬停溯源。
 */
/**
 * 口播稿：用当前这篇成稿生成 ChatTTS 脚本，存在帖子上。
 * @param {object} ctx - Cordis 上下文。
 * @param {object} store - 状态存储。
 * @param {string} id - 帖子 id。
 * @returns {Promise<{post: object, script: object}>} 更新后的帖子。
 */
async function generateVoiceScript(ctx, store, settings, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!String(post.draft || '').trim()) throw Object.assign(new Error(tr('先写点正文，再生成口播稿')), { status: 400 })
  const { system, user } = voiceScriptPrompts(post, channelContextBlock(state, post, { includeFootage: false }))
  const result = await callModel(ctx, { system, user, maxTokens: 3000, light: true, signal: AbortSignal.timeout(180_000) })
  const text = cleanVoiceScript(result.text)
  if (!text) throw Object.assign(new Error(tr('模型没有返回口播稿，请重试')), { status: 502 })
  const now = new Date().toISOString()
  const seed = voiceConf(settings).seed
  // 重写口播稿时，句子没变的段继续用原来的音频，别让人白等一遍
  const backend = voiceConf(settings).backend
  const before = normalizeVoiceScript((state.posts ?? []).find(row => row.id === id)?.voiceScript, seed, voiceVariant(voiceConf(settings)))
  const reusable = new Map()
  for (const section of before?.sections ?? []) {
    for (const paragraph of section.paragraphs) if (paragraph.audio) reusable.set(paragraph.hash, paragraph.audio)
  }
  const parsed = splitVoiceScript(text)
  for (const section of parsed.sections) {
    for (const paragraph of section.paragraphs) {
      const hash = voiceHash(paragraph.text, seed)
      if (reusable.has(hash)) paragraph.audio = reusable.get(hash)
    }
  }
  const next = await store.mutate(tr('生成口播稿'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === id)
    if (row) row.voiceScript = voiceScriptForStore({ at: now, model: result.model, seed, sections: parsed.sections })
    return draft
  })
  const updated = (next.posts ?? []).find(row => row.id === id)
  return { post: updated, script: normalizeVoiceScript(updated?.voiceScript, seed, voiceVariant(voiceConf(settings))) }
}

/**
 * 初稿交给谁：先看设置里的偏好，再看 Harness 里接没接 Gemini，最后看本机 Gemini App。
 * @param {object} ctx - Cordis 上下文。
 * @param {{draft?: {backend?: string, provider?: string, model?: string, localModel?: string, effort?: string}}} settings - 工作台设置。
 * @returns {Promise<object|null>} {kind:'harness'|'agy', ...}；都没有就是 null（回落到助手模型）。
 */
async function resolveDraftBackend(ctx, settings) {
  const draft = settings?.draft ?? {}
  const mode = ['auto', 'harness', 'local', 'gemini'].includes(draft.backend) ? draft.backend : 'auto'
  // 1) Harness 里已经接好的 Gemini 路由（官方提供方 / 中转都算）
  if (mode === 'auto' || mode === 'harness') {
    const route = await resolveDraftRoute(ctx, settings)
    if (route) return { kind: 'harness', ...route }
  }
  // 2) 本机 Antigravity / Gemini App（agy CLI，已登录时走个人 Google AI Pro 订阅配额，优先于免费 AI Studio Key）
  if ((mode === 'auto' || mode === 'local') && agyBinary()) {
    if (await agySignedIn()) {
      const model = String(draft.localModel || '').trim()
      return {
        kind: 'agy',
        provider: 'gemini-app',
        model,
        label: model ? `${tr('本机 Antigravity')} · ${model}` : tr('本机 Antigravity'),
        effort: String(draft.effort || 'max'),
        source: 'local',
      }
    }
  }
  // 3) 插件里直连的 Gemini API Key（AI Studio）
  const gemini = draft.gemini ?? {}
  if ((mode === 'auto' || mode === 'gemini') && String(gemini.apiKey || '').trim()) {
    const model = String(gemini.model || '').trim()
    return {
      kind: 'gemini',
      provider: 'gemini',
      model,
      label: model ? `Gemini · ${model}` : tr('Gemini（自动挑档）'),
      effort: String(draft.effort || 'max'),
      source: 'gemini',
      apiKey: String(gemini.apiKey).trim(),
      baseUrl: String(gemini.baseUrl || '').trim() || DEFAULT_GEMINI_BASE,
    }
  }
  return null
}

/** 按后端发一次请求：Harness 路由走 llm 服务，本机 Gemini 走 agy 命令行。 */
async function draftAsk(ctx, backend, { system, user, signal, maxTokens = 12_000 }) {
  if (backend?.kind === 'agy') {
    const { text } = await agyDraft({ system, user, model: backend.model, effort: backend.effort, timeoutMs: 240_000, signal })
    return { text, model: backend.label, provider: 'gemini-app', modelId: backend.model || 'gemini-app', effort: backend.effort }
  }
  if (backend?.kind === 'gemini') {
    const { text, model } = await geminiDraft({
      apiKey: backend.apiKey,
      baseUrl: backend.baseUrl,
      pinned: backend.model,
      system,
      user,
      thinking: backend.effort || 'max',
      maxTokens: 16_000,
      signal,
    })
    return { text, model, provider: 'gemini', modelId: model, effort: backend.effort || 'max' }
  }
  return callModel(ctx, { system, user, maxTokens, light: false, signal, route: backend ?? undefined, effort: backend?.effort })
}

/**
 * 初稿必须是 JSON：模型偶尔写成散文，或者思考把输出预算吃光。
 * 先照原题要 JSON；拿不到就把已经写出来的内容整理成 JSON；再拿不到才重试一次原题。
 * @param {object} ctx - Cordis 上下文。
 * @param {{system: string, user: string, backend: object|null, signal: AbortSignal}} request - 提示词与后端。
 * @returns {Promise<{parsed: object, result: object}>} 解析好的 JSON 和这次真正生效的模型调用。
 */
async function draftJsonCall(ctx, { system, user, backend, signal }) {
  const tail = '\n\n只输出 JSON 对象本身：第一个字符是 {，最后一个字符是 }；不要代码块、不要解释。'
  const first = await draftAsk(ctx, backend, { system, user: `${user}${tail}`, signal })
  try {
    return { parsed: extractJson(first.text), result: first }
  } catch {}
  const raw = String(first.text ?? '').trim()
  // 已经写出来的正文别浪费：只让模型整理格式，不重写内容
  if (raw) {
    try {
      const repair = draftRepairPrompt(raw)
      const second = await draftAsk(ctx, backend, { ...repair, signal, maxTokens: 9_000 })
      return { parsed: extractJson(second.text), result: second }
    } catch {}
  }
  const retry = await draftAsk(ctx, backend, { system, user: `${user}${tail}`, signal })
  try {
    return { parsed: extractJson(retry.text), result: retry }
  } catch {
    throw Object.assign(new Error(tr('模型没有按 JSON 回话（{model}），已经重试过一次', { model: retry.model || first.model })), { status: 502 })
  }
}

async function generateDraft(ctx, store, desk, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  // 参考清单就是写作用的范围；片源在另一个列表里，不会混进来
  const refs = (post.inspirationIds ?? []).map(refId => state.items.find(item => item.id === refId)).filter(Boolean)
  if (!refs.length) throw Object.assign(new Error(tr('先关联至少一条参考素材，再生成初稿')), { status: 400 })
  // 初稿把每条素材的逐字稿、原话/原帖、图片文字、拆解一起交给模型
  // 初稿要读全：正文、图片文字、逐字稿和拆解都尽量不截断（文章类常常 8k+ 字）
  const materials = refs.map(item => digestOf(item, 400, tagNamesOf(item, state), { body: 8000, clip: 30_000, ocr: 16_000, segment: 600 }))
  const settings = await desk.settings.read()
  // 初稿默认交给 Gemini（Harness 里接的优先，其次是本机 Gemini App），思考开到最大；
  // 两边都没有才回落到助手模型
  const backend = await resolveDraftBackend(ctx, settings)
  if (!backend && settings.draft?.backend === 'local') {
    throw Object.assign(new Error(agyBinary()
      ? tr('本机 Gemini App 还没登录：先在终端运行一次 agy login，再点生成初稿')
      : tr('没找到 Gemini App 自带的命令行工具（agy）')), { status: 502 })
  }
  let parsed = null
  let model = ''
  let modelId = ''
  let effortUsed = ''
  let promptChars = 0
  try {
    const { system, user } = draftPrompt(post, materials, channelContextBlock(state, post))
    promptChars = user.length
    const answer = await draftJsonCall(ctx, { system, user, backend, signal: AbortSignal.timeout(300_000) })
    parsed = answer.parsed
    model = answer.result.model
    modelId = answer.result.modelId || ''
    effortUsed = answer.result.effort || ''
  } catch (err) {
    throw Object.assign(new Error(tr('生成失败：{error}', { error: err.message })), { status: 502 })
  }
  const composed = composeDraft(parsed, materials)
  if (!composed.text) throw Object.assign(new Error(tr('模型没有返回正文，请重试')), { status: 502 })
  const now = new Date().toISOString()
  const sources = draftSourcesOf(materials, { promptChars, model, provider: backend?.provider ?? '', modelId, effort: effortUsed, at: now })
  const next = await store.mutate(tr('生成初稿'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === id)
    if (!row) return draft
    // 整篇换掉：锚在旧正文上的 AI 标记、标注和分节讨论不跟着留
    Object.assign(row, overwriteDraft(row, composed, { at: now, model }))
    // 这次生成到底用了哪些材料，留在帖子上，界面上能核对
    row.draftSources = sources
    return draft
  })
  return {
    post: (next.posts ?? []).find(row => row.id === id),
    state: next,
    model,
    effort: effortUsed,
    route: backend ? { backend: backend.kind, provider: backend.provider, model: modelId || backend.model, label: backend.label, source: backend.source } : null,
  }
}

/**
 * 把初稿任务导出给本机 Antigravity：写一份 Prompt + 一份素材背景到这篇的文件夹，并把 Prompt 返回给前端复制。
 */
async function exportDraftHandoff(store, desk, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const refs = (post.inspirationIds ?? []).map(refId => state.items.find(item => item.id === refId)).filter(Boolean)
  if (!refs.length) throw Object.assign(new Error(tr('先关联至少一条参考素材，再生成初稿')), { status: 400 })
  const materials = refs.map(item => digestOf(item, 400, tagNamesOf(item, state), { body: 8000, clip: 30_000, ocr: 16_000, segment: 600 }))
  const settings = await desk.settings.read()
  const out = await writeDraftHandoff({
    exportDir: resolveExportDir(settings.exportDir),
    post,
    materials,
    channelContext: channelContextBlock(state, post, { includeFootage: false }),
  })
  // 把这次导出的目录记在帖子上：之后导入成果（哪怕标题变了）仍能直接找到同一批 Markdown
  const at = new Date().toISOString()
  await store.mutate(tr('导出给 Antigravity'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === id)
    if (row) {
      row.agHandoff = {
        ...(row.agHandoff ?? {}),
        dir: out.dir,
        promptPath: out.promptPath,
        backgroundPath: out.backgroundPath,
        draftPath: out.draftPath,
        storyboardPath: out.storyboardPath,
        at,
      }
    }
    return draft
  }, { undoable: false })
  return out
}

/** 导入时要找的导出目录：上次导出记住的目录（改过标题也还在），再加当前标题对应的目录。 */
function agImportDirs(settings, post) {
  const dirs = []
  if (post?.agHandoff?.dir) dirs.push(String(post.agHandoff.dir))
  const current = postFolderOf(resolveExportDir(settings.exportDir), post?.title)
  if (current) dirs.push(current)
  return [...new Set(dirs)]
}

/** 列出这篇帖子导出目录里的 Markdown 成果，供「导入 AntiGravity 成果」面板直接点选。 */
async function listDraftImports(store, desk, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const settings = await desk.settings.read()
  const dirs = agImportDirs(settings, post)
  const files = await listAgMarkdownFiles({ dirs })
  return { dir: dirs[0] ?? '', dirs, files }
}

/** 读待导入的 Markdown：优先前端选的本机文件（text），否则从这篇的导出目录读。 */
async function readDraftImport(store, desk, post, body) {
  if (typeof body?.text === 'string') {
    if (Buffer.byteLength(body.text, 'utf8') > AG_IMPORT_MAX_BYTES) {
      throw Object.assign(new Error(tr('Markdown 文件太大，最多 2MB')), { status: 413 })
    }
    if (body.text.length > 200_000) {
      throw Object.assign(new Error(tr('Markdown 太长，超过 20 万字')), { status: 413 })
    }
    const filename = String(body.filename ?? '').split(/[\\/]/).pop() || 'Markdown'
    return { markdown: body.text, name: filename, path: '' }
  }
  const requested = String(body?.path ?? '').trim()
  if (!requested) throw Object.assign(new Error(tr('先选择一个 Markdown 文件')), { status: 400 })
  const settings = await desk.settings.read()
  const target = resolveInsideDirs(agImportDirs(settings, post), requested)
  if (!target) {
    throw Object.assign(new Error(tr('只能导入这篇帖子导出目录里的 Markdown，或者从本机选择文件')), { status: 400 })
  }
  const info = await stat(target).catch(() => null)
  if (!info?.isFile()) throw Object.assign(new Error(tr('Markdown 文件不存在')), { status: 404 })
  if (info.size > AG_IMPORT_MAX_BYTES) {
    throw Object.assign(new Error(tr('Markdown 文件太大，最多 2MB')), { status: 413 })
  }
  const markdown = await readFile(target, 'utf8')
  if (markdown.length > 200_000) {
    throw Object.assign(new Error(tr('Markdown 太长，超过 20 万字')), { status: 413 })
  }
  return { markdown, name: basename(target), path: target }
}

/**
 * 把已经解析好的视频稿 / 口播分镜稿写进帖子，并在需要时重新解析镜头表。
 * @param {object} store - 文档层。
 * @param {object} desk - 插件运行时。
 * @param {{postId: string, target: string, draft?: object|null, storyboard?: object|null}} payload - 视频稿与口播稿。
 * @returns {Promise<{applied: object, plan: object|null, state: object}>} 落库结果。
 */
async function commitDraftImport(store, desk, { postId, target, draft = null, storyboard = null }) {
  const now = new Date().toISOString()
  let appliedDraft = false
  let appliedStoryboard = false
  const next = await store.mutate(tr('导入 Antigravity 成果'), (draftState) => {
    const row = (draftState.posts ?? []).find(entry => entry.id === postId)
    if (!row) return draftState
    if (draft?.text) {
      row.draft = draft.text.slice(0, 200_000)
      if (draft.title) row.title = draft.title.slice(0, 80)
      // 整篇换过：锚在旧稿子上的引用、标注、AI 标记和对话都清掉
      row.citations = []
      row.aiMarks = []
      row.annotations = []
      row.threads = []
      row.chat = []
      row.draftStats = null
      row.draftSources = null
      delete row.draftModel
      row.draftOrigin = { source: 'antigravity', file: draft.file || '', at: now }
      row.draftedAt = now
      row.updatedAt = now
      appliedDraft = true
    }
    if (storyboard?.hasStoryboard) {
      if (row.videoCard?.raw) row.videoCardPrev = row.videoCard
      row.videoCard = { raw: storyboard.markdown.slice(0, 200_000), at: now, origin: 'antigravity', source: storyboard.file || '' }
      row.updatedAt = now
      appliedStoryboard = true
    }
    row.agHandoff = {
      ...(row.agHandoff ?? {}),
      lastImport: {
        target,
        files: { draft: draft?.file || '', storyboard: storyboard?.file || '' },
        at: now,
        applied: { draft: appliedDraft, storyboard: appliedStoryboard },
      },
    }
    return draftState
  })

  let finalState = next
  let plan = null
  const latestPost = (next.posts ?? []).find(row => row.id === postId)
  // 导入分镜稿要立刻解析；只导入视频稿时，如果之前已经有剪辑卡，也重新对齐一遍
  if (appliedStoryboard || (appliedDraft && latestPost?.videoCard?.raw)) {
    const built = await buildPostVideoPlan(store, desk, postId)
    plan = built.plan
    finalState = built.state
  }
  return { applied: { draft: appliedDraft, storyboard: appliedStoryboard }, plan, state: finalState }
}

async function readAutoImportFile(dirs, file) {
  if (!file?.path) return null
  const target = resolveInsideDirs(dirs, file.path)
  if (!target) return null
  const info = await stat(target).catch(() => null)
  if (!info?.isFile() || info.size > AG_IMPORT_MAX_BYTES) return null
  const markdown = await readFile(target, 'utf8')
  if (markdown.length > 200_000) return null
  return { markdown, name: basename(target), path: target }
}

/**
 * 自动导入：按导出目录里的指引文件找视频稿和口播稿（分镜稿）Markdown，
 * 不再让用户从列表里手动挑。
 */
async function autoImportDraftHandoff(store, desk, postId) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const settings = await desk.settings.read()
  const dirs = agImportDirs(settings, post)
  const guide = await readAgGuide(dirs)
  const files = await listAgMarkdownFiles({ dirs })
  if (!files.length) {
    throw Object.assign(new Error(tr('导出目录里还没有 Markdown 成果。先点「导出给 Antigravity」，等 Antigravity 生成后再点一次导入')), { status: 400 })
  }
  const picked = pickAutoImportFiles(files, guide)
  const warnings = []
  let draft = null
  if (picked.draft) {
    const file = await readAutoImportFile(dirs, picked.draft)
    if (file) {
      const script = parseVideoScriptMarkdown(file.markdown)
      if (script.text) draft = { ...script, file: file.name }
    }
  }
  let storyboard = null
  if (picked.storyboard) {
    const file = await readAutoImportFile(dirs, picked.storyboard)
    if (file) {
      const parsed = parseStoryboardMarkdown(file.markdown)
      if (parsed.hasStoryboard) storyboard = { ...parsed, file: file.name }
    }
  }
  if (!draft && !storyboard) {
    throw Object.assign(new Error(tr('导出目录里没有识别到视频稿或口播稿 Markdown，请确认 Antigravity 已按指引文件写回')), { status: 400 })
  }
  if (!draft) warnings.push(tr('没有识别到视频稿，已只导入口播稿'))
  if (!storyboard) warnings.push(tr('没有识别到口播稿，已只导入视频稿'))
  const saved = await commitDraftImport(store, desk, { postId, target: 'auto', draft, storyboard })
  return {
    target: 'auto',
    applied: saved.applied,
    files: { draft: draft?.file || '', storyboard: storyboard?.file || '' },
    file: draft?.file || storyboard?.file || '',
    path: '',
    title: draft?.title || post.title || '',
    draft: saved.applied.draft ? (draft?.text ?? '') : '',
    plan: saved.plan,
    warnings,
    post: (saved.state.posts ?? []).find(row => row.id === postId),
    state: saved.state,
  }
}

/**
 * 导入 Antigravity 成果：
 * - auto：读指引文件和导出目录，自动识别并导入视频稿 + 口播稿；
 * - draft：只导入视频稿，替换正文与标题；
 * - storyboard：只导入视频镜头分镜稿，写进「视频稿」面板并解析；
 * - both：同一份 Markdown 里两样都导。
 */
async function importDraftHandoff(store, desk, body) {
  const postId = String(body?.id || body?.postId || '')
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (String(body?.target) === 'auto') return autoImportDraftHandoff(store, desk, postId)
  const target = ['draft', 'storyboard', 'both'].includes(String(body?.target)) ? String(body.target) : 'draft'
  const { markdown, name, path } = await readDraftImport(store, desk, post, body)
  if (!markdown.trim()) throw Object.assign(new Error(tr('Markdown 文件是空的')), { status: 400 })

  const script = parseVideoScriptMarkdown(markdown)
  const storyboard = parseStoryboardMarkdown(markdown)
  const wantsDraft = target === 'draft' || target === 'both'
  const wantsStoryboard = target === 'storyboard' || target === 'both'
  const warnings = []
  if (target === 'both' && !script.text && !storyboard.hasStoryboard) {
    throw Object.assign(new Error(tr('没有从 Markdown 里读到可导入的视频稿或分镜稿')), { status: 400 })
  }
  if (wantsDraft && !script.text && target !== 'both') {
    throw Object.assign(new Error(tr('没有从 Markdown 里读到视频稿正文')), { status: 400 })
  }
  if (wantsStoryboard && !storyboard.hasStoryboard) {
    if (target === 'both') warnings.push(tr('没有检测到视频镜头分镜稿，已只导入视频稿'))
    else throw Object.assign(new Error(tr('没有识别到视频镜头分镜稿，请确认 Markdown 里包含分镜段落')), { status: 400 })
  }
  if (target === 'both' && !script.text && storyboard.hasStoryboard) {
    warnings.push(tr('没有读到视频稿正文，已只导入分镜稿'))
  }

  const draft = wantsDraft && script.text ? { ...script, file: name } : null
  const shot = wantsStoryboard && storyboard.hasStoryboard ? { ...storyboard, file: name } : null
  const saved = await commitDraftImport(store, desk, { postId, target, draft, storyboard: shot })
  return {
    target,
    applied: saved.applied,
    files: { draft: draft?.file || '', storyboard: shot?.file || '' },
    file: name,
    path: path || '',
    title: script.title || post.title || '',
    draft: saved.applied.draft ? script.text : '',
    plan: saved.plan,
    warnings,
    post: (saved.state.posts ?? []).find(row => row.id === postId),
    state: saved.state,
  }
}

/**
 * 核心视频稿总编级审稿与润色：结合频道人设、参考素材和片源名录做结构级审校。
 * 结果存进 post.lastPolish，绝不直接覆盖草稿，由用户 Review 确认后再决定是否采用。
 */
async function polishPost(ctx, store, body) {
  const postId = String(body.postId || body.id || '')
  const instruction = String(body.instruction || '').trim()
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!String(post.draft || '').trim()) throw Object.assign(new Error(tr('先写下核心思想或草稿，再让 AI 审稿润色')), { status: 400 })
  const { system, user } = polishPrompts({ state, post, instruction })
  const result = await callModel(ctx, { system, user, maxTokens: 6000, light: false, signal: AbortSignal.timeout(180_000) })
  const parsed = extractJson(result.text)
  const normalized = normalizePolishResult(parsed, post)
  if (!normalized.revisedDraft) throw Object.assign(new Error(tr('模型没有返回润色后的稿子，请重试')), { status: 502 })
  const polish = { ...normalized, instruction, model: result.model, at: new Date().toISOString() }
  const next = await store.mutate(tr('AI 审稿润色'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (row) row.lastPolish = polish
    return draft
  }, { undoable: false })
  return { polish, post: (next.posts ?? []).find(row => row.id === postId), state: next }
}

/** 自动拉取 Antigravity Pro 写入的生图/SVG动效/视觉选点清单（无更新时零写入）。 */
async function syncAgIfNeeded(store) {
  const state = await store.read()
  const { changed, patches } = await readPendingAgManifests(store.root, state)
  if (!changed) return state
  return store.mutate(tr('同步 Antigravity 视觉资产'), draft => applyAgPatches(draft, patches), { undoable: false })
}

/** 打包当前帖子的 Antigravity 视觉导演任务包并写入 ~/.dsh/media-desk/ag-handoff.json。 */
async function createVideoHandoff(store, desk, postId, segKey = '') {
  let state = await syncAgIfNeeded(store)
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  let plan = post.videoPlan
  if (post.videoCard?.raw?.trim()) {
    let marks = []
    try {
      if (post.voiceScript) marks = (await voiceCutAudio(store, await desk.settings.read(), postId)).marks
    } catch {}
    plan = buildVideoPlan({
      raw: post.videoCard.raw,
      draft: post.draft ?? '',
      items: state.items ?? [],
      marks,
      bindings: post.videoRefs ?? {},
      visualAssets: post.visualAssets ?? {},
      segmentVisuals: post.segmentVisuals ?? {},
      filmSpecs: post.filmSpecs ?? [],
    })
  }
  let reviewFrames = []
  const segReview = segKey ? post.segmentReviews?.[segKey] : null
  const reviewToSend = segKey ? segReview : post.videoReview
  if (reviewToSend?.notes && renderOutputPath(store, post)) {
    const videoPath = renderOutputPath(store, post)
    try {
      const extracted = await extractReviewFrames({ plan: plan ?? { segments: [] }, videoPath, filesDir: store.filesDir, postId, segmentKey: segKey })
      reviewFrames = extracted.frames
    } catch {
      reviewFrames = []
    }
  }
  const handoff = buildHandoffPayload({
    state,
    post,
    plan: plan ?? { segments: [], global: {} },
    root: store.root,
    filesDir: store.filesDir,
    segKey,
    reviewFrames,
    reviewOverride: segKey ? segReview : null,
  })
  const path = await writeHandoff(store.root, handoff)
  if (handoff.reviewFeedback) {
    const now = new Date().toISOString()
    await store.mutate(tr('标记审片反馈已经发给 Antigravity'), (draft) => {
      const row = (draft.posts ?? []).find(entry => entry.id === postId)
      if (segKey && row?.segmentReviews?.[segKey]) {
        row.segmentReviews = {
          ...row.segmentReviews,
          [segKey]: { ...row.segmentReviews[segKey], sentAt: now },
        }
      } else if (!segKey && row?.videoReview) {
        row.videoReview = { ...row.videoReview, sentAt: now }
      }
      return draft
    }, { undoable: false })
    state = await store.read()
  }
  return { handoff, path, promptText: handoff.promptText, state }
}

/** 成片在本机的可读路径：优先用 files 里的拷贝（网页播放的那一份），否则回退 ChatCut 导出路径。 */
function renderOutputPath(store, post) {
  const render = post?.videoRender
  if (!render) return ''
  const candidates = []
  if (typeof render.file === 'string' && render.file.startsWith('media-desk/files/')) {
    candidates.push(join(store.filesDir, render.file.slice('media-desk/files/'.length)))
  }
  if (render.outputPath) candidates.push(render.outputPath)
  if (typeof render.file === 'string') candidates.push(render.file)
  return candidates.find(path => path && existsSync(path)) || ''
}

/** 保存审片反馈（全片）。空意见等于清除。 */
async function saveVideoReview(store, body) {
  const postId = String(body.postId || '')
  const segKey = String(body.segmentKey || '').slice(0, 60)
  if (!postId) throw Object.assign(new Error(tr('缺少帖子')), { status: 400 })
  const notes = String(body.notes ?? '').trim().slice(0, 4000)
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!post.videoRender?.file && !post.videoRender?.outputPath) throw Object.assign(new Error(tr('成片还没出来，先出片再审')), { status: 400 })
  const now = new Date().toISOString()
  const row = await store.mutate(tr('保存审片反馈'), (draft) => {
    const target = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!target) return draft
    const review = { notes, at: now, renderAt: target.videoRender?.at ?? '', renderFile: target.videoRender?.file ?? '' }
    if (segKey) {
      const reviews = { ...(target.segmentReviews ?? {}) }
      if (notes) reviews[segKey] = review
      else delete reviews[segKey]
      target.segmentReviews = reviews
    } else if (notes) {
      target.videoReview = review
    } else {
      delete target.videoReview
    }
    target.updatedAt = now
    return draft
  }, { undoable: false })
  return { post: (row.posts ?? []).find(entry => entry.id === postId) ?? null }
}

/**
 * 改一段的视觉卡：段落提示词、某一镜的去向（电影/生图/动画）、清掉已生成的资产。
 * 段内改动只影响这一段，不碰别的段落已经排好的东西。
 */
async function patchSegmentVisual(ctx, store, desk, body) {
  const postId = String(body?.postId || '')
  const key = String(body?.segKey || '').slice(0, 60)
  const patch = body?.patch && typeof body.patch === 'object' ? body.patch : {}
  if (!postId) throw Object.assign(new Error(tr('缺少帖子')), { status: 400 })
  if (!key) throw Object.assign(new Error(tr('缺少段落')), { status: 400 })
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!post.videoCard?.raw?.trim()) throw Object.assign(new Error(tr('先贴一张剪辑卡，再改段落')), { status: 400 })
  // 用当前的卡把段落实例化一次，拿到它的段落 key（界面传上来的就是这一份）
  const plan = buildVideoPlan({
    raw: post.videoCard.raw,
    draft: post.draft ?? '',
    items: state.items ?? [],
    bindings: post.videoRefs ?? {},
    visualAssets: post.visualAssets ?? {},
    segmentVisuals: post.segmentVisuals ?? {},
    filmSpecs: post.filmSpecs ?? [],
  })
  // 界面还留着改动前保存的 plan 时，key 可能只有段号（s3），也认
  const segment = plan.segments.find(row => row.visualKey === key)
    ?? plan.segments.find(row => `s${row.no}` === key)
  if (!segment) throw Object.assign(new Error(tr('这一段不在当前的剪辑卡里，先重新解析')), { status: 404 })
  await store.mutate(tr('改段落视觉卡'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!row) return draft
    // 段落级资产（visualAssets 的 key 是段落 key）要清掉时，直接删平铺表里那份，
    // 清完后重新解析会回到卡片原本的分镜
    if (patch.clearAsset && segment.visualKey && row.visualAssets?.[segment.visualKey]?.file) {
      const visualAssets = { ...row.visualAssets }
      delete visualAssets[segment.visualKey]
      row.visualAssets = visualAssets
      return draft
    }
    const records = { ...(row.segmentVisuals ?? {}) }
    records[key] = patchRecord(recordFor(records, segment), segment, patch)
    row.segmentVisuals = records
    return draft
  }, { undoable: false })
  return await buildPostVideoPlan(store, desk, postId)
}

/**
 * 根据用户 Review 确认的核心视频稿，生成规范剪辑执行卡与待搜电影切片清单。
 */
async function generateVideoCard(ctx, store, desk, postId) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!String(post.draft || '').trim()) throw Object.assign(new Error(tr('先确认核心视频稿，再生成剪辑卡')), { status: 400 })
  const { system, user } = cardGenPrompts({ state, post })
  const result = await callModel(ctx, { system, user, maxTokens: 6000, light: false, signal: AbortSignal.timeout(180_000) })
  const parsed = extractJson(result.text)
  const card = String(parsed?.card ?? '').trim()
  if (!card) throw Object.assign(new Error(tr('模型没有返回剪辑卡内容，请重试')), { status: 502 })
  const now = new Date().toISOString()
  let marks = []
  try {
    if (post.voiceScript) marks = (await voiceCutAudio(store, await desk.settings.read(), postId)).marks
  } catch {}
  const plan = buildVideoPlan({ raw: card, draft: post.draft ?? '', items: state.items ?? [], marks, bindings: post.videoRefs ?? {}, visualAssets: post.visualAssets ?? {}, segmentVisuals: post.segmentVisuals ?? {} })
  const filmSpecs = normalizeFilmSpecs(parsed?.filmSpecs, plan.refs)
  const next = await store.mutate(tr('生成视频剪辑卡'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!row) return draft
    if (row.videoCard?.raw) row.videoCardPrev = row.videoCard
    row.videoCard = { raw: card, at: now, model: result.model }
    row.filmSpecs = filmSpecs
    row.videoPlan = plan
    row.updatedAt = now
    return draft
  })
  return { card, filmSpecs, plan, post: (next.posts ?? []).find(row => row.id === postId), state: next }
}

/** 把一条视频素材下载或定位到本机可读文件，供视觉切镜和语义索引使用。 */
async function resolveLocalVideo(item, filesDir, dir) {
  const src = item?.clip?.video?.src ?? item?.media?.src ?? ''
  if (!src) throw new Error(tr('这条素材没有视频'))
  if (/^https?:/i.test(src)) {
    const res = await fetch(src, { signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new Error(tr('下载素材失败（{status}）', { status: res.status }))
    const local = join(dir, `${String(item.id).replace(/[^\w-]/g, '')}.mp4`)
    await writeFile(local, Buffer.from(await res.arrayBuffer()))
    return local
  }
  if (src.startsWith('media-desk/files/')) {
    return join(filesDir, src.slice('media-desk/files/'.length))
  }
  throw new Error(tr('这条素材没有可读的视频文件'))
}

/**
 * 给单条素材做视觉镜头语义索引（切镜头 + 中点帧 + 多模态打标），结果同时落到 item.visualIndex（跨帖复用）。
 */
async function indexItemVisual(store, settings, itemId, { postId = '', force = false, onProgress = () => {} } = {}) {
  const state = await store.read()
  const item = (state.items ?? []).find(row => row.id === itemId)
  if (!item) throw Object.assign(new Error(tr('找不到这条素材')), { status: 404 })
  if (!force && hasVisualIndex(item)) return { visualIndex: item.visualIndex, reused: true }
  const dir = await mkdtemp(join(tmpdir(), 'desk-vindex-'))
  try {
    const local = await resolveLocalVideo(item, store.filesDir, dir)
    const visualIndex = await indexVideoScenes({ item, localFile: local, filesDir: store.filesDir, settings, onProgress })
    await store.mutate(tr('视觉镜头索引'), (draft) => {
      const target = (draft.items ?? []).find(entry => entry.id === itemId)
      if (target) target.visualIndex = visualIndex
      if (postId) {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (row) row.videoScenes = { ...(row.videoScenes ?? {}), [itemId]: visualIndex.scenes }
      }
      return draft
    }, { undoable: false })
    return { visualIndex, reused: false }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 一键自动物料流水线（作者 Review 确认核心视频稿之后点击）：
 * 1) 生成/校验规范剪辑卡与电影搜片清单
 * 2) 自动匹配已有片源（含归入 footage 池）；缺失的自动用 yt-dlp 检索 YouTube 并下载入库
 * 3) 对全部用到的电影片源执行视觉镜头语义索引（切镜头 + 视觉模型打标，缓存在 item.visualIndex）
 * 4) 把剪辑卡每一镜与视觉索引精准语义匹配，写入 post.videoPicks（彻底告别全员 0.0s 与原地循环）
 */
async function startVideoPrepare(ctx, store, desk, body) {
  const postId = String(body.postId || '')
  if (!postId) throw Object.assign(new Error(tr('缺少帖子')), { status: 400 })
  if (desk.prepareJobs.has(postId)) return { running: true }
  const initialState = await store.read()
  const initialPost = (initialState.posts ?? []).find(row => row.id === postId)
  if (!initialPost) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!String(initialPost.draft || '').trim() && !String(initialPost.videoCard?.raw || '').trim()) {
    throw Object.assign(new Error(tr('请先确认核心视频稿或贴入剪辑卡')), { status: 400 })
  }

  const regenerateCard = body.regenerateCard === true
  const forceIndex = body.forceIndex === true
  const autoFetch = body.autoFetch !== false

  const job = { stage: 'starting', detail: '准备自动配片流水线', startedAt: new Date().toISOString(), log: [], summary: null }
  desk.prepareJobs.set(postId, job)
  const step = (stage, detail) => {
    job.stage = stage
    job.detail = detail
    job.log.push(`${new Date().toISOString()} [${stage}] ${detail}`)
    if (job.log.length > 80) job.log.shift()
  }

  ;(async () => {
    try {
      const settings = await desk.settings.read()
      let state = await store.read()
      let post = (state.posts ?? []).find(row => row.id === postId)

      // 阶段 1：检查或生成规范剪辑执行卡
      let cardRaw = String(post?.videoCard?.raw || '').trim()
      let parsedPlan = cardRaw ? buildVideoPlan({ raw: cardRaw, draft: post.draft ?? '', items: state.items ?? [], bindings: post.videoRefs ?? {}, visualAssets: post.visualAssets ?? {}, segmentVisuals: post.segmentVisuals ?? {}, filmSpecs: post.filmSpecs ?? [] }) : null
      if (regenerateCard || !cardRaw || !parsedPlan?.segments?.length) {
        step('card', '根据确认视频稿与频道人设生成剪辑卡…')
        const generated = await generateVideoCard(ctx, store, desk, postId)
        state = generated.state
        post = generated.post
        cardRaw = generated.card
        parsedPlan = generated.plan
        step('card', `已生成 ${parsedPlan.segments.length} 个片段，识别 ${generated.filmSpecs.length} 条电影切片需求`)
      } else {
        step('card', `沿用当前剪辑卡（${parsedPlan.segments.length} 个片段）`)
      }

      // 阶段 2：核对已有片源 & 自动搜片下载缺失电影切片
      // 搜索和下载都要 cookie，先刷一次（Arc 里 YouTube 登录态还在就不用管轮换）
      if (autoFetch) await refreshCookies(settings.clip?.cookieRefresh)
      const specs = normalizeFilmSpecs(post?.filmSpecs, parsedPlan.refs)
      const fetched = []
      const reused = []
      const failedFetch = []
      const boundRefs = { ...(post?.videoRefs ?? {}) }
      const footageSet = new Set(post?.footageIds ?? [])

      for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i]
        state = await store.read()
        const existing = findExistingFilmItem(state.items ?? [], spec)
        if (existing) {
          reused.push(spec.alias)
          boundRefs[spec.alias] = existing.id
          footageSet.add(existing.id)
          // 如果这条电影之前只在 idea 池或还没写 alias，顺手补齐并归入片源池
          const pools = Array.isArray(existing.pools) && existing.pools.length ? [...new Set([...existing.pools, 'footage'])] : ['idea', 'footage']
          if (!existing.alias || !(existing.pools ?? []).includes('footage')) {
            await store.mutate(tr('归入片源'), (draft) => {
              const target = (draft.items ?? []).find(entry => entry.id === existing.id)
              if (target) {
                if (!target.alias) target.alias = spec.alias
                target.pools = pools
                if (post.projectId && !(target.projectIds ?? []).includes(post.projectId)) {
                  target.projectIds = [...(target.projectIds ?? []), post.projectId]
                }
              }
              return draft
            }, { undoable: false })
          }
          step('fetch', `(${i + 1}/${specs.length}) 复用已有素材：《${spec.alias}》`)
          continue
        }

        if (!autoFetch) {
          failedFetch.push({ alias: spec.alias, reason: '已跳过自动下载' })
          continue
        }

        step('fetch', `(${i + 1}/${specs.length}) 搜索名场面切片：《${spec.alias}》…`)
        try {
          const cookiesFile = settings.clip?.cookiesFile ?? ''
          // 只找切片：搜「4 分钟以内」名场面；只剩长片源时读章节截一小段；整片一律不下
          const source = await resolveClipSource(spec, { cookiesFile })
          if (!source) {
            failedFetch.push({ alias: spec.alias, reason: '只找到整片/长片源，没有可下的切片' })
            step('fetch', `没有《${spec.alias}》的可下切片（整片不下），跳过`)
            continue
          }
          const where = source.section
            ? `切片 ${formatSection(source.section)}${source.section.chapter ? `「${source.section.chapter}」` : ''}`
            : `名场面切片 ${Math.round(Number(source.duration) || 0)}s`
          step('fetch', `(${i + 1}/${specs.length}) 下载${where}：《${spec.alias}》← ${String(source.title || '').slice(0, 36)}`)
          const itemId = newId('it')
          const clip = await buildClip({
            url: source.url,
            itemId,
            filesDir: store.filesDir,
            settings,
            fallbackTitle: spec.alias,
            purpose: 'footage',
            section: source.section,
          })
          const now = new Date().toISOString()
          const newItem = {
            id: itemId,
            kind: 'video',
            title: clip.title || source.title || spec.alias,
            alias: spec.alias,
            body: spec.scene || '',
            url: source.url,
            source: 'auto-fetch',
            tags: spec.tags?.length ? spec.tags : [spec.movie].filter(Boolean),
            pools: ['footage'],
            projectIds: post.projectId ? [post.projectId] : [],
            status: 'idea',
            clip,
            createdAt: now,
          }
          await store.mutate(tr('自动下载电影片源'), (draft) => {
            draft.items.unshift(newItem)
            return draft
          }, { undoable: false })
          boundRefs[spec.alias] = itemId
          footageSet.add(itemId)
          fetched.push({ alias: spec.alias, itemId, title: newItem.title, url: source.url, section: source.section ?? null })
          step('fetch', `已入库《${spec.alias}》`)
        } catch (err) {
          failedFetch.push({ alias: spec.alias, reason: err.message })
          step('fetch', `下载《${spec.alias}》失败：${err.message.slice(0, 80)}`)
        }
      }

      // 落库片源关联与手动绑定表，再重算镜头表
      state = await store.mutate(tr('绑定电影片源'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (!row) return draft
        row.videoRefs = boundRefs
        row.footageIds = [...footageSet]
        row.filmSpecs = specs
        return draft
      }, { undoable: false })
      post = (state.posts ?? []).find(row => row.id === postId)

      let marks = []
      try {
        if (post.voiceScript) marks = (await voiceCutAudio(store, settings, postId)).marks
      } catch {}
      const plan = buildVideoPlan({ raw: cardRaw, draft: post.draft ?? '', items: state.items ?? [], marks, bindings: boundRefs, visualAssets: post.visualAssets ?? {}, segmentVisuals: post.segmentVisuals ?? {}, filmSpecs: post.filmSpecs ?? [] })

      // 阶段 3：对本帖用到的每条电影片源执行视觉镜头语义索引
      const usedItemIds = [...new Set(plan.segments.flatMap(s => s.shots.map(sh => sh.materialItemId)).filter(Boolean))]
      const vConf = visionConfig(settings)
      const indexed = []
      for (let i = 0; i < usedItemIds.length; i += 1) {
        const itemId = usedItemIds[i]
        const item = (state.items ?? []).find(entry => entry.id === itemId)
        const label = String(item?.alias || item?.title || itemId).slice(0, 24)
        step('index', `(${i + 1}/${usedItemIds.length}) 视觉语义索引：《${label}》${vConf.ok ? `（${vConf.model}）` : '（仅切点）'}`)
        try {
          const res = await indexItemVisual(store, settings, itemId, {
            postId,
            force: forceIndex,
            onProgress: ({ done, total }) => {
              job.detail = `视觉索引《${label}》 ${done}/${total} 镜`
            },
          })
          indexed.push({ itemId, alias: label, scenes: res.visualIndex.scenes.length, reused: res.reused })
        } catch (err) {
          step('index', `索引《${label}》跳过：${err.message.slice(0, 80)}`)
        }
      }

      // 阶段 4：镜头级精准语义匹配（LLM 选 sceneIndex + 防相邻重复 + 确定性兜底）
      state = await store.read()
      post = (state.posts ?? []).find(row => row.id === postId)
      step('match', '正在按视觉语义为每个镜头匹配精确入点与原声气口…')
      let picks = {}
      const promptPack = matchShotsPrompts({
        plan,
        items: state.items ?? [],
        channelContext: channelContextBlock(state, post, { includeFootage: false, includeStyle: false }),
      })
      if (promptPack.shotCount > 0) {
        try {
          const matchedRes = await callModel(ctx, {
            system: promptPack.system,
            user: promptPack.user,
            maxTokens: 4000,
            light: false,
            signal: AbortSignal.timeout(120_000),
          })
          picks = normalizeShotMatches(extractJson(matchedRes.text), plan, state.items ?? [])
        } catch {
          picks = fallbackMatchShots(plan, state.items ?? [])
        }
      }

      const now = new Date().toISOString()
      await store.mutate(tr('完成自动配片与语义索引'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (!row) return draft
        row.videoPlan = plan
        row.videoPicks = { ...(row.videoPicks ?? {}), ...picks }
        row.videoPrepareAt = now
        return draft
      }, { undoable: false })

      const summary = {
        segments: plan.segments.length,
        fetched,
        reusedCount: reused.length,
        failedFetch,
        indexedCount: indexed.length,
        matchedCount: Object.keys(picks).length,
        visionModel: vConf.ok ? vConf.model : 'cuts-only',
        warnings: plan.warnings ?? [],
        at: now,
      }
      job.stage = 'done'
      job.detail = `完成：新增 ${fetched.length} 条片源 · 复用 ${reused.length} 条 · 索引 ${indexed.length} 条 · 精准匹配 ${Object.keys(picks).length} 镜`
      job.summary = summary
    } catch (err) {
      job.stage = 'failed'
      job.error = err.message
      job.detail = err.message
    } finally {
      setTimeout(() => desk.prepareJobs.delete(postId), 180_000).unref?.()
    }
  })()

  return { started: true }
}

/**
 * 一条素材的镜头起点：优先返回已有的视觉语义索引（带画面描述），否则本地切镜头 + 视觉打标。
 * @param {object} store - 文档层。
 * @param {{postId: string, itemId: string, force?: boolean}} body - 请求。
 * @returns {Promise<{scenes: object[]}>} 每个场景的起点、缩略图和画面语义描述。
 */
async function videoScenes(store, desk, body) {
  const postId = String(body.postId || '')
  const itemId = String(body.itemId || '')
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  const item = (state.items ?? []).find(row => row.id === itemId)
  if (!item) throw Object.assign(new Error(tr('找不到这条素材')), { status: 404 })
  if (!body.force && hasVisualIndex(item)) {
    return { scenes: item.visualIndex.scenes, model: item.visualIndex.model }
  }
  const cached = post?.videoScenes?.[itemId]
  if (!body.force && !body.semantic && cached?.length && Date.now() - Date.parse(cached[0]?.at ?? 0) < 7 * 24 * 3600 * 1000) {
    return { scenes: cached }
  }
  const settings = await desk.settings.read()
  // 有视觉模型（如智谱 glm-4v-flash）或显式要求 semantic 时直接走完整视觉语义索引
  if (body.semantic !== false && visionConfig(settings).ok) {
    const { visualIndex } = await indexItemVisual(store, settings, itemId, { postId, force: body.force === true })
    return { scenes: visualIndex.scenes, model: visualIndex.model }
  }
  const dir = await mkdtemp(join(tmpdir(), 'desk-scene-'))
  try {
    const local = await resolveLocalVideo(item, store.filesDir, dir)
    const { ranges } = await detectSceneCuts(local)
    const short = String(itemId).replace(/[^\w-]/g, '').slice(-8)
    const scenes = []
    for (const range of ranges) {
      const name = `scene_${short}_${range.index}.jpg`
      const ok = await extractFrame(local, range.mid, join(store.filesDir, name))
      scenes.push({ index: range.index, t: range.start, start: range.start, end: range.end, mid: range.mid, thumb: ok ? `media-desk/files/${name}` : '', at: new Date().toISOString() })
    }
    await store.mutate(tr('切镜头'), (draft) => {
      const row = (draft.posts ?? []).find(entry => entry.id === postId)
      if (row) row.videoScenes = { ...(row.videoScenes ?? {}), [itemId]: scenes }
      return draft
    }, { undoable: false })
    return { scenes }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 重新导出：工程已经建好（可能人在 ChatCut 里改过），只重跑一遍导出。
 * @param {object} store - 文档层。
 * @param {object} desk - 插件实例状态。
 * @param {string} postId - 帖子 id。
 * @returns {Promise<{started?: boolean, running?: boolean}>} 是否开始。
 */
async function startVideoExport(store, desk, postId) {
  if (desk.videoJobs.has(postId)) return { running: true }
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  const render = post?.videoRender
  if (!render?.projectId) throw Object.assign(new Error(tr('还没有 ChatCut 工程，先点「在 ChatCut 里剪」')), { status: 400 })
  const job = { stage: 'exporting', detail: '重新导出', startedAt: new Date().toISOString(), log: [] }
  desk.videoJobs.set(postId, job)
  ;(async () => {
    let client = null
    try {
      client = new ChatCutClient()
      const { outputPath } = await exportProject(client, render.projectId)
      const name = `cut_${String(postId).replace(/[^\w-]/g, '').slice(-8)}.mp4`
      await copyFile(outputPath, join(store.filesDir, name))
      const next = { ...render, outputPath, file: `media-desk/files/${name}`, at: new Date().toISOString() }
      await store.mutate(tr('重新导出'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (row) row.videoRender = next
        return draft
      }, { undoable: false })
      job.stage = 'done'
      job.detail = '成片好了'
      job.result = next
    } catch (err) {
      job.stage = 'failed'
      job.error = err.message
    } finally {
      try { client?.close() } catch {}
      setTimeout(() => desk.videoJobs.delete(postId), 120_000).unref?.()
    }
  })()
  return { started: true }
}

/** 在 ChatCut 里打开这个工程（窗口带到前台），方便手改。 */
async function openVideoProject(store, postId) {
  const state = await store.read()
  const render = (state.posts ?? []).find(row => row.id === postId)?.videoRender
  if (!render?.projectId) throw Object.assign(new Error(tr('还没有 ChatCut 工程')), { status: 400 })
  const client = new ChatCutClient()
  try {
    await client.call('target_project', { projectId: render.projectId, openWindow: true })
  } finally {
    client.close()
  }
  return { projectId: render.projectId }
}

/**
 * 一键出片：配音 wav + 镜头表 → ChatCut 工程 → 导出 mp4。
 * 后台跑，进度写进 desk.videoJobs，前端轮询 video/job。
 * @param {object} store - 文档层。
 * @param {object} desk - 插件实例状态。
 * @param {string} postId - 帖子 id。
 * @returns {Promise<{started?: boolean, running?: boolean}>} 是否开始。
 */
async function startVideoBuild(store, desk, postId) {
  if (!postId) throw Object.assign(new Error(tr('缺少帖子')), { status: 400 })
  if (desk.videoJobs.has(postId)) return { running: true }
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!post.videoCard?.raw?.trim()) throw Object.assign(new Error(tr('先贴一张剪辑卡')), { status: 400 })
  const job = { stage: 'starting', detail: '', startedAt: new Date().toISOString(), log: [] }
  desk.videoJobs.set(postId, job)
  ;(async () => {
    let client = null
    try {
      const settings = await desk.settings.read()
      job.stage = 'voice'
      job.detail = '合成配音'
      const voice = await voiceCutAudio(store, settings, postId)
      const latestState = await syncAgIfNeeded(store)
      const latestPost = (latestState.posts ?? []).find(row => row.id === postId) ?? post
      // 总是用真实配音时间戳重新对齐一次镜头表，防止用旧的估算时间轴剪片
      const plan = buildVideoPlan({
        raw: latestPost.videoCard.raw,
        draft: latestPost.draft ?? '',
        items: latestState.items ?? [],
        marks: voice.marks,
        bindings: latestPost.videoRefs ?? {},
        visualAssets: latestPost.visualAssets ?? {},
        segmentVisuals: latestPost.segmentVisuals ?? {},
        filmSpecs: latestPost.filmSpecs ?? [],
      })
      // 配音是旧稿或还没生成完时，不能把 18 秒的音频硬拉成 4 分半的时间轴。
      // 先在本地挡住，给出人话提示，别让 ChatCut 报 source range exceeds asset。
      const voiceConfNow = voiceConf(settings)
      const voiceScriptNow = normalizeVoiceScript(latestPost.voiceScript, voiceConfNow.seed, voiceVariant(voiceConfNow))
      const voiceCheck = voiceBuildReadiness({
        script: voiceScriptNow,
        draft: latestPost.draft ?? '',
        marks: voice.marks,
        durationMs: voice.durationMs,
        expectedMs: plan.totalMs,
      })
      if (!voiceCheck.ok) {
        throw new Error(`${voiceCheck.reason}。请先在「口播稿」里生成整篇配音，再点「在 ChatCut 里剪」。`)
      }
      if (captionSpecPending(latestPost.videoReview, latestPost.captionSpec)) {
        throw new Error('审片反馈已经发给 Antigravity，但视觉导演还没回传 captionSpec（字幕样式/安全区）。请先同步它的修订，再重新出片。')
      }
      client = new ChatCutClient()
      const onProgress = (patch) => {
        job.stage = patch.stage
        job.detail = patch.detail
        job.log.push(`${new Date().toISOString()} ${patch.stage} ${patch.detail}`)
        if (job.log.length > 60) job.log.shift()
      }
      const result = await buildVideoChatCut({
        client,
        post: latestPost,
        plan,
        marks: voice.marks,
        voicePath: voice.path,
        voiceDurationMs: voice.durationMs,
        filesDir: store.filesDir,
        items: latestState.items ?? [],
        picks: latestPost.videoPicks ?? {},
        visualAssets: latestPost.visualAssets ?? {},
        captionSpec: latestPost.captionSpec ?? null,
        clipSettings: settings.clip ?? {},
        onProgress,
      })
      // 成片复制进 files 目录，网页里能直接播
      let file = ''
      try {
        const name = `cut_${String(postId).replace(/[^\w-]/g, '').slice(-8)}.mp4`
        await copyFile(result.outputPath, join(store.filesDir, name))
        file = `media-desk/files/${name}`
      } catch {}
      const render = { ...result, file, at: new Date().toISOString() }
      await store.mutate(tr('生成成片'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (row) {
          row.videoRender = render
          // 出片用的是按真实配音重排过的 plan；存回去，界面上的时间节点才和成片对得上。
          row.videoPlan = plan
        }
        return draft
      }, { undoable: false })
      job.stage = 'done'
      job.detail = '成片好了'
      job.result = render
    } catch (err) {
      job.stage = 'failed'
      job.error = err.message
    } finally {
      try { client?.close() } catch {}
      setTimeout(() => desk.videoJobs.delete(postId), 120_000).unref?.()
    }
  })()
  return { started: true }
}

/**
 * 把帖子里的剪辑卡解析成镜头表：片段对齐稿子、估算时间、拆镜头、绑定素材。
 * 纯本地，不调模型；解析结果存到 post.videoPlan。
 * @param {object} store - 文档层。
 * @param {string} postId - 帖子 id。
 * @returns {Promise<{plan: object, state: object}>} 解出来的计划和新状态。
 */
async function buildPostVideoPlan(store, desk, postId) {
  const state = await syncAgIfNeeded(store)
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!post.videoCard?.raw?.trim()) throw Object.assign(new Error(tr('先贴一张剪辑卡，再解析')), { status: 400 })
  // 有配音就用真实时长（wav 里的段落位置），没配音才退回字数估算
  let marks = []
  try {
    if (post.voiceScript) marks = (await voiceCutAudio(store, await desk.settings.read(), postId)).marks
  } catch {}
  const plan = buildVideoPlan({ raw: post.videoCard.raw, draft: post.draft ?? '', items: state.items ?? [], marks, bindings: post.videoRefs ?? {}, visualAssets: post.visualAssets ?? {}, segmentVisuals: post.segmentVisuals ?? {}, filmSpecs: post.filmSpecs ?? [] })
  // 内容没变就保留原计划及其生成时间：同步修改说明、只回传 captionSpec 或重复点“解析”
  // 都不该把基于旧时间表的成片误标成改稿前剪的。真正改了画面/配音时计划内容会不同，正常刷新。
  if (sameVideoPlan(plan, post.videoPlan)) return { plan: post.videoPlan, state }
  const next = await store.mutate(tr('解析视频稿'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (row) row.videoPlan = plan
    return draft
  }, { undoable: false })
  return { plan, state: next }
}

/**
 * 参考素材：读当前稿子，从同项目素材的逐字稿里挑出能直接引用的句子。
 * 本地粗排候选，模型决定取舍并说明用处。
 */
async function referenceItem(ctx, store, desk, id, { force = false } = {}) {
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const projectIds = item.projectIds ?? []
  if (!projectIds.length) throw Object.assign(new Error(tr('先把这条归入一个项目，才能从项目素材里筛参考')), { status: 400 })
  const draft = draftOf(item)
  if (!draft) throw Object.assign(new Error(tr('还没有正文或脚本，先写一点内容再筛')), { status: 400 })
  const recent = item.reference?.at ? Date.now() - Date.parse(item.reference.at) : Infinity
  if (!force && item.reference && recent < 180_000) return { reference: item.reference, state }

  const materials = state.items
    .filter(row => row.id !== item.id && boardOf(row) === 'idea' && (row.projectIds ?? []).some(pid => projectIds.includes(pid)))
    .slice(0, 10)
  const candidates = pickCandidates(draft, materials)
  if (!candidates.length) {
    const reference = { materials: [], empty: true, draftChars: draft.length, candidateCount: 0, at: new Date().toISOString(), via: 'empty' }
    await store.mutate(tr('筛选参考素材'), (draftState) => {
      const row = draftState.items.find(entry => entry.id === id)
      if (row) row.reference = reference
      return draftState
    }, { undoable: false })
    return { reference, state: await store.read() }
  }

  let parsed = null
  let model = ''
  try {
    const { system, user } = referencePrompts(draft, candidates)
    const result = await callModel(ctx, { system, user, maxTokens: 900, light: true, signal: AbortSignal.timeout(120_000) })
    model = result.model
    parsed = extractJson(result.text)
  } catch {
    parsed = null
  }

  const groups = parsed ? normalizeQuotes(parsed, candidates) : []
  const byId = new Map(materials.map(row => [row.id, row]))
  const reference = {
    draftChars: draft.length,
    candidateCount: candidates.length,
    materials: groups.map(group => {
      const material = byId.get(group.itemId)
      return {
        ...group,
        platform: material?.clip?.platform ?? '',
        video: material?.clip?.video?.src ?? '',
        poster: material?.clip?.video?.poster ?? material?.clip?.images?.[0]?.src ?? '',
      }
    }),
    at: new Date().toISOString(),
    model,
    via: parsed ? 'model' : 'fallback',
  }
  await store.mutate(tr('筛选参考素材'), (draftState) => {
    const row = draftState.items.find(entry => entry.id === id)
    if (row) row.reference = reference
    return draftState
  }, { undoable: false })
  return { reference, state: await store.read() }
}

/**
 * 给已经剪藏过的视频补一份逐字稿：本地文件直接读，云端链接先下到临时目录。
 * 转完顺手重跑一次拆解，让知识点基于说话内容。
 */
async function transcribeItem(ctx, store, desk, id) {
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const src = item.clip?.video?.src
  if (!src) throw Object.assign(new Error(tr('这条没有视频')), { status: 400 })
  const settings = await desk.settings.read()
  const dir = await mkdtemp(join(tmpdir(), 'desk-asr-'))
  try {
    let file
    if (src.startsWith('media-desk/files/')) {
      file = join(store.filesDir, src.slice('media-desk/files/'.length))
    } else {
      file = join(dir, 'video.mp4')
      const res = await fetch(src)
      if (!res.ok) throw new Error(tr('下载视频失败（{status}）', { status: res.status }))
      await writeFile(file, Buffer.from(await res.arrayBuffer()))
    }
    const asr = settings.clip?.asr ?? {}
    const transcript = await transcribe(file, { dir, model: asr.model ?? '', lang: asr.lang ?? 'zh' })
    await store.mutate(tr('转写逐字稿'), (draft) => {
      const row = draft.items.find(entry => entry.id === id)
      if (row) row.clip = { ...row.clip, transcript, transcriptError: null }
      return draft
    }, { undoable: false })
    const analyzed = await analyzeItem(ctx, store, desk, id, item.insight?.count ?? 5).catch(() => null)
    return { transcript, insight: analyzed?.insight ?? null, state: await store.read() }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 标题是不是空壳：没标题、只有「- YouTube」、或者干脆是链接本身。
 * 这种标题要等剪藏拿到真标题后替换掉，不然素材页和匹配都没法用。
 * @param {string} title - 当前标题。
 * @param {string} [url] - 原始链接。
 * @returns {boolean} 是否该换掉。
 */
export function weakTitle(title, url = '') {
  const text = String(title ?? '').trim()
  if (!text) return true
  if (text === url) return true
  if (/^https?:\/\//i.test(text)) return true
  if (/^[-–—\s]*YouTube\s*$/i.test(text)) return true
  if (/^-?\s*微博$/.test(text)) return true
  if (/^小红书(?:\s*[-–—|·]\s*你的生活兴趣社区)?$/.test(text)) return true
  return false
}

/** 启动一次剪藏：先把状态写成 running，下载和上传在后台跑，前端轮询。 */
async function startClip(ctx, store, desk, id) {
  if (!id) throw Object.assign(new Error(tr('缺少条目')), { status: 400 })
  if (desk.clips.has(id)) return { started: false, running: true }
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const rawLink = String(item.url || '').trim() || (/(https?:\/\/[^\s"'）)]+)/.exec(String(item.body || ''))?.[1] ?? '')
  // 旧数据可能把小红书的 login?redirectPath=... 当成了链接，重试剪藏时还原原帖地址。
  const link = unwrapXhsLoginUrl(rawLink) || rawLink
  if (!/^https?:\/\//.test(link)) throw Object.assign(new Error(tr('这条灵感没有可剪藏的链接')), { status: 400 })
  const platform = platformOf(link)
  // 纯片源：不转录、不拆解，存下来就完事
  const purpose = boardOf(item) === 'footage' ? 'footage' : 'idea'
  const startedAt = new Date().toISOString()
  desk.clips.set(id, { status: 'running', platform, startedAt })
  await store.mutate(tr('剪藏《{title}》', { title: item.title.slice(0, 12) }), (draft) => {
    const target = draft.items.find(row => row.id === id)
    if (target) {
      target.clip = { status: 'running', platform, sourceUrl: link, startedAt }
      if (link !== rawLink) target.url = link
    }
    return draft
  }, { undoable: false })
  ;(async () => {
    const finish = (patch, label, sourceKey = '') => store.mutate(label, (draft) => {
      const target = draft.items.find(row => row.id === id)
      if (target) {
        target.clip = patch
        if (sourceKey) target.sourceKey = sourceKey
        // 收藏时抓到的是「- YouTube」这种空壳标题时，用剪藏拿到的真标题补上
        if (patch.title && weakTitle(target.title, link)) target.title = String(patch.title).slice(0, 160)
        // 封面：有视频用首帧，没有视频用第一张图；视频条目的 media.src 保持视频本身
        const cover = patch.video?.poster || patch.images?.[0]?.src
        if (cover) {
          const current = target.media ?? {}
          const videoSrc = target.kind === 'video' || /\.(mp4|mov|webm)$/i.test(String(current.src ?? ''))
          target.media = videoSrc
            ? { ...current, poster: cover, ...(patch.video ? { w: patch.video.w, h: patch.video.h } : {}) }
            : { src: cover, ...(patch.video ? { w: patch.video.w, h: patch.video.h } : {}) }
        }
      }
      return draft
    }, { undoable: false })
    try {
      const sourceKeyPromise = resolveSourceKey(link).catch(() => '')
      const settings = await desk.settings.read()
      const clip = await buildClip({
        url: link, itemId: id, filesDir: store.filesDir, settings, fallbackTitle: item.title, purpose,
        // 原视频先落库，用户能立刻看；转写在后面继续
        onStage: partial => finish(partial, tr('剪藏：原视频就绪')),
      })
      await finish(clip, tr('剪藏完成'), await sourceKeyPromise)
      // 逐字稿就绪后自动拆解（打开时不用再等）；片源没有逐字稿，也没什么可拆的
      if (purpose !== 'footage') await analyzeItem(ctx, store, desk, id, 5).catch(() => {})
    } catch (err) {
      await finish({ status: 'error', platform, sourceUrl: link, error: err.message, fetchedAt: new Date().toISOString() }, tr('剪藏失败')).catch(() => {})
    } finally {
      desk.clips.delete(id)
    }
  })()
  return { started: true, running: true }
}

async function refreshAccount(store, body) {
  const url = String(body.url || '').trim()
  const now = new Date().toISOString()
  let patch
  try {
    const info = await harvest(url)
    patch = { url: info.url, title: info.title ?? undefined, description: info.description ?? undefined, avatar: info.image ?? undefined, fetchedAt: now, fetchError: '', ...(info.followers ? { followers: info.followers } : {}) }
  } catch (err) {
    patch = { url, fetchedAt: now, fetchError: err.message }
  }
  return store.mutate(tr('更新账号档案'), (draft) => {
    const op = body.id ? { op: 'update_account', id: body.id, ...patch } : { op: 'add_account', platform: body.platform ?? '', handle: body.handle ?? '', ...patch }
    const { errors } = applyOps(draft, [op])
    return { state: draft, errors, fetchError: patch.fetchError || null }
  })
}

async function handleUpload(req, store, res) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  const ext = UPLOAD_EXT[type]
  if (!ext) return json(res, 415, { error: tr('不支持这种文件：{type}', { type: type || tr('未知') }) })
  const buffer = await readBuffer(req, MAX_UPLOAD)
  await store.read()
  const name = `${newId('f')}${ext}`
  await writeFile(join(store.filesDir, name), buffer)
  return json(res, 200, { src: `media-desk/files/${name}`, kind: type.startsWith('video/') ? 'video' : 'image' })
}

// ── 口播音频 ──────────────────────────────────────────────────────────────
// 一段一条 wav，按内容哈希缓存；改字才重跑，调停顿不用重跑。

/** 口播相关设置，带默认值。 */
function voiceConf(settings) {
  const raw = settings?.voiceAudio ?? {}
  const qwen = raw.qwen ?? {}
  return {
    backend: raw.backend === 'qwen' ? 'qwen' : 'local',
    python: voicePython(settings),
    modelDir: voiceModelDir(settings),
    threads: Math.max(1, Math.min(8, Number(raw.threads) || 4)),
    seed: Number(raw.seed) || VOICE_SEED,
    qwen: {
      apiKey: String(qwen.apiKey ?? ''),
      baseUrl: String(qwen.baseUrl ?? '').trim(),
      model: String(qwen.model ?? '').trim() || QWEN_TTS_MODEL,
      voice: String(qwen.voice ?? '').trim() || QWEN_TTS_VOICE,
      instruction: String(qwen.instruction ?? '').trim(),
    },
  }
}

/** 同一段文字，换引擎/模型/音色也算「要重做」。 */
function voiceVariant(conf) {
  if (conf.backend !== 'qwen') return 'local'
  return `qwen|${conf.qwen.model}|${conf.qwen.voice}|${conf.qwen.instruction}`
}

/** 按当前设置拿 worker；设置变了就换一个。 */
function voiceWorkerFor(desk, settings) {
  const conf = voiceConf(settings)
  const current = desk.voice
  if (current && current.python === conf.python && current.modelDir === conf.modelDir && current.threads === conf.threads) return current
  if (current) current.stop().catch(() => {})
  const worker = new VoiceWorker({
    python: conf.python,
    modelDir: conf.modelDir,
    threads: conf.threads,
    onLog: (line) => {
      const text = String(line || '').trim()
      if (!text) return
      // 只留最后 40 行，出问题时给人看
      desk.voiceLog.push(text.slice(-400))
      if (desk.voiceLog.length > 40) desk.voiceLog.splice(0, desk.voiceLog.length - 40)
    },
  })
  desk.voice = worker
  return worker
}

/**
 * 把分段配音拼成一条 wav，并给出每段在音轨上的位置。
 * 成片主轨用它：wav 是 PCM，拼接不会像 mp3 那样按帧对齐、累积漂移。
 * @param {object} store - 文档层。
 * @param {object} settings - 设置。
 * @param {string} postId - 帖子 id。
 * @returns {Promise<{file: string, path: string, durationMs: number, marks: object[]}>} 文件和段落时间表。
 */
async function voiceCutAudio(store, settings, postId) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const conf = voiceConf(settings)
  const script = normalizeVoiceScript(post.voiceScript, conf.seed, voiceVariant(conf))
  if (!script) throw Object.assign(new Error(tr('还没有口播稿')), { status: 400 })
  const plan = voicePlan(script).map(row => ({ ...row, path: join(store.filesDir, row.file) })).filter(row => existsSync(row.path))
  if (!plan.length) throw Object.assign(new Error(tr('还没有任何一段的配音，先生成口播')), { status: 400 })
  const name = `voice_cut_${String(postId).replace(/[^\w-]/g, '').slice(-8)}.wav`
  const outPath = join(store.filesDir, name)
  const result = await mergeVoice({ files: plan.map(row => row.path), gaps: plan.map(row => row.gap), outPath, format: 'wav' })
  return { file: `media-desk/files/${name}`, path: outPath, durationMs: Math.round(result.duration * 1000), marks: voiceMarks(script) }
}

/** 发给浏览器的 state：post.voiceScript 一律是结构化版本（老的 {text} 现场拆段）。 */
function withVoiceScripts(state, seed, variant) {
  const posts = state?.posts ?? []
  if (!posts.some(post => post?.voiceScript)) return state
  return {
    ...state,
    posts: posts.map((post) => {
      if (!post?.voiceScript) return post
      const script = normalizeVoiceScript(post.voiceScript, seed, variant)
      return script ? { ...post, voiceScript: script } : post
    }),
  }
}

/** 合成一段并写回帖子。已经合成过、文字没变的直接复用。 */
async function voiceSayOne(store, desk, settings, postId, paraId, options = {}) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const conf = voiceConf(settings)
  const variant = voiceVariant(conf)
  const script = normalizeVoiceScript(post.voiceScript, conf.seed, variant)
  if (!script) throw Object.assign(new Error(tr('还没有口播稿，先生成一份')), { status: 400 })
  const hit = findVoiceParagraph(script, paraId)
  if (!hit) throw Object.assign(new Error(tr('找不到这一段')), { status: 404 })
  const paragraph = hit.paragraph
  const text = String(paragraph.text ?? '').trim()
  if (!text) throw Object.assign(new Error(tr('这一段是空的，先写点字')), { status: 400 })
  const status = voiceStatus(settings)
  if (!status.ok) throw Object.assign(new Error(status.reason), { status: 400 })

  const seed = script.seed
  const hash = voiceHash(text, seed)
  const force = options.force === true
  const take = force ? (paragraph.audio?.take ?? 0) + 1 : (paragraph.audio?.take ?? 0)

  if (!force && paragraph.audio && paragraph.audio.hash === hash && paragraph.audio.file) {
    if (existsSync(join(store.filesDir, paragraph.audio.file))) {
      // 引擎/模型/音色没变才复用；换了就是另一回事
      if ((paragraph.audio.variant || 'local') === variant) return { script, audio: paragraph.audio, cached: true }
    }
  }

  const name = voiceFileName(postId, paragraph.id, hash, take, variant)
  const out = join(store.filesDir, name)
  await mkdir(store.filesDir, { recursive: true })
  let duration = 0
  let characters = 0
  if (conf.backend === 'qwen') {
    if (!conf.qwen.apiKey) throw Object.assign(new Error(tr('云端引擎还没填 API Key')), { status: 400 })
    const result = await qwenSynthesize({ ...conf.qwen, text })
    await writeFile(out, result.bytes)
    characters = result.characters
    duration = await probeAudioDuration(out)
  } else {
    const worker = voiceWorkerFor(desk, settings)
    const result = await worker.say({ text, out, seed })
    duration = Number(result?.dur) || 0
  }
  const audio = {
    file: name,
    dur: duration,
    hash,
    take,
    at: new Date().toISOString(),
    seed,
    backend: conf.backend,
    variant,
    characters,
  }

  const next = await store.mutate(tr('生成口播音频'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!row) return draft
    const value = normalizeVoiceScript(row.voiceScript, seed, voiceVariant(conf))
    const found = value && findVoiceParagraph(value, paragraph.id)
    if (!found) return draft
    found.paragraph.audio = { ...audio }
    row.voiceScript = voiceScriptForStore(value)
    return draft
  }, { undoable: false })

  const updated = (next.posts ?? []).find(row => row.id === postId)
  return { script: normalizeVoiceScript(updated?.voiceScript, seed, voiceVariant(conf)), audio, cached: false }
}

/** 把「还缺音频」的段排成队，后台一段段补。先算好队列再返回，界面一上手就知道有多少段。 */
async function startVoiceJob(store, desk, settings, postId) {
  const running = desk.voiceJobs.get(postId)
  if (running && running.status === 'running') return running
  const conf = voiceConf(settings)
  const seed = conf.seed
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  const script = normalizeVoiceScript(post?.voiceScript, seed, voiceVariant(conf))
  if (!script) throw Object.assign(new Error(tr('还没有口播稿，先生成一份')), { status: 400 })
  const queue = []
  for (const section of script.sections) {
    for (const paragraph of section.paragraphs) {
      if (!String(paragraph.text ?? '').trim()) continue
      const ready = paragraph.audio && !paragraph.stale && !paragraph.swapped && existsSync(join(store.filesDir, paragraph.audio.file))
      if (ready) continue
      queue.push(paragraph.id)
    }
  }
  const job = { postId, status: 'running', total: queue.length, done: 0, failed: 0, current: '', error: '', startedAt: Date.now(), finishedAt: null, cancel: false }
  desk.voiceJobs.set(postId, job)
  if (!queue.length) {
    job.status = 'done'
    job.finishedAt = Date.now()
    return job
  }
  job.promise = (async () => {
    try {
      for (const paraId of queue) {
        if (job.cancel) {
          job.status = 'cancelled'
          return
        }
        job.current = paraId
        try {
          await voiceSayOne(store, desk, settings, postId, paraId)
          job.done += 1
        } catch (err) {
          job.failed += 1
          job.error = err.message
          // 连续失败三次基本是环境问题，停下来别把剩下的都撞一遍
          if (job.failed >= 3) {
            job.status = 'error'
            return
          }
        }
      }
      job.status = job.failed ? 'partial' : 'done'
    } catch (err) {
      job.status = 'error'
      job.error = err.message
    } finally {
      job.current = ''
      job.finishedAt = Date.now()
    }
  })()
  return job
}

function voiceJobView(job) {
  if (!job) return null
  return { status: job.status, total: job.total, done: job.done, failed: job.failed, current: job.current, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt }
}

/** 导出文件名：去掉文件系统不认的字符。 */
function voiceExportName(title, lang) {
  const base = String(title ?? '').replace(/[\\/:*?"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 60)
  const name = base || tr('未命名')
  return lang === 'en' ? `${name} - voice` : `${name}·口播`
}

/**
 * 整篇一次生成：把 40 段揉成一篇连续文本，一次请求合成一条音频。
 * 跟分段模式并存——分段好在能逐段返工，整篇好在段与段之间是同一个语境。
 */
async function voiceWhole(store, desk, settings, postId, options = {}) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const conf = voiceConf(settings)
  if (conf.backend !== 'qwen') throw Object.assign(new Error(tr('整篇生成目前只支持云端引擎')), { status: 400 })
  if (!conf.qwen.apiKey) throw Object.assign(new Error(tr('云端引擎还没填 API Key')), { status: 400 })
  const variant = voiceVariant(conf)
  const script = normalizeVoiceScript(post.voiceScript, conf.seed, variant)
  if (!script) throw Object.assign(new Error(tr('还没有口播稿，先生成一份')), { status: 400 })
  const text = joinWholeText(script)
  if (!text) throw Object.assign(new Error(tr('稿件是空的')), { status: 400 })
  if (text.length > VOICE_WHOLE_MAX) {
    throw Object.assign(new Error(tr('整篇有 {n} 字，超过一次请求的上限（{max} 字），请用分段模式', { n: text.length, max: VOICE_WHOLE_MAX })), { status: 400 })
  }

  const hash = voiceHash(text, conf.seed)
  const force = options.force === true
  const existing = script.whole
  if (!force && existing && existing.hash === hash && existing.variant === variant && existing.file) {
    if (existsSync(join(store.filesDir, existing.file))) return { whole: { ...existing, stale: false } }
  }

  const name = `voice_whole_${String(postId).replace(/[^\w-]/g, '').slice(-8)}_${hash}_${variant.startsWith('qwen') ? 'q' : 'l'}.wav`
  const out = join(store.filesDir, name)
  await mkdir(store.filesDir, { recursive: true })
  const result = await qwenSynthesize({ ...conf.qwen, text })
  await writeFile(out, result.bytes)
  const dur = await probeAudioDuration(out)
  const at = new Date().toISOString()
  const whole = { file: name, dur, hash, variant, characters: result.characters, at }

  await store.mutate(tr('整篇生成'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!row || !row.voiceScript) return draft
    row.voiceScript.whole = { file: name, dur, hash, variant, characters: result.characters, at }
    return draft
  }, { undoable: false })

  return { whole: { ...whole, stale: false } }
}

/** 把整篇音频导出成 mp3（复用合并那套，其实就是单文件转码）。 */
async function voiceWholeExport(store, settings, postId) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const whole = post.voiceScript?.whole
  if (!whole?.file) throw Object.assign(new Error(tr('还没有整篇音频，先生成一次')), { status: 400 })
  const source = join(store.filesDir, whole.file)
  if (!existsSync(source)) throw Object.assign(new Error(tr('整篇音频文件不见了，请重新生成')), { status: 400 })
  const dir = resolveExportDir(settings.exportDir)
  await mkdir(dir, { recursive: true })
  const stem = voiceExportName(post.title || post.voiceScript?.title, currentLang())
  let outPath = join(dir, `${stem}·整篇.mp3`)
  for (let i = 2; existsSync(outPath) && i < 100; i += 1) outPath = join(dir, `${stem}·整篇 ${i}.mp3`)
  const result = await mergeVoice({ files: [source], gaps: [0], outPath })
  return { ...result, whole: true }
}

async function voiceExport(store, desk, settings, postId) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const conf = voiceConf(settings)
  const variant = voiceVariant(conf)
  const script = normalizeVoiceScript(post.voiceScript, conf.seed, variant)
  if (!script) throw Object.assign(new Error(tr('还没有口播稿')), { status: 400 })
  // 文件和静音必须一一对应：先按存在的文件裁一遍，再分别取
  const plan = voicePlan(script).map(row => ({ ...row, path: join(store.filesDir, row.file) })).filter(row => existsSync(row.path))
  const files = plan.map(row => row.path)
  const gaps = plan.map(row => row.gap)
  if (!files.length) throw Object.assign(new Error(tr('还没有任何一段的音频，先点「全部生成」')), { status: 400 })
  const dir = resolveExportDir(settings.exportDir)
  await mkdir(dir, { recursive: true })
  const stem = voiceExportName(post.title || post.voiceScript?.title, currentLang())
  let outPath = join(dir, `${stem}.mp3`)
  for (let i = 2; existsSync(outPath) && i < 100; i += 1) outPath = join(dir, `${stem} ${i}.mp3`)
  const result = await mergeVoice({ files, gaps, outPath })
  await store.mutate(tr('导出播客音频'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === postId)
    if (!row || !row.voiceScript) return draft
    row.voiceScript.lastExport = { path: result.path, duration: result.duration, at: new Date().toISOString(), paragraphs: files.length }
    return draft
  }, { undoable: false })
  return { ...result, paragraphs: files.length, covered: plan.length }
}

function voiceStatusView(desk, settings) {
  const conf = voiceConf(settings)
  const jobs = [...desk.voiceJobs.values()].map(voiceJobView).filter(Boolean)
  if (conf.backend === 'qwen') {
    const ready = Boolean(conf.qwen.apiKey && conf.qwen.baseUrl)
    return {
      ok: ready,
      backend: 'qwen',
      model: conf.qwen.model,
      voice: conf.qwen.voice,
      reason: ready ? '' : tr('云端引擎还没填 API Key 或接口地址'),
      running: false,
      jobs,
      seed: conf.seed,
    }
  }
  // 本地引擎也把选好的云端音色带出去，界面上的「音色：X」才不会显示成未选
  return { ...voiceStatus(settings), backend: 'local', voice: conf.qwen.voice, model: conf.qwen.model, running: Boolean(desk.voice?.running), jobs }
}

// ---------------------------------------------------------------------------
// 风格库：博主 → 视频 → REA Video 拆解
// ---------------------------------------------------------------------------

function creatorNameOf(parsed, typed = '') {
  const given = typeof typed === 'string' ? typed.trim().slice(0, 80) : ''
  if (given) return given
  if (parsed?.handle) return parsed.handle
  try {
    return new URL(parsed.url).hostname.replace(/^www\./, '')
  } catch {
    return creatorPlatformLabel(parsed?.platform)
  }
}

async function addCreatorRoute(store, body) {
  const raw = typeof body.url === 'string' ? body.url.trim() : ''
  const typedName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  const shouldFetchProfile = body.fetchProfile !== false
  let parsed = null
  let profile = null
  let profileError = null
  let name = typedName
  if (raw) {
    // 允许整段分享文案；短链会先跟到最终页面，再判断是主页还是单条内容。
    parsed = await resolveSharedLink(raw)
    if (!parsed) throw Object.assign(new Error(tr('这个链接打不开，请检查一下')), { status: 400 })
    if (parsed.kind === 'post') {
      throw Object.assign(new Error(tr('这是单条 Post 链接，请到「单条 Post」里收藏，并选择博主')), { status: 400 })
    }
    if (shouldFetchProfile) {
      try {
        profile = await fetchCreatorProfile(parsed)
      } catch (err) {
        profileError = String(err?.message ?? err).slice(0, 300)
      }
    }
    name = typedName || profile?.name || creatorNameOf(parsed)
  } else {
    if (!typedName) throw Object.assign(new Error(tr('请贴一个博主主页链接，或者填博主名字')), { status: 400 })
    const known = ['xiaohongshu', 'douyin', 'bilibili', 'youtube', 'tiktok', 'instagram', 'x', 'wechat', 'channels', 'web']
    parsed = { url: '', platform: known.includes(body.platform) ? body.platform : 'web', kind: 'profile', handle: '' }
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 600) : undefined
  const now = new Date().toISOString()
  let result = null
  const state = await store.mutate(tr('收藏博主「{name}」', { name }), (draft) => {
    draft.creators ??= []
    draft.creatorVideos ??= []
    const existing = draft.creators.find(row => sameCreator(row, parsed)
      || (!parsed.url && !row.url && row.platform === parsed.platform && String(row.name).toLowerCase() === name.toLowerCase()))
    if (existing) {
      if (typedName) existing.name = typedName
      else if (profile?.name && (!existing.name || existing.name === existing.handle)) existing.name = profile.name
      if (note !== undefined) existing.note = note
      if (parsed.url) existing.url = parsed.url
      if (parsed.handle) existing.handle = parsed.handle
      if (parsed.url) existing.platform = parsed.platform
      if (profile?.avatar) existing.avatar = profile.avatar
      if (profile?.bio) existing.bio = profile.bio
      if (profile?.name) existing.profileName = profile.name
      if (profile?.followers !== null && profile?.followers !== undefined) existing.followers = profile.followers
      if (profile) existing.profileFetchedAt = now
      existing.updatedAt = now
      result = { creatorId: existing.id, name: existing.name, existing: true, profileFetched: Boolean(profile) }
      return draft
    }
    const creator = {
      id: newId('cr'), name, platform: parsed.platform, handle: parsed.handle || '',
      url: parsed.url, avatar: profile?.avatar || '', bio: profile?.bio || '', followers: profile?.followers ?? null,
      profileName: profile?.name || '',
      note: note ?? '', profileFetchedAt: profile ? now : null, createdAt: now, updatedAt: now,
    }
    draft.creators.unshift(creator)
    result = { creatorId: creator.id, name: creator.name, existing: false, profileFetched: Boolean(profile) }
    return draft
  })
  let finalState = state
  let linkedCount = 0
  let matchError = null
  if (body.matchInspirations !== false && result?.creatorId) {
    try {
      const matched = await reconcileCreatorMatches(store, result.creatorId)
      finalState = matched.state
      linkedCount = matched.linked
    } catch (err) {
      matchError = String(err?.message ?? err).slice(0, 300)
    }
  }
  return { ...result, profileError, matchError, linkedCount, state: finalState }
}

async function updateCreatorRoute(store, body) {
  const id = String(body.id || '')
  const state = await store.read()
  const current = (state.creators ?? []).find(row => row.id === id)
  if (!current) throw Object.assign(new Error(tr('找不到这个博主')), { status: 404 })
  const shouldFetchProfile = body.fetchProfile !== false
  let nextUrl = current.url
  let nextPlatform = current.platform
  let nextHandle = current.handle
  let nextAvatar = current.avatar
  let nextBio = current.bio
  let nextFollowers = current.followers
  let nextFetchedAt = current.profileFetchedAt
  let nextProfileName = current.profileName || ''
  let profile = null
  let profileError = null
  if (typeof body.url === 'string' && body.url.trim() && body.url.trim() !== current.url) {
    const parsed = await resolveSharedLink(body.url)
    if (!parsed) throw Object.assign(new Error(tr('这个链接打不开，请检查一下')), { status: 400 })
    if (parsed.kind === 'post') {
      throw Object.assign(new Error(tr('博主主页只能填主页链接；单条 Post 请挂在视频下')), { status: 400 })
    }
    nextUrl = parsed.url
    nextPlatform = parsed.platform
    nextHandle = parsed.handle || ''
    if (shouldFetchProfile) {
      try {
        profile = await fetchCreatorProfile(parsed)
        if (profile) {
          nextAvatar = profile.avatar || nextAvatar
          nextBio = profile.bio || nextBio
          if (profile.name) nextProfileName = profile.name
          if (profile.followers !== null && profile.followers !== undefined) nextFollowers = profile.followers
          nextFetchedAt = new Date().toISOString()
        }
      } catch (err) {
        profileError = String(err?.message ?? err).slice(0, 300)
      }
    }
  }
  let nextName
  if (typeof body.name === 'string') {
    nextName = body.name.trim().slice(0, 80)
    if (!nextName) throw Object.assign(new Error(tr('博主需要一个名字')), { status: 400 })
  } else if (profile?.name && (!current.name || current.name === current.handle)) {
    nextName = profile.name
  }
  const nextNote = typeof body.note === 'string' ? body.note.trim().slice(0, 600) : current.note
  const now = new Date().toISOString()
  const updated = await store.mutate(tr('更新博主「{name}」', { name: current.name }), (draft) => {
    const creator = (draft.creators ?? []).find(row => row.id === id)
    if (creator) Object.assign(creator, {
      ...(nextName !== undefined ? { name: nextName } : {}),
      url: nextUrl, platform: nextPlatform, handle: nextHandle, note: nextNote,
      avatar: nextAvatar, bio: nextBio || '', followers: nextFollowers ?? null,
      profileName: nextProfileName, profileFetchedAt: nextFetchedAt ?? null, updatedAt: now,
    })
    return draft
  })
  let finalState = updated
  let linkedCount = 0
  let matchError = null
  if (body.matchInspirations === true) {
    try {
      const matched = await reconcileCreatorMatches(store, id)
      finalState = matched.state
      linkedCount = matched.linked
    } catch (err) {
      matchError = String(err?.message ?? err).slice(0, 300)
    }
  }
  return { creatorId: id, profileFetched: Boolean(profile), profileError, matchError, linkedCount, state: finalState }
}

async function deleteCreatorRoute(store, body) {
  const id = String(body.id || '')
  const state = await store.read()
  const creator = (state.creators ?? []).find(row => row.id === id)
  if (!creator) throw Object.assign(new Error(tr('找不到这个博主')), { status: 404 })
  const next = await store.mutate(tr('删除博主「{name}」', { name: creator.name }), (draft) => {
    draft.creators = (draft.creators ?? []).filter(row => row.id !== id)
    draft.creatorVideos = (draft.creatorVideos ?? []).filter(row => row.creatorId !== id)
    for (const item of draft.items ?? []) {
      if (Array.isArray(item.creatorIds) && item.creatorIds.includes(id)) {
        item.creatorIds = item.creatorIds.filter(creatorId => creatorId !== id)
      }
    }
    return draft
  })
  return { creatorId: id, state: next }
}

async function matchCreatorInspirationsRoute(store, body) {
  const id = String(body.id || body.creatorId || '')
  const state = await store.read()
  if (!(state.creators ?? []).some(row => row.id === id)) {
    throw Object.assign(new Error(tr('找不到这个博主')), { status: 404 })
  }
  const matched = await reconcileCreatorMatches(store, id, { hydrate: body.hydrate !== false })
  return { creatorId: id, linked: matched.linked, hydrated: matched.hydrated, state: matched.state }
}

async function unlinkCreatorItemRoute(store, body) {
  const creatorId = String(body.creatorId || '')
  const itemId = String(body.itemId || '')
  const result = await unlinkCreatorInspiration(store, creatorId, itemId)
  return { creatorId, itemId, state: result.state }
}

async function addCreatorVideoRoute(store, desk, body) {
  const creatorId = String(body.creatorId || '')
  const rawUrl = typeof body.url === 'string' ? body.url.trim() : ''
  if (!rawUrl) throw Object.assign(new Error(tr('请贴一条视频链接，或包含链接的分享文案')), { status: 400 })
  if (!extractUrl(rawUrl)) throw Object.assign(new Error(tr('没找到链接，请贴一条视频链接或包含链接的分享文案')), { status: 400 })
  const state = await store.read()
  const creator = (state.creators ?? []).find(row => row.id === creatorId)
  if (!creator) throw Object.assign(new Error(tr('先选一个博主')), { status: 400 })
  const parsed = await resolveSharedLink(rawUrl)
  if (!parsed) throw Object.assign(new Error(tr('这个链接打不开，请检查一下')), { status: 400 })
  if (parsed.kind === 'profile') {
    throw Object.assign(new Error(tr('这是博主主页链接，请贴单条视频或 Post 的链接')), { status: 400 })
  }
  const sourceKey = linkKey(parsed.url)
  const duplicate = (state.creatorVideos ?? []).find(row =>
    row.sourceKey ? row.sourceKey === sourceKey : linkKey(row.url) === linkKey(parsed.url))
  if (duplicate) {
    const other = (state.creators ?? []).find(row => row.id === duplicate.creatorId)
    throw Object.assign(new Error(tr('这条视频已经挂在「{name}」下了', { name: other?.name ?? tr('另一位博主') })), { status: 409 })
  }
  const now = new Date().toISOString()
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : ''
  const video = {
    id: newId('cv'), creatorId, title, url: parsed.url, platform: parsed.platform,
    sourceKey,
    clip: { status: 'queued', platform: parsed.platform, sourceUrl: parsed.url },
    analysis: null, createdAt: now, updatedAt: now,
  }
  const next = await store.mutate(tr('收藏视频《{title}》', { title: title || creator.name }), (draft) => {
    draft.creatorVideos ??= []
    draft.creatorVideos.unshift(video)
    const owner = (draft.creators ?? []).find(row => row.id === creatorId)
    if (owner) owner.updatedAt = now
    return draft
  })
  // 先让视频条目出现在库里，再在后台抓原视频；失败只影响这条，不影响收藏动作。
  startCreatorClip(store, desk, video.id).catch(() => {})
  return { videoId: video.id, creatorId, creatorName: creator.name, state: next }
}

async function deleteCreatorVideoRoute(store, body) {
  const id = String(body.id || '')
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === id)
  if (!video) throw Object.assign(new Error(tr('找不到这条视频')), { status: 404 })
  const next = await store.mutate(tr('删除视频《{title}》', { title: video.title || tr('未命名视频') }), (draft) => {
    draft.creatorVideos = (draft.creatorVideos ?? []).filter(row => row.id !== id)
    return draft
  })
  return { videoId: id, state: next }
}

/**
 * 把一条已关联的灵感提升为可拆解的素材：素材本体仍是那条灵感，
 * creatorVideos 只补一条派生任务记录；界面按 sourceKey 合并成一张卡。
 */
async function creatorVideoFromSourceRoute(store, body) {
  const creatorId = String(body.creatorId || '')
  const itemId = String(body.itemId || '')
  const state = await store.read()
  const creator = (state.creators ?? []).find(row => row.id === creatorId)
  if (!creator) throw Object.assign(new Error(tr('找不到这个博主')), { status: 404 })
  const item = (state.items ?? []).find(row => row.id === itemId)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  if (!(item.creatorIds ?? []).includes(creatorId)) {
    throw Object.assign(new Error(tr('先把这条灵感关联到博主')), { status: 400 })
  }
  if (!item.clip?.video?.src) {
    throw Object.assign(new Error(tr('这条灵感里没有可拆解的视频')), { status: 400 })
  }
  const sourceUrl = itemSourceUrl(item)
  if (!sourceUrl) throw Object.assign(new Error(tr('这条灵感没有可用的链接')), { status: 400 })
  let sourceKey = String(item.sourceKey || '')
  if (!sourceKey) sourceKey = await resolveSourceKey(sourceUrl).catch(() => '')
  if (!sourceKey) throw Object.assign(new Error(tr('没能识别这条素材的来源')), { status: 400 })
  const existing = (state.creatorVideos ?? []).find(video =>
    video.creatorId === creatorId && (video.sourceKey === sourceKey || linkKey(video.url) === sourceKey))
  if (existing) {
    if (item.sourceKey === sourceKey && existing.sourceKey === sourceKey) {
      return { videoId: existing.id, creatorId, reused: true, sourceKey, state }
    }
    const next = await store.mutate(tr('补上素材来源标识'), (draft) => {
      const source = (draft.items ?? []).find(row => row.id === itemId)
      if (source) source.sourceKey = sourceKey
      const video = (draft.creatorVideos ?? []).find(row => row.id === existing.id)
      if (video) video.sourceKey = sourceKey
      return draft
    }, { undoable: false })
    return { videoId: existing.id, creatorId, reused: true, sourceKey, state: next }
  }
  const platform = item.clip.platform || parseLink(sourceUrl)?.platform || 'web'
  const now = new Date().toISOString()
  const video = {
    id: newId('cv'), creatorId,
    title: item.clip.title || item.title || '',
    url: sourceUrl, platform,
    clip: { ...structuredClone(item.clip), status: 'done' },
    analysis: null, sourceKey, sourceItemId: item.id,
    createdAt: now, updatedAt: now,
  }
  const next = await store.mutate(tr('从灵感生成拆解《{title}》', { title: video.title || creator.name }), (draft) => {
    draft.creatorVideos ??= []
    draft.creatorVideos.unshift(video)
    const source = (draft.items ?? []).find(row => row.id === itemId)
    if (source) source.sourceKey = sourceKey
    return draft
  })
  return { videoId: video.id, creatorId, reused: false, sourceKey, state: next }
}

/** 后台抓原视频。和灵感剪藏的区别：只要视频本体，不做 ASR/OCR；逐字稿由 REA Video 自己产出。 */
async function startCreatorClip(store, desk, id) {
  if (!id) throw Object.assign(new Error(tr('缺少视频')), { status: 400 })
  if (desk.creatorClips.has(id)) return { started: false, running: true }
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === id)
  if (!video) throw Object.assign(new Error(tr('找不到这条视频')), { status: 404 })
  if (!/^https?:\/\//.test(String(video.url ?? ''))) throw Object.assign(new Error(tr('这条视频没有可用的链接')), { status: 400 })
  desk.creatorClips.set(id, { startedAt: new Date().toISOString() })
  const startedAt = new Date().toISOString()
  await store.mutate(tr('抓取视频《{title}》', { title: video.title || tr('未命名视频') }), (draft) => {
    const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
    if (row) row.clip = { status: 'running', platform: row.platform, sourceUrl: row.url, startedAt }
    return draft
  }, { undoable: false })
  ;(async () => {
    const finish = async (patch, label) => store.mutate(label, (draft) => {
      const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
      if (!row) return draft
      const now = new Date().toISOString()
      row.clip = patch
      if (patch.platform) row.platform = patch.platform
      if (patch.title && !row.title) row.title = String(patch.title).slice(0, 200)
      row.updatedAt = now
      return draft
    }, { undoable: false })
    try {
      const settings = await desk.settings.read()
      const clip = await buildClip({
        url: video.url, itemId: id, filesDir: store.filesDir, settings, fallbackTitle: video.title,
        purpose: 'footage',
        onStage: partial => finish(partial, tr('抓取视频：原视频就绪')),
      })
      await finish(clip, tr('抓取视频完成'))
    } catch (err) {
      await finish({ status: 'error', platform: video.platform, sourceUrl: video.url, error: err.message, fetchedAt: new Date().toISOString() }, tr('抓取视频失败')).catch(() => {})
    } finally {
      desk.creatorClips.delete(id)
    }
  })()
  return { started: true, running: true }
}

async function retryCreatorClipRoute(store, desk, body) {
  const id = String(body.id || '')
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === id)
  if (!video) throw Object.assign(new Error(tr('找不到这条视频')), { status: 404 })
  if (desk.creatorClips.has(id)) return { started: false, running: true, state }
  await startCreatorClip(store, desk, id)
  return { started: true, state: await store.read() }
}

async function downloadCreatorVideo(store, clip, dir) {
  const src = String(clip?.video?.src ?? '')
  if (!src) throw Object.assign(new Error(tr('原视频还没抓下来，先等抓取完成')), { status: 400 })
  if (src.startsWith('media-desk/files/')) {
    const local = join(store.filesDir, src.slice('media-desk/files/'.length))
    if (!existsSync(local)) throw Object.assign(new Error(tr('原视频文件不见了，重新抓取后再试')), { status: 400 })
    return local
  }
  const res = await fetch(src, { signal: AbortSignal.timeout(180_000) })
  if (!res.ok) throw Object.assign(new Error(tr('下载原视频失败（{status}）', { status: res.status })), { status: 502 })
  const type = String(res.headers.get('content-type') || '').toLowerCase()
  const ext = /webm/.test(type) ? '.webm' : /quicktime/.test(type) ? '.mov' : '.mp4'
  const file = join(dir, `source${ext}`)
  await writeFile(file, Buffer.from(await res.arrayBuffer()))
  return file
}

async function startCreatorAnalysisRoute(ctx, store, desk, body) {
  const id = String(body.id || '')
  if (!id) throw Object.assign(new Error(tr('缺少视频')), { status: 400 })
  if (desk.creatorJobs.has(id)) return { started: false, running: true, state: await store.read() }
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === id)
  if (!video) throw Object.assign(new Error(tr('找不到这条视频')), { status: 404 })
  if (video.analysis?.status === 'done' && !body.force) return { started: false, done: true, state }
  if (video.clip?.status === 'running' || video.clip?.status === 'queued') {
    throw Object.assign(new Error(tr('原视频还在抓取中，等它完成再拆解')), { status: 409 })
  }
  if (!video.clip?.video?.src) throw Object.assign(new Error(tr('这条链接里没有可用的视频')), { status: 400 })
  if (!reaBinary()) throw Object.assign(new Error(tr('还没找到 rea-video 命令，先安装 REA Video Skill 的 CLI')), { status: 400 })
  const lang = currentLang() === 'en' ? 'en' : 'zh'
  const startedAt = new Date().toISOString()
  desk.creatorJobs.set(id, { startedAt, lang })
  const next = await store.mutate(tr('拆解视频《{title}》', { title: video.title || tr('未命名视频') }), (draft) => {
    const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
    if (row) {
      row.analysis = { status: 'running', engine: 'rea-video', lang, startedAt, finishedAt: null, error: null }
      row.updatedAt = startedAt
    }
    return draft
  }, { undoable: false })
  ;(async () => {
    try {
      await withLang(lang, () => runCreatorAnalysis(ctx, store, id, lang))
    } catch (err) {
      const at = new Date().toISOString()
      await store.mutate(tr('REA 拆解失败'), (draft) => {
        const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
        if (row) row.analysis = { ...(row.analysis ?? {}), status: 'error', error: err.message, finishedAt: at }
        return draft
      }, { undoable: false }).catch(() => {})
    } finally {
      desk.creatorJobs.delete(id)
    }
  })()
  return { started: true, state: next }
}

/** REA Video 负责事实拆解，模型只做用户要的「爆点 / 共鸣 / 结构 / 表达」归纳；模型不可用时用确定性保底。 */
async function runCreatorAnalysis(ctx, store, id, lang) {
  let dir = null
  try {
    const state = await store.read()
    const video = (state.creatorVideos ?? []).find(row => row.id === id)
    if (!video) return
    const creator = (state.creators ?? []).find(row => row.id === video.creatorId) ?? null
    dir = await mkdtemp(join(tmpdir(), 'desk-rea-'))
    const videoFile = await downloadCreatorVideo(store, video.clip, dir)
    const outDir = join(store.root, 'creators', id, `rea-${Date.now()}`)
    await mkdir(outDir, { recursive: true })
    await runReaDecompose({ videoFile, outDir, lang })
    const raw = JSON.parse(await readFile(join(outDir, 'breakdown.json'), 'utf8'))
    const rea = extractReaBreakdown(raw)
    let insights = null
    let insightSource = 'fallback'
    let model = ''
    let modelError = ''
    try {
      const { system, user } = creatorInsightPrompts(video, creator, rea)
      const answer = await callModel(ctx, {
        system, user, maxTokens: 3500, signal: AbortSignal.timeout(240_000),
      })
      insights = normalizeCreatorInsights(extractJson(answer.text), rea, { lang })
      insightSource = 'model'
      model = answer.model || ''
    } catch (err) {
      modelError = String(err?.message ?? err).slice(0, 400)
      insights = normalizeCreatorInsights(null, rea, { lang })
    }
    const finishedAt = new Date().toISOString()
    const reportPath = join(outDir, 'report.html')
    await store.mutate(tr('REA 拆解完成'), (draft) => {
      const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
      if (!row) return draft
      row.analysis = {
        status: 'done', engine: 'rea-video', engineVersion: rea.toolVersion, lang,
        startedAt: row.analysis?.startedAt ?? finishedAt, finishedAt,
        outDir, reportPath: existsSync(reportPath) ? reportPath : '',
        rea, insights, insightSource, model, modelError,
        error: null,
      }
      row.updatedAt = finishedAt
      return draft
    }, { undoable: false })
  } catch (err) {
    const at = new Date().toISOString()
    await store.mutate(tr('REA 拆解失败'), (draft) => {
      const row = (draft.creatorVideos ?? []).find(entry => entry.id === id)
      if (row) {
        row.analysis = {
          ...(row.analysis ?? {}), status: 'error', engine: 'rea-video', lang,
          error: String(err?.message ?? err).slice(0, 1000), finishedAt: at,
        }
        row.updatedAt = at
      }
      return draft
    }, { undoable: false })
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function creatorVideoView(store, desk, id) {
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === id)
  if (!video) throw Object.assign(new Error(tr('找不到这条视频')), { status: 404 })
  return { video, live: { clip: desk.creatorClips.has(id), analysis: desk.creatorJobs.has(id) } }
}

async function openCreatorReportRoute(store, body) {
  const state = await store.read()
  const video = (state.creatorVideos ?? []).find(row => row.id === String(body.id || ''))
  const path = video?.analysis?.reportPath
  if (!path || !existsSync(path)) throw Object.assign(new Error(tr('完整报告还没生成')), { status: 400 })
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  await new Promise((resolve, reject) => execFile(command, [path], (err) => {
    if (err) reject(Object.assign(new Error(tr('打开完整报告失败：{error}', { error: err.message })), { status: 500 }))
    else resolve()
  }))
  return { path }
}

/** 进程重启后内存里的后台任务没了：把还标着 running 的博主视频标成中断，避免界面一直转圈。 */
async function healCreatorJobs(store, desk, current) {
  const stale = (current?.creatorVideos ?? []).filter(video =>
    (video.clip?.status === 'running' && !desk.creatorClips.has(video.id))
    || (video.analysis?.status === 'running' && !desk.creatorJobs.has(video.id)))
  if (!stale.length) return current
  const ids = new Set(stale.map(row => row.id))
  return store.mutate(tr('恢复中断的博主视频任务'), (draft) => {
    const now = new Date().toISOString()
    for (const video of draft.creatorVideos ?? []) {
      if (!ids.has(video.id)) continue
      if (video.clip?.status === 'running' && !desk.creatorClips.has(video.id)) {
        video.clip = { ...video.clip, status: 'error', error: tr('上一次抓取被中断了，点重试再抓一次'), fetchedAt: now }
      }
      if (video.analysis?.status === 'running' && !desk.creatorJobs.has(video.id)) {
        video.analysis = { ...video.analysis, status: 'error', error: tr('上一次拆解被中断了，点重新拆解再试'), finishedAt: now }
      }
      video.updatedAt = now
    }
    return draft
  }, { undoable: false })
}

/** 进程重启/插件重载后内存里的剪藏任务没了：把还标着 running 的条目改成可重试的错误，别让前端一直转圈。 */
export async function healClipJobs(store, desk, current) {
  const stale = (current?.items ?? []).filter(item => item.clip?.status === 'running' && !desk.clips.has(item.id))
  if (!stale.length) return current
  const ids = new Set(stale.map(row => row.id))
  return store.mutate(tr('恢复中断的剪藏任务'), (draft) => {
    const now = new Date().toISOString()
    for (const item of draft.items ?? []) {
      if (!ids.has(item.id)) continue
      item.clip = {
        ...item.clip,
        status: 'error',
        stage: '',
        error: tr('上一次剪藏被中断了，点重试再抓一次'),
        ...(item.clip?.video && !item.clip?.transcript ? { transcriptError: tr('上一次剪藏被中断了，点重试再抓一次') } : {}),
        fetchedAt: now,
      }
    }
    return draft
  }, { undoable: false })
}

/** 旧版整段分享文案被记成笔记、现已补成链接的条目：状态读到时顺手开始补抓。 */
async function resumeRepairedItems(ctx, store, desk, current) {
  const pending = (current?.items ?? []).filter(item => item.autoClip && !item.clip && item.url)
  if (!pending.length) return current
  const state = await store.mutate(tr('恢复旧分享链接的剪藏'), (draft) => {
    for (const item of draft.items ?? []) {
      if (item.autoClip) delete item.autoClip
    }
    return draft
  }, { undoable: false })
  for (const item of pending) startClip(ctx, store, desk, item.id).catch(() => {})
  return state
}

/** 分享接口的纯文本 / JSON 错误响应：Agent 直接读时不至于看到一坨 HTML。 */
function shareError(res, req, url, status, message) {
  if (url?.searchParams?.get('format') === 'json') return json(res, status, { error: message })
  const body = `${message}\n`
  res.statusCode = status
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  if (req?.method === 'HEAD') return res.end()
  return res.end(body)
}

/** 把一条内容的视频/图片和全部文本冻结进本地临时快照，返回短链。 */
async function createShareRoute(store, body, req) {
  const id = String(body?.id || '').trim()
  if (!id) throw Object.assign(new Error(tr('缺少条目')), { status: 400 })
  const state = await store.read()
  const item = state.items?.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const origin = mediaToken.origin(req)
  const created = await createShare({
    root: join(store.root, 'shares'),
    item,
    customTags: state.customTags ?? [],
    filesDir: store.filesDir,
    origin,
    now: new Date(),
  })
  return shareClientPayload({ share: created.share, dir: created.dir, origin, includeItem: false })
}

/** GET /media-desk/share/<token>：默认 Markdown 全文，?format=json 给结构化快照。 */
async function serveShare(req, res, url, store) {
  const info = sharePathInfo(url)
  if (!info) return shareError(res, req, url, 404, tr('分享不存在或已清理'))
  const root = join(store.root, 'shares')
  const loaded = await readShare(root, info.token)
  if (!loaded) return shareError(res, req, url, 404, tr('分享不存在或已清理'))
  const { share, dir } = loaded
  if (shareExpired(share)) {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    return shareError(res, req, url, 410, tr('这个分享已过期'))
  }
  const origin = mediaToken.origin(req)
  if (info.file) {
    const asset = (share.assets ?? []).find(row => row.available && row.file === info.file)
    if (!asset || !/^[\w.-]+$/.test(info.file)) return shareError(res, req, url, 404, tr('文件不存在'))
    return sendFile(req, res, join(dir, 'media', info.file))
  }
  if (url.searchParams.get('format') === 'json') {
    return json(res, 200, shareClientPayload({ share, dir, origin, includeItem: true }))
  }
  const body = buildShareMarkdown({ item: share.item, share, origin, dir })
  res.statusCode = 200
  res.setHeader('content-type', 'text/markdown; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('content-length', Buffer.byteLength(body))
  if (req.method === 'HEAD') return res.end()
  return res.end(body)
}

async function route(ctx, store, desk, req, res) {
  const url = new URL(req.url || '/', 'http://local')
  const path = url.pathname.replace(/^\/media-desk\/?/, '')
  const method = req.method || 'GET'

  if ((method === 'GET' || method === 'HEAD') && path.startsWith('assets/')) {
    const name = path.slice('assets/'.length)
    if (!/^[\w.-]+$/.test(name)) return json(res, 400, { error: tr('路径无效') })
    return sendFile(req, res, join(ASSETS_DIR, name))
  }
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('files/')) {
    const name = path.slice('files/'.length)
    if (!/^[\w.-]+$/.test(name)) return json(res, 400, { error: tr('路径无效') })
    await store.read()
    return sendFile(req, res, join(store.filesDir, name))
  }
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('share/')) {
    return serveShare(req, res, url, store)
  }
  if (method === 'GET') {
    if (path === 'state') {
      if (!desk.settled) { desk.settled = true; await desk.producer.settleAll().catch(() => {}) }
      let state = await syncAgIfNeeded(store)
      state = await healCreatorJobs(store, desk, state)
      state = await healClipJobs(store, desk, state)
      state = await resumeRepairedItems(ctx, store, desk, state)
      // 自定义标签没初始化过就补上默认几类
      if (!(state.customTags ?? []).length) state = await store.mutate('初始化自定义标签', draft => (ensureCustomTags(draft), draft), { undoable: false })
      // 示例数据跟着界面语言走；用户自己的内容不动
      if (samplesNeedLocale(state, currentLang())) state = await store.mutate('', draft => (localizeSamples(draft, currentLang()), draft), { undoable: false })
      // 老帖子的参考/片源还挤在一个列表里：把纯片源挪到 footageIds（只做一次）
      if ((state.posts ?? []).some(post => legacyPostPatch(post, state.items))) {
        state = await store.mutate(tr('整理参考与片源'), (draft) => {
          for (const post of draft.posts ?? []) {
            const patch = legacyPostPatch(post, draft.items)
            if (patch) Object.assign(post, patch)
          }
          return draft
        }, { undoable: false })
      }
      return json(res, 200, { state: withVoiceScripts(state, VOICE_SEED, voiceVariant(voiceConf(await desk.settings.read()))), media: { base: mediaToken.base(req), token: mediaToken.token }, model: engineLabel(ctx), modelOk: modelStatus.ok, modelError: modelStatus.error, canUndo: store.undo.length > 0, reaAvailable: Boolean(reaBinary()) })
    }
    if (path === 'production') {
      const id = url.searchParams.get('id') ?? ''
      await desk.producer.settle(id)
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      return json(res, 200, { production: item?.production ?? null, status: item?.status, live: desk.producer.status(id) })
    }
    if (path === 'creator-video') {
      const id = url.searchParams.get('id') ?? ''
      return json(res, 200, await creatorVideoView(store, desk, id))
    }
    if (path === 'clip') {
      const id = url.searchParams.get('id') ?? ''
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      return json(res, 200, { clip: item?.clip ?? null, live: desk.clips.get(id) ?? null })
    }
    if (path === 'settings') return json(res, 200, { ...publicSettings(await desk.settings.read(), Boolean(imageTool(ctx))), defaultExportDir: defaultExportDir() })
    if (path === 'models') {
      if (url.searchParams.get('refresh') === '1') {
        resetModelRouteCache()
        resetAgyStatusCache()
      }
      // 列出 Harness 里已接的提供方和它们公布的模型，给工作台的助手 / 初稿模型选择器用
      const llm = ctx.get('llm')
      const providers = llm ? await llm.listProviders() : []
      const settings = await desk.settings.read()
      const settled = await Promise.allSettled(providers.map(async p => ({
        provider: p.id, name: p.name,
        models: (await llm.listModels(p.id)).map(m => {
          const badge = modelBadgeText(m.badge)
          return { id: m.id, name: m.name || m.id, ...(badge ? { badge } : {}) }
        }),
      })))
      // 初稿现在会用哪个模型：设置里点名的 > 自动挑的 Gemini > 本机 Antigravity (agy) > 直连 Gemini API > 助手默认
      const draft = await resolveDraftBackend(ctx, settings)
      const assistant = modelInfo(ctx)
      const agy = agyBinary()
      const localSignedIn = agy ? await agySignedIn(agy) : false
      const localModels = localSignedIn ? await agyModels(agy) : []
      return json(res, 200, {
        providers: settled.filter(r => r.status === 'fulfilled').map(r => r.value).filter(p => p.models.length),
        default: defaultSelection(ctx),
        current: assistantModelOverride(),
        draft: {
          configured: settings.draft ?? null,
          route: draft ? { backend: draft.kind, provider: draft.provider, model: draft.model, label: draft.label, effort: draft.effort, source: draft.source } : null,
          local: agy
            ? { available: true, signedIn: localSignedIn, bin: agy, models: localModels }
            : { available: false, signedIn: false, bin: '', models: [] },
          gemini: { hasKey: Boolean(String(settings.draft?.gemini?.apiKey || '').trim()), model: String(settings.draft?.gemini?.model || '') },
          fallback: assistant ? { provider: assistant.provider, model: assistant.model, label: assistant.label } : null,
        },
      })
    }
    if (path === 'insights') return json(res, 200, computeInsights(await store.read()))
    if (path === 'monid/status') return json(res, 200, await monidStatus(desk.monid))
    if (path === 'version') return json(res, 200, await desk.versionCheck.read())
    if (path === 'draft/import-files') {
      return json(res, 200, await listDraftImports(store, desk, url.searchParams.get('id') ?? ''))
    }
    return json(res, 404, { error: tr('接口不存在') })
  }
  if (method !== 'POST') return json(res, 405, { error: tr('不支持的方法') })

  // 所有写操作都拒绝跨站请求
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return json(res, 403, { error: tr('拒绝跨站请求') })

  if (path === 'upload') return handleUpload(req, store, res)
  const body = await readJson(req)
  switch (path) {
    case 'ops': {
      const label = typeof body.label === 'string' ? body.label : tr('操作')
      const result = await store.mutate(label, (draft) => {
        const applied = applyOps(draft, body.ops)
        return { ...applied, state: draft }
      }, { undoable: body.undoable !== false })
      return json(res, 200, result)
    }
    case 'undo': {
      const label = await store.undoLast()
      return json(res, 200, { label, state: await store.read(), canUndo: store.undo.length > 0 })
    }
    case 'chat': return json(res, 200, await chatTurn(ctx, store, desk, body))
    case 'chat/clear': {
      const state = await store.mutate('清空对话', (draft) => { draft.chat = []; return draft }, { undoable: false })
      return json(res, 200, { state })
    }
    case 'produce': {
      const started = await desk.producer.start(String(body.id), { withImages: body.withImages })
      return json(res, 200, { started, state: await store.read() })
    }
    case 'produce/cancel':
      await desk.producer.cancel(String(body.id))
      return json(res, 200, { ok: true })
    case 'produce/regen':
      await desk.producer.regenerate(String(body.id), body.target)
      return json(res, 200, { state: await store.read() })
    case 'produce/save': {
      const settings = await desk.settings.read()
      const state = await store.read()
      const item = state.items.find(row => row.id === body.id)
      if (!item?.production?.article) return json(res, 400, { error: tr('还没有可以保存的成稿') })
      await store.read()
      // 视频封面由浏览器合成（画面叠大字），这里只接受 JPEG
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(body.videoCover ?? '')
      const videoCover = match ? Buffer.from(match[1], 'base64') : null
      if (videoCover && !(videoCover[0] === 0xff && videoCover[1] === 0xd8)) return json(res, 400, { error: tr('封面不是有效的图片') })
      const saved = await saveProduction(item.production, { filesDir: store.filesDir, exportDir: resolveExportDir(settings.exportDir), videoCover })
      const next = await store.mutate('保存成稿', (draft) => {
        const target = draft.items.find(row => row.id === body.id)
        if (target?.production) {
          target.production.savedPath = saved.path
          target.production.savedHashes = saved.hashes
          target.production.savedAt = new Date().toISOString()
        }
        return draft
      }, { undoable: false })
      return json(res, 200, { ...saved, state: next })
    }
    case 'produce/reveal': {
      // 路径只取自保存记录，不接受请求里传来的路径
      const state = await store.read()
      const path = state.items.find(row => row.id === body.id)?.production?.savedPath
      if (!path) return json(res, 400, { error: tr('还没有保存过') })
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      execFile(command, [path], () => {})
      return json(res, 200, { path })
    }
    case 'share/item': return json(res, 200, await createShareRoute(store, body, req))
    case 'style/extract': return json(res, 200, await extractStyle(ctx, store, body))
    case 'creator/add': return json(res, 200, await addCreatorRoute(store, body))
    case 'creator/update': return json(res, 200, await updateCreatorRoute(store, body))
    case 'creator/delete': return json(res, 200, await deleteCreatorRoute(store, body))
    case 'creator/match': return json(res, 200, await matchCreatorInspirationsRoute(store, body))
    case 'creator/unlink-item': return json(res, 200, await unlinkCreatorItemRoute(store, body))
    case 'creator-video/add': return json(res, 200, await addCreatorVideoRoute(store, desk, body))
    case 'creator-video/from-source': return json(res, 200, await creatorVideoFromSourceRoute(store, body))
    case 'creator-video/delete': return json(res, 200, await deleteCreatorVideoRoute(store, body))
    case 'creator-video/analyze': return json(res, 200, await startCreatorAnalysisRoute(ctx, store, desk, body))
    case 'creator-video/clip': return json(res, 200, await retryCreatorClipRoute(store, desk, body))
    case 'creator-video/open-report': return json(res, 200, await openCreatorReportRoute(store, body))
    case 'monid/import': return json(res, 200, await importAccountRoute(ctx, store, desk, body))
    case 'settings': {
      const before = modelInfo(ctx)
      const updated = await desk.settings.update(body)
      setAssistantModel(updated.assistant)
      // 初稿模型可能换过，模型目录和本机 Gemini 的登录状态都重新看一次
      resetModelRouteCache()
      resetAgyStatusCache()
      resetGeminiHealth()
      const after = modelInfo(ctx)
      // 换了模型，上一个模型的失败状态不再算数
      if (before?.provider !== after?.provider || before?.model !== after?.model) Object.assign(modelStatus, { ok: null, error: null })
      const draft = await resolveDraftBackend(ctx, updated)
      return json(res, 200, {
        ...publicSettings(updated, Boolean(imageTool(ctx))),
        defaultExportDir: defaultExportDir(),
        assistantEffective: modelInfo(ctx)?.label ?? null,
        draftEffective: draft ? { backend: draft.kind, provider: draft.provider, model: draft.model, label: draft.label, effort: draft.effort, source: draft.source } : null,
      })
    }
    case 'settings/test': {
      const settings = await desk.settings.read()
      if (!desk.producer.ready(settings)) return json(res, 400, { error: tr(settings.image.source === 'tool' ? '未找到订阅生图工具，或默认执行器不支持直接调用；请检查插件和执行器后刷新工作台' : '先填好接口地址、模型和密钥') })
      await store.read()
      const { buffer, ext } = await desk.producer.generate(settings.image, 'A single paper boat on calm water, black and white pencil line art sketch, plain white paper background, no text.')
      const name = `${newId('t')}${ext}`
      await writeFile(join(store.filesDir, name), buffer)
      return json(res, 200, { src: `media-desk/files/${name}` })
    }
    case 'capture-url': return json(res, 200, await addFromUrl(ctx, store, desk, body))
    case 'post/polish': return json(res, 200, await polishPost(ctx, store, body))
    case 'video/card-gen': return json(res, 200, await generateVideoCard(ctx, store, desk, String(body.postId || '')))
    case 'video/prepare': return json(res, 200, await startVideoPrepare(ctx, store, desk, body))
    case 'video/review': return json(res, 200, await saveVideoReview(store, body))
    case 'video/prepare-job': {
      const job = desk.prepareJobs.get(String(body.postId || ''))
      return json(res, 200, { job: job ? { stage: job.stage, detail: job.detail, error: job.error ?? null, log: job.log ?? [], summary: job.summary ?? null } : null })
    }
    case 'video/index-item': {
      const settings = await desk.settings.read()
      const resData = await indexItemVisual(store, settings, String(body.itemId || ''), { postId: String(body.postId || ''), force: body.force === true })
      return json(res, 200, resData)
    }
    case 'video/handoff': return json(res, 200, await createVideoHandoff(store, desk, String(body.postId || ''), String(body.segKey || '')))
    case 'video/segment': return json(res, 200, await patchSegmentVisual(ctx, store, desk, body))
    case 'video/visual-asset': {
      const postId = String(body.postId || '')
      const shotKey = String(body.shotKey || '').slice(0, 60)
      const asset = body.asset ? normalizeVisualAsset(body.asset) : null
      // 新写法：直接改段落卡里的某一镜；老写法仍写扁平表，兼容旧界面
      const segKey = String(body.segKey || '').slice(0, 60)
      if (segKey) {
        return json(res, 200, await patchSegmentVisual(ctx, store, desk, {
          postId,
          segKey,
          patch: body.slot === undefined ? {} : { slot: Number(body.slot) || 0, asset: asset ?? undefined, clearAsset: !asset },
        }))
      }
      await store.mutate(tr('更新视觉资产'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (!row) return draft
        const map = { ...(row.visualAssets ?? {}) }
        if (asset) map[shotKey] = asset
        else delete map[shotKey]
        row.visualAssets = map
        return draft
      }, { undoable: false })
      return json(res, 200, await buildPostVideoPlan(store, desk, postId))
    }
    case 'video/plan': return json(res, 200, await buildPostVideoPlan(store, desk, String(body.postId || '')))
    case 'video/bind': {
      const title = String(body.title || '').trim().slice(0, 60)
      const itemId = body.itemId ? String(body.itemId) : null
      await store.mutate(tr('绑定素材'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === String(body.postId || ''))
        if (!row) return draft
        const map = { ...(row.videoRefs ?? {}) }
        if (itemId) map[title] = itemId
        else delete map[title]
        row.videoRefs = map
        return draft
      }, { undoable: false })
      return json(res, 200, await buildPostVideoPlan(store, desk, String(body.postId || '')))
    }
    case 'video/build': return json(res, 200, await startVideoBuild(store, desk, String(body.postId || '')))
    case 'video/scenes': return json(res, 200, await videoScenes(store, desk, body))
    case 'video/pick': {
      const shotKey = String(body.shotKey || '').slice(0, 60)
      const hasRich = body.pick && typeof body.pick === 'object'
      const rawSec = hasRich ? body.pick.start : body.seconds
      const seconds = rawSec === null || rawSec === undefined ? NaN : Number(rawSec)
      let picks = {}
      await store.mutate(tr('调整镜头起点'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === String(body.postId || ''))
        if (!row) return draft
        const map = { ...(row.videoPicks ?? {}) }
        if (hasRich && Number.isFinite(seconds) && seconds >= 0) {
          map[shotKey] = {
            start: seconds,
            end: Number.isFinite(Number(body.pick.end)) ? Number(body.pick.end) : 0,
            sceneIndex: Number.isInteger(Number(body.pick.sceneIndex)) ? Number(body.pick.sceneIndex) : -1,
            keepAudio: Boolean(body.pick.keepAudio),
            reason: String(body.pick.reason || '').slice(0, 80),
          }
        } else if (Number.isFinite(seconds) && seconds >= 0) {
          const prev = map[shotKey]
          map[shotKey] = prev && typeof prev === 'object'
            ? { ...prev, start: seconds, ...(typeof body.keepAudio === 'boolean' ? { keepAudio: body.keepAudio } : {}) }
            : (typeof body.keepAudio === 'boolean' ? { start: seconds, keepAudio: body.keepAudio } : seconds)
        } else {
          delete map[shotKey]
        }
        row.videoPicks = map
        picks = map
        return draft
      }, { undoable: false })
      return json(res, 200, { picks })
    }
    case 'video/export': return json(res, 200, await startVideoExport(store, desk, String(body.postId || '')))
    case 'video/open': return json(res, 200, await openVideoProject(store, String(body.postId || '')))
    case 'video/job': {
      const job = desk.videoJobs.get(String(body.postId || ''))
      return json(res, 200, { job: job ? { stage: job.stage, detail: job.detail, error: job.error ?? null, log: job.log ?? [], result: job.result ?? null } : null })
    }
    case 'clip': return json(res, 200, await startClip(ctx, store, desk, String(body.id || '')))
    // 素材详情的排版档案：前台拖完写这里，设置里也读同一份
    case 'layout': {
      const profile = String(body.profile || '')
      if (!LAYOUT_META.some(row => row.id === profile)) throw Object.assign(new Error(tr('没有这套排版')), { status: 400 })
      const defaults = LAYOUT_DEFAULTS[profile]
      const next = await store.mutate(tr('调整排版'), (draft) => {
        const grid = body.reset === true ? defaults.map(row => ({ ...row })) : normalizeClipGrid(body.grid, defaults)
        draft.layouts = { ...(draft.layouts ?? {}), [profile]: grid }
        return draft
      }, { undoable: false })
      return json(res, 200, { state: next, layouts: next.layouts })
    }
    case 'analyze': return json(res, 200, await analyzeItem(ctx, store, desk, String(body.id || ''), Math.min(20, Math.max(5, Number(body.limit) || 5)), { force: body.force === true }))
    case 'transcribe': return json(res, 200, await transcribeItem(ctx, store, desk, String(body.id || '')))
    case 'ocr': return json(res, 200, await ocrItem(store, String(body.id || '')))
    case 'reference': return json(res, 200, await referenceItem(ctx, store, desk, String(body.id || ''), { force: body.force === true }))
    case 'draft': return json(res, 200, await generateDraft(ctx, store, desk, String(body.id || '')))
    case 'draft/handoff': return json(res, 200, await exportDraftHandoff(store, desk, String(body.id || '')))
    case 'draft/import': return json(res, 200, await importDraftHandoff(store, desk, body))
    case 'voice-script': return json(res, 200, await generateVoiceScript(ctx, store, await desk.settings.read(), String(body.id || '')))
    case 'voice/status': return json(res, 200, voiceStatusView(desk, await desk.settings.read()))
    case 'voice/script': {
      const conf = voiceConf(await desk.settings.read())
      const state = await store.read()
      const post = (state.posts ?? []).find(row => row.id === body.postId)
      return json(res, 200, { script: normalizeVoiceScript(post?.voiceScript, conf.seed, voiceVariant(conf)) })
    }
    case 'voice/say': {
      const settings = await desk.settings.read()
      return json(res, 200, await voiceSayOne(store, desk, settings, String(body.postId || ''), String(body.paraId || '')))
    }
    case 'voice/reroll': {
      const settings = await desk.settings.read()
      return json(res, 200, await voiceSayOne(store, desk, settings, String(body.postId || ''), String(body.paraId || ''), { force: true }))
    }
    case 'voice/save': {
      const settings = await desk.settings.read()
      const postId = String(body.postId || '')
      const sections = Array.isArray(body.sections) ? body.sections : null
      if (!sections) return json(res, 400, { error: tr('缺少段落内容') })
      const next = await store.mutate(tr('修改口播稿'), (draft) => {
        const row = (draft.posts ?? []).find(entry => entry.id === postId)
        if (!row) return draft
        const current = normalizeVoiceScript(row.voiceScript, voiceConf(settings).seed, voiceConf(settings).backend)
        if (!current) return draft
        // 只接受文字和停顿的改动；音频由服务端自己管，别信请求里带过来的路径
        const previous = new Map()
        for (const section of current.sections) for (const paragraph of section.paragraphs) previous.set(paragraph.id, paragraph.audio)
        row.voiceScript = voiceScriptForStore({
          at: current.at,
          model: current.model,
          seed: current.seed,
          sections: sections.map((section, si) => ({
            title: typeof section?.title === 'string' ? section.title.slice(0, 60) : '',
            paragraphs: (Array.isArray(section?.paragraphs) ? section.paragraphs : []).map((paragraph, pi) => ({
              id: /^[\w-]{1,40}$/.test(String(paragraph?.id ?? '')) ? String(paragraph.id) : `pv${si}_${pi}`,
              text: String(paragraph?.text ?? '').slice(0, 600),
              pause: paragraph?.pause,
              audio: previous.get(paragraph?.id) ?? null,
            })),
          })),
        })
        row.updatedAt = new Date().toISOString()
        return draft
      }, { undoable: false })
      const row = (next.posts ?? []).find(entry => entry.id === postId)
      const conf = voiceConf(settings)
      return json(res, 200, { script: normalizeVoiceScript(row?.voiceScript, conf.seed, voiceVariant(conf)) })
    }
    case 'voice/all': {
      const settings = await desk.settings.read()
      const job = await startVoiceJob(store, desk, settings, String(body.postId || ''))
      return json(res, 200, { job: voiceJobView(job) })
    }
    case 'voice/job': {
      const job = desk.voiceJobs.get(String(body.postId || ''))
      if (!job) return json(res, 404, { error: tr('没有正在跑的任务') })
      const conf = voiceConf(await desk.settings.read())
      return json(res, 200, { job: voiceJobView(job), script: normalizeVoiceScript((await store.read()).posts?.find(row => row.id === body.postId)?.voiceScript, conf.seed, voiceVariant(conf)) })
    }
    case 'voice/cancel': {
      const job = desk.voiceJobs.get(String(body.postId || ''))
      if (job) job.cancel = true
      return json(res, 200, { job: voiceJobView(job) })
    }
    case 'voice/whole': {
      const settings = await desk.settings.read()
      return json(res, 200, await voiceWhole(store, desk, settings, String(body.postId || ''), { force: body.force === true }))
    }
    case 'voice/whole/export': {
      const settings = await desk.settings.read()
      return json(res, 200, await voiceWholeExport(store, settings, String(body.postId || '')))
    }
    case 'voice/export': {
      const settings = await desk.settings.read()
      return json(res, 200, await voiceExport(store, desk, settings, String(body.postId || '')))
    }
    case 'voice/reveal': {
      // 路径只取自服务端刚写下的记录，不接受请求里传来的路径
      const state = await store.read()
      const path = state.posts?.find(row => row.id === body.postId)?.voiceScript?.lastExport?.path
      if (!path) return json(res, 400, { error: tr('还没有导出过') })
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      execFile(command, [path], () => {})
      return json(res, 200, { path })
    }
    case 'autolink': return json(res, 200, await autolinkItem(ctx, store, desk, String(body.postId || ''), String(body.itemId || ''), String(body.quote || '')))
    case 'apply-rewrite': return json(res, 200, await applyRewriteTurn(ctx, store, desk, body))
    case 'project': {
      const state = await store.mutate(tr('项目'), (draft) => {
        if (!Array.isArray(draft.projects)) draft.projects = []
        const action = String(body.action || '')
        if (action === 'add') {
          const name = String(body.name || '').trim().slice(0, 40)
          const persona = normalizePersona(body.persona)
          if (name) draft.projects.push({ id: newId('pj'), name, note: String(body.note || '').trim().slice(0, 800), ...(persona ? { persona } : {}), createdAt: new Date().toISOString() })
        }
        if (action === 'update') {
          const project = draft.projects.find(row => row.id === String(body.id || ''))
          if (project) {
            if (typeof body.name === 'string' && body.name.trim()) project.name = body.name.trim().slice(0, 40)
            if (typeof body.note === 'string') project.note = body.note.trim().slice(0, 800)
            if (body.persona !== undefined) {
              const nextPersona = normalizePersona(body.persona)
              if (nextPersona) project.persona = nextPersona
              else delete project.persona
            }
          }
        }
        if (action === 'remove') {
          const projectId = String(body.id || '')
          draft.projects = draft.projects.filter(row => row.id !== projectId)
          for (const item of draft.items) {
            if (Array.isArray(item.projectIds)) item.projectIds = item.projectIds.filter(entry => entry !== projectId)
          }
          if (Array.isArray(draft.posts)) draft.posts = draft.posts.filter(post => post.projectId !== projectId)
        }
        if (action === 'assign') {
          const valid = new Set(draft.projects.map(project => project.id))
          const ids = new Set(Array.isArray(body.itemIds) ? body.itemIds.map(String) : body.itemId ? [String(body.itemId)] : [])
          const mode = String(body.mode || '')
          const projectId = String(body.projectId || '')
          const explicit = Array.isArray(body.projectIds) ? body.projectIds.map(String).filter(id => valid.has(id)) : null
          for (const item of draft.items) {
            if (!ids.has(item.id)) continue
            if (mode === 'add' && valid.has(projectId)) {
              item.projectIds = [...new Set([...(item.projectIds ?? []), projectId])]
            } else if (mode === 'remove') {
              item.projectIds = (item.projectIds ?? []).filter(id => id !== projectId)
            } else if (explicit) {
              item.projectIds = explicit
            }
          }
        }
        if (action === 'pin') {
          const project = draft.projects.find(row => row.id === String(body.id || ''))
          if (project) project.pinned = body.pinned !== false
        }
        return draft
      }, { undoable: false })
      return json(res, 200, { state })
    }
    case 'post': {
      const action = String(body.action || '')
      const now = new Date().toISOString()
      let createdId = null
      const state = await store.mutate(tr('帖子'), (draft) => {
        if (!Array.isArray(draft.posts)) draft.posts = []
        const post = draft.posts.find(row => row.id === String(body.id || ''))
        if (action === 'add') {
          const projectId = String(body.projectId || '')
          if (!draft.projects?.some(row => row.id === projectId)) return draft
          const id = newId('po')
          draft.posts.push({
            id,
            projectId,
            title: String(body.title || '').trim().slice(0, 80) || tr('未命名帖子'),
            draft: '',
            inspirationIds: [],
            footageIds: [],
            annotations: [],
            createdAt: now,
            updatedAt: now,
          })
          createdId = id
        }
        if (post) {
          if (action === 'update') {
            if (typeof body.title === 'string' && body.title.trim()) post.title = body.title.trim().slice(0, 80)
            if (typeof body.draft === 'string') post.draft = body.draft.slice(0, 200_000)
            if (typeof body.thesis === 'string') post.thesis = body.thesis.trim().slice(0, 2000)
            if (Number.isFinite(Number(body.fontSize))) post.fontSize = Math.max(13, Math.min(24, Math.round(Number(body.fontSize))))
            if (Array.isArray(body.aiMarks)) post.aiMarks = normalizeMarks(body.aiMarks)
            // 剪辑执行卡（Chat Card）原文：先原样存着，解析和排时间轴在下一步接
            if (body.videoCard && typeof body.videoCard.raw === 'string') {
              const raw = body.videoCard.raw.slice(0, 200_000)
              post.videoCard = raw.trim() ? { raw, at: now } : null
            }
            if (Array.isArray(body.citations)) {
              post.citations = body.citations.slice(0, 200).map(row => ({
                start: Math.max(0, Math.round(Number(row?.start) || 0)),
                end: Math.max(0, Math.round(Number(row?.end) || 0)),
                inspirationId: String(row?.inspirationId || ''),
                segmentStart: row?.segmentStart ?? null,
                segmentEnd: row?.segmentEnd ?? null,
                segmentText: String(row?.segmentText || '').slice(0, 240),
              })).filter(row => row.end > row.start)
            }
            post.updatedAt = now
          }
          if (action === 'link') {
            const valid = new Set((draft.items ?? []).map(row => row.id))
            const pick = value => [...new Set(value.map(String).filter(id => valid.has(id)))]
            // 参考和片源是两份独立清单：只改前端传上来的那一份，另一份不动
            if (Array.isArray(body.inspirationIds)) post.inspirationIds = pick(body.inspirationIds)
            if (Array.isArray(body.footageIds)) post.footageIds = pick(body.footageIds)
            post.updatedAt = now
          }
          if (action === 'annotate') {
            const inspirationId = String(body.inspirationId || '')
            const item = (draft.items ?? []).find(row => row.id === inspirationId)
            if (item) {
              post.annotations = Array.isArray(post.annotations) ? post.annotations : []
              post.annotations.push({
                id: newId('an'),
                inspirationId,
                quote: String(body.quote || '').slice(0, 400),
                point: Number.isFinite(Number(body.point)) ? Math.max(0, Math.round(Number(body.point))) : 0,
                segmentStart: Number.isFinite(Number(body.segmentStart)) ? Number(body.segmentStart) : null,
                segmentEnd: Number.isFinite(Number(body.segmentEnd)) ? Number(body.segmentEnd) : null,
                segmentText: String(body.segmentText || '').slice(0, 400),
                note: String(body.note || '').slice(0, 120),
                createdAt: now,
              })
              post.updatedAt = now
            }
          }
          if (action === 'unannotate') {
            const annotationId = String(body.annotationId || '')
            post.annotations = (post.annotations ?? []).filter(row => row.id !== annotationId)
            post.updatedAt = now
          }
        }
        if (action === 'remove' && post) {
          draft.posts = draft.posts.filter(row => row.id !== post.id)
        }
        return draft
      }, { undoable: action !== 'update' })
      const posts = state.posts ?? []
      // 删帖子时顺手清掉它留下的段落音频，别让 files 目录越攒越大
      if (action === 'remove') sweepVoiceFiles(store.filesDir, state).catch(() => {})
      return json(res, 200, { state, posts, id: createdId })
    }
    case 'tags': {
      const state = await store.mutate(tr('自定义标签'), (draft) => {
        ensureCustomTags(draft)
        if (body.action === 'add') {
          const name = String(body.name || '').trim().slice(0, 24)
          if (name && !draft.customTags.some(tag => tag.name === name)) {
            draft.customTags.push({ id: newId('ct'), name, hint: String(body.hint || '').trim().slice(0, 80), createdAt: new Date().toISOString() })
          }
        }
        if (body.action === 'remove') {
          const tagId = String(body.id || '')
          draft.customTags = draft.customTags.filter(tag => tag.id !== tagId)
          for (const row of draft.items) if (Array.isArray(row.customTags)) row.customTags = row.customTags.filter(entry => entry !== tagId)
        }
        return draft
      }, { undoable: false })
      return json(res, 200, { state })
    }
    case 'account/refresh': return json(res, 200, await refreshAccount(store, body))
    case 'skills/learn': {
      const proposals = proposeRules(await store.read())
      if (!proposals.length) return json(res, 200, { added: 0, state: await store.read() })
      const state = await store.mutate(tr('从数据中学习'), (draft) => {
        // 只用示例数据算出来的建议也算示例，清空示例时一起清掉，也不会被导出
        const fromSamples = !draft.metrics.some(metric => !metric.sample)
        const { receipts } = applyOps(draft, proposals.map(row => ({ op: 'add_skill', ...row, status: 'proposed' })))
        if (fromSamples) for (const receipt of receipts) { const skill = draft.skills.find(row => row.id === receipt?.target); if (skill) skill.sample = true }
        return draft
      })
      return json(res, 200, { added: proposals.length, state })
    }
    case 'skills/export': {
      const state = await store.read()
      const result = await exportSkill(state, dshHome())
      const next = await store.mutate('导出 Skill', (draft) => {
        applyOps(draft, draft.skills.filter(s => !s.sample && s.status === 'active').map(s => ({ op: 'update_skill', id: s.id, status: 'exported' })))
        return draft
      }, { undoable: false })
      return json(res, 200, { ...result, state: next })
    }
    default: return json(res, 404, { error: tr('接口不存在') })
  }
}

/**
 * 路由准入策略（DSH 0.3+ 的 webServer 会先按它放行，再进 handler）：
 * 带媒体令牌的 GET/HEAD 文件请求允许匿名——桌面端页面跨站取视频，带不上宿主的 cookie；
 * 其余请求一律 required，交给宿主的登录凭证检查。
 * @param {{method?: string, url?: URL}} request - webServer 的 WebAuthRequest。
 * @returns {'anonymous'|'required'}
 */
export function mediaRouteAuth(request) {
  if (mediaToken.allows(request, request?.url)) return 'anonymous'
  if ((request?.method === 'GET' || request?.method === 'HEAD') && sharePathInfo(request?.url)) return 'anonymous'
  return 'required'
}

/**
 * 兼容两代宿主的鉴权检查：
 * - DSH ≤0.2：路由层不鉴权，必须自己问 connection.requestRejection；
 * - DSH ≥0.3：webServer 已按 auth 策略准入，并且移除了 requestRejection，这里直接放行。
 * 带媒体令牌的文件直连永远放行（页面的 <video>/<img> 跨站请求带不上 cookie）。
 * @param {object} ctx - Cordis 上下文。
 * @param {{headers: object, method?: string}} req - HTTP 请求。
 * @param {URL} [url] - 解析好的请求地址。
 * @returns {number|null} 拒绝时的状态码；null 表示放行。
 */
export function requestRejection(ctx, req, url = null) {
  if (url && (mediaToken.allows(req, url) || (((req?.method === 'GET' || req?.method === 'HEAD')) && sharePathInfo(url)))) return null
  const connection = ctx.get('connection')
  if (typeof connection?.requestRejection !== 'function') return null
  return connection.requestRejection({ headers: req.headers }) ?? null
}

export const name = 'dsh-media-desk'

export default {
  inject: ['webServer', 'connection'],
  apply(ctx) {
    const store = new Store()
    cleanupShares(join(store.root, 'shares')).catch(() => {})
    const settings = new Settings(store.root)
    const producer = new Producer({
      store, settings, callText: options => callModel(ctx, options),
      ready: saved => imageReady(saved, Boolean(imageTool(ctx))),
      generate: (image, prompt, options) => image.source === 'tool' ? generateToolImage(ctx, image, prompt, options) : generateImage(image, prompt, options),
    })
    // 启动标记：排查「改了代码到底有没有真的重载」时看这一行（~/Documents…/media-desk/boot.log）
    writeFile(join(store.root, 'boot.log'), `${new Date().toISOString()} voice-audio 2\n`, { flag: 'a' }).catch(() => {})
    const monid = createMonidRunner()
    const desk = {
      settings, producer, monid, versionCheck: createVersionCheck(), clips: new Map(),
      // 口播音频：常驻 worker（懒建）、后台补齐任务、最近的 worker 日志；以及自动配片/剪辑任务
      voice: null, voiceJobs: new Map(), voiceLog: [], videoJobs: new Map(), prepareJobs: new Map(),
      // 风格库：博主的原视频抓取、REA Video 拆解任务（按视频 id）
      creatorClips: new Map(), creatorJobs: new Map(),
    }
    // 启动时恢复用户在工作台里选过的助手模型
    settings.read().then(saved => setAssistantModel(saved.assistant)).catch(() => {})
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: '/media-desk',
      auth: mediaRouteAuth,
      handler: async (req, res) => {
        try {
          const url = new URL(req.url || '/', 'http://local')
          const rejection = requestRejection(ctx, req, url)
          if (rejection) {
            json(res, rejection, { error: tr('未授权') })
            return
          }
          await withLang(req.headers['x-media-desk-lang'], () => route(ctx, store, desk, req, res))
        } catch (err) {
          if (res.headersSent) {
            res.end()
            return
          }
          json(res, err.status || 500, { error: err.message })
        }
      },
    }), 'dsh-media-desk: /media-desk routes')
    // 插件卸载时把 ChatTTS 子进程收掉，别留孤儿占着内存
    ctx.effect(() => () => {
      desk.voice?.stop().catch(() => {})
    })
  },
}
