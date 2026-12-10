// dsh-media-desk host 半片：/media-desk/* 接口、文件服务和模型调用。
import { createReadStream } from 'node:fs'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assistantModelOverride, callModel, chatPrompts, cleanVoiceScript, defaultSelection, extractJson, modelInfo, modelStatus, setAssistantModel, voiceScriptPrompts } from './ai.js'
import { defaultExportDir, resolveExportDir, saveProduction } from './export.js'
import { harvest, harvestText } from './harvest.js'
import { generateImage } from './images.js'
import { generateToolImage, imageTool } from './image-tool.js'
import { localIntent } from './intents.js'
import { computeInsights, exportSkill, proposeRules } from './learn.js'
import { createMonidRunner, fetchAccount, importPosts, monidStatus, postsToMaterial, resolveAccount, saveCovers } from './monid.js'
import { buildClip, platformOf } from './clip.js'
import { transcribe } from './asr.js'
import { ocrFiles } from './ocr.js'
import { analyzePrompts, ensureCustomTags, fallbackInsight, normalizeInsight, socialTagsOf } from './insight.js'
import { attachSources, buildQueries, collectSources } from './research.js'
import { draftOf, normalizeQuotes, pickCandidates, referencePrompts } from './reference.js'
import { LAYOUT_DEFAULTS, LAYOUT_META, normalizeClipGrid } from './layout.js'
import { applyParagraphRewrite, applyRewritePrompt, bestParagraphFor, composeDraft, digestOf, draftPrompt, draftSourcesOf, normalizeMarks, normalizeParagraph, overwriteDraft, paragraphBounds, sectionOf, tagNamesOf } from './draft.js'
import { autolinkPrompt, candidateSegments, normalizeMatch } from './autolink.js'
import { applyOps, newId } from './ops.js'
import { applyRevision, Producer } from './produce.js'
import { publicSettings, Settings, imageReady } from './settings.js'
import { normalizeStyle, referenceExcerpt, stylePrompts } from './style.js'
import { dshHome, Store } from './store.js'
import { postChatTurn } from './post-chat.js'
import { lastQuestion } from './threads.js'
import { currentLang, platformName, tr, withLang } from './i18n.js'
import { localizeSamples, samplesNeedLocale } from './seed.js'
import { createVersionCheck } from './version.js'

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const MAX_JSON = 4_000_000
const MAX_UPLOAD = 250_000_000
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' }
const UPLOAD_EXT = Object.fromEntries(Object.entries(MIME).filter(([ext]) => ext !== '.jpeg').map(([ext, type]) => [type, ext]))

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
  res.setHeader('cache-control', 'private, max-age=3600')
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

async function addFromUrl(ctx, store, desk, body) {
  const url = String(body.url || '').trim()
  const info = await harvest(url)
  const op = {
    op: 'add_item', kind: 'web', title: body.title || info.title || url, body: body.note || info.description || '', url: info.url, source: info.siteName, tags: Array.isArray(body.tags) ? body.tags : [],
    media: info.image ? { src: info.image } : null,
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
    })
    const result = await callModel(ctx, { system, user, maxTokens: 1600, light: true, signal: AbortSignal.timeout(120_000) })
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
async function generateVoiceScript(ctx, store, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  if (!String(post.draft || '').trim()) throw Object.assign(new Error(tr('先写点正文，再生成口播稿')), { status: 400 })
  const { system, user } = voiceScriptPrompts(post)
  const result = await callModel(ctx, { system, user, maxTokens: 3000, light: true, signal: AbortSignal.timeout(180_000) })
  const text = cleanVoiceScript(result.text)
  if (!text) throw Object.assign(new Error(tr('模型没有返回口播稿，请重试')), { status: 502 })
  const now = new Date().toISOString()
  const next = await store.mutate(tr('生成口播稿'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === id)
    if (row) row.voiceScript = { text, at: now, model: result.model }
    return draft
  })
  const updated = (next.posts ?? []).find(row => row.id === id)
  return { post: updated, script: updated?.voiceScript ?? null }
}

async function generateDraft(ctx, store, desk, id) {
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === id)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })
  const refs = (post.inspirationIds ?? []).map(refId => state.items.find(item => item.id === refId)).filter(Boolean)
  if (!refs.length) throw Object.assign(new Error(tr('先关联至少一条灵感，再生成初稿')), { status: 400 })
  // 初稿把每条素材的逐字稿、原话/原帖、图片文字、拆解一起交给模型
  const materials = refs.map(item => digestOf(item, 60, tagNamesOf(item, state)))
  let parsed = null
  let model = ''
  let promptChars = 0
  try {
    const { system, user } = draftPrompt(post, materials)
    promptChars = user.length
    const result = await callModel(ctx, { system, user, maxTokens: 3200, light: true, signal: AbortSignal.timeout(180_000) })
    model = result.model
    parsed = extractJson(result.text)
  } catch (err) {
    throw Object.assign(new Error(tr('生成失败：{error}', { error: err.message })), { status: 502 })
  }
  const composed = composeDraft(parsed, materials)
  if (!composed.text) throw Object.assign(new Error(tr('模型没有返回正文，请重试')), { status: 502 })
  const now = new Date().toISOString()
  const sources = draftSourcesOf(materials, { promptChars, model, at: now })
  const next = await store.mutate(tr('生成初稿'), (draft) => {
    const row = (draft.posts ?? []).find(entry => entry.id === id)
    if (!row) return draft
    // 整篇换掉：锚在旧正文上的 AI 标记、标注和分节讨论不跟着留
    Object.assign(row, overwriteDraft(row, composed, { at: now, model }))
    // 这次生成到底用了哪些材料，留在帖子上，界面上能核对
    row.draftSources = sources
    return draft
  })
  return { post: (next.posts ?? []).find(row => row.id === id), state: next }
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
    .filter(row => row.id !== item.id && (row.projectIds ?? []).some(pid => projectIds.includes(pid)))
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

/** 启动一次剪藏：先把状态写成 running，下载和上传在后台跑，前端轮询。 */
async function startClip(ctx, store, desk, id) {
  if (!id) throw Object.assign(new Error(tr('缺少条目')), { status: 400 })
  if (desk.clips.has(id)) return { started: false, running: true }
  const state = await store.read()
  const item = state.items.find(row => row.id === id)
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const link = String(item.url || '').trim() || (/(https?:\/\/[^\s"'）)]+)/.exec(String(item.body || ''))?.[1] ?? '')
  if (!/^https?:\/\//.test(link)) throw Object.assign(new Error(tr('这条灵感没有可剪藏的链接')), { status: 400 })
  const platform = platformOf(link)
  const startedAt = new Date().toISOString()
  desk.clips.set(id, { status: 'running', platform, startedAt })
  await store.mutate(tr('剪藏《{title}》', { title: item.title.slice(0, 12) }), (draft) => {
    const target = draft.items.find(row => row.id === id)
    if (target) target.clip = { status: 'running', platform, sourceUrl: link, startedAt }
    return draft
  }, { undoable: false })
  ;(async () => {
    const finish = (patch, label) => store.mutate(label, (draft) => {
      const target = draft.items.find(row => row.id === id)
      if (target) {
        target.clip = patch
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
      const settings = await desk.settings.read()
      const clip = await buildClip({
        url: link, itemId: id, filesDir: store.filesDir, settings, fallbackTitle: item.title,
        // 原视频先落库，用户能立刻看；转写在后面继续
        onStage: partial => finish(partial, tr('剪藏：原视频就绪')),
      })
      await finish(clip, tr('剪藏完成'))
      // 逐字稿就绪后自动拆解（打开时不用再等）
      await analyzeItem(ctx, store, desk, id, 5).catch(() => {})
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
  if (method === 'GET') {
    if (path === 'state') {
      if (!desk.settled) { desk.settled = true; await desk.producer.settleAll().catch(() => {}) }
      let state = await store.read()
      // 自定义标签没初始化过就补上默认几类
      if (!(state.customTags ?? []).length) state = await store.mutate('初始化自定义标签', draft => (ensureCustomTags(draft), draft), { undoable: false })
      // 示例数据跟着界面语言走；用户自己的内容不动
      if (samplesNeedLocale(state, currentLang())) state = await store.mutate('', draft => (localizeSamples(draft, currentLang()), draft), { undoable: false })
      return json(res, 200, { state, model: engineLabel(ctx), modelOk: modelStatus.ok, modelError: modelStatus.error, canUndo: store.undo.length > 0 })
    }
    if (path === 'production') {
      const id = url.searchParams.get('id') ?? ''
      await desk.producer.settle(id)
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      return json(res, 200, { production: item?.production ?? null, status: item?.status, live: desk.producer.status(id) })
    }
    if (path === 'clip') {
      const id = url.searchParams.get('id') ?? ''
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      return json(res, 200, { clip: item?.clip ?? null, live: desk.clips.get(id) ?? null })
    }
    if (path === 'settings') return json(res, 200, { ...publicSettings(await desk.settings.read(), Boolean(imageTool(ctx))), defaultExportDir: defaultExportDir() })
    if (path === 'models') {
      // 列出 Harness 里已接的提供方和它们公布的模型，给工作台的助手模型选择器用
      const llm = ctx.get('llm')
      const providers = llm ? await llm.listProviders() : []
      const settled = await Promise.allSettled(providers.map(async p => ({
        provider: p.id, name: p.name,
        models: (await llm.listModels(p.id)).map(m => ({ id: m.id, name: m.name || m.id })),
      })))
      return json(res, 200, {
        providers: settled.filter(r => r.status === 'fulfilled').map(r => r.value).filter(p => p.models.length),
        default: defaultSelection(ctx),
        current: assistantModelOverride(),
      })
    }
    if (path === 'insights') return json(res, 200, computeInsights(await store.read()))
    if (path === 'monid/status') return json(res, 200, await monidStatus(desk.monid))
    if (path === 'version') return json(res, 200, await desk.versionCheck.read())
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
    case 'style/extract': return json(res, 200, await extractStyle(ctx, store, body))
    case 'monid/import': return json(res, 200, await importAccountRoute(ctx, store, desk, body))
    case 'settings': {
      const before = modelInfo(ctx)
      const updated = await desk.settings.update(body)
      setAssistantModel(updated.assistant)
      const after = modelInfo(ctx)
      // 换了模型，上一个模型的失败状态不再算数
      if (before?.provider !== after?.provider || before?.model !== after?.model) Object.assign(modelStatus, { ok: null, error: null })
      return json(res, 200, { ...publicSettings(updated, Boolean(imageTool(ctx))), defaultExportDir: defaultExportDir(), assistantEffective: modelInfo(ctx)?.label ?? null })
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
    case 'voice-script': return json(res, 200, await generateVoiceScript(ctx, store, String(body.id || '')))
    case 'autolink': return json(res, 200, await autolinkItem(ctx, store, desk, String(body.postId || ''), String(body.itemId || ''), String(body.quote || '')))
    case 'apply-rewrite': return json(res, 200, await applyRewriteTurn(ctx, store, desk, body))
    case 'project': {
      const state = await store.mutate(tr('项目'), (draft) => {
        if (!Array.isArray(draft.projects)) draft.projects = []
        const action = String(body.action || '')
        if (action === 'add') {
          const name = String(body.name || '').trim().slice(0, 40)
          if (name) draft.projects.push({ id: newId('pj'), name, note: String(body.note || '').trim().slice(0, 120), createdAt: new Date().toISOString() })
        }
        if (action === 'update') {
          const project = draft.projects.find(row => row.id === String(body.id || ''))
          if (project) {
            if (typeof body.name === 'string' && body.name.trim()) project.name = body.name.trim().slice(0, 40)
            if (typeof body.note === 'string') project.note = body.note.trim().slice(0, 120)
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
            if (Number.isFinite(Number(body.fontSize))) post.fontSize = Math.max(13, Math.min(24, Math.round(Number(body.fontSize))))
            if (Array.isArray(body.aiMarks)) post.aiMarks = normalizeMarks(body.aiMarks)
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
            const ids = Array.isArray(body.inspirationIds) ? body.inspirationIds.map(String).filter(id => valid.has(id)) : post.inspirationIds
            post.inspirationIds = [...new Set(ids)]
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
 * Web 服务不会替插件路由鉴权，所以每个请求都要自己走一遍 Host/Origin 和登录凭证检查。
 * 拿不到鉴权服务时一律拒绝。
 * @param {object} ctx - Cordis 上下文。
 * @param {{headers: object}} req - HTTP 请求。
 * @returns {number|undefined} 拒绝时的状态码；可以继续时为 undefined。
 */
export function requestRejection(ctx, req) {
  const connection = ctx.get('connection')
  if (typeof connection?.requestRejection !== 'function') return 403
  return connection.requestRejection({ headers: req.headers })
}

export const name = 'dsh-media-desk'

export default {
  inject: ['webServer', 'connection'],
  apply(ctx) {
    const store = new Store()
    const settings = new Settings(store.root)
    const producer = new Producer({
      store, settings, callText: options => callModel(ctx, options),
      ready: saved => imageReady(saved, Boolean(imageTool(ctx))),
      generate: (image, prompt, options) => image.source === 'tool' ? generateToolImage(ctx, image, prompt, options) : generateImage(image, prompt, options),
    })
    const monid = createMonidRunner()
    const desk = { settings, producer, monid, versionCheck: createVersionCheck(), clips: new Map() }
    // 启动时恢复用户在工作台里选过的助手模型
    settings.read().then(saved => setAssistantModel(saved.assistant)).catch(() => {})
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: '/media-desk',
      handler: async (req, res) => {
        try {
          const rejection = requestRejection(ctx, req)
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
  },
}
