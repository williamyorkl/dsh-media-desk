// 分享给 Agent：把一条内容的视频/图片和全部文本冻结成一份本地临时快照，
// 通过一个带随机 token 的短链让本机其他 Agent 直接读取（默认 Markdown，可带 ?format=json）。
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { assertPublicUrl } from './harvest.js'
import { socialTagsOf } from './insight.js'

export const SHARE_TTL_MS = 72 * 60 * 60 * 1000
export const SHARE_MAX_VIDEO_BYTES = 400 * 1024 * 1024
export const SHARE_MAX_IMAGE_BYTES = 60 * 1024 * 1024
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{8,32}$/
const SHARE_PATH_RE = /^\/media-desk\/share\/([A-Za-z0-9_-]{8,32})(?:\/media\/([\w.-]+))?\/?$/
const LOCAL_FILE_RE = /^media-desk\/files\/([\w.-]+)$/
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
}
const EXT_BY_TYPE = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg',
}

/** 新分享的随机短 token（8 字节 → base64url 11 位）。 */
export function newShareToken() {
  return randomBytes(8).toString('base64url')
}

/** 把请求 URL 或字符串解析成分享路径；不是分享路径就返回 null。 */
export function sharePathInfo(input) {
  let pathname = ''
  if (input instanceof URL) pathname = input.pathname
  else {
    try { pathname = new URL(String(input ?? '/'), 'http://local').pathname } catch { return null }
  }
  const match = SHARE_PATH_RE.exec(pathname)
  if (!match) return null
  return { token: match[1], file: match[2] || '' }
}

/** 分享短链。 */
export function shareUrl(origin, token) {
  return `${String(origin || '').replace(/\/+$/, '')}/media-desk/share/${token}`
}

/** 分享里的单个媒体文件地址。 */
export function shareAssetUrl(origin, token, file) {
  return `${shareUrl(origin, token)}/media/${encodeURIComponent(file)}`
}

function cleanExt(value) {
  const ext = String(value || '').toLowerCase()
  return /^\.[a-z0-9]{2,6}$/.test(ext) ? ext : ''
}

function extOfUrl(src) {
  try { return cleanExt(extname(new URL(src, 'http://local').pathname)) } catch { return '' }
}

function safeExt(value, kind) {
  const ext = cleanExt(value)
  if (ext && MIME[ext]) return ext
  return kind === 'video' ? '.mp4' : '.jpg'
}

/**
 * 收集一条内容需要随分享带走的媒体（视频优先，然后是封面、原帖图片、成稿图片）。
 * 同一个 src 只保留一次；不支持 data:/blob: 之类的地址。
 * @param {object} item - 条目。
 * @returns {{key:string, role:string, label:string, kind:'video'|'image', src:string}[]} 资产列表。
 */
export function collectShareAssets(item) {
  const out = []
  const seen = new Set()
  const counters = {}
  const add = (src, role, label, kind) => {
    const value = String(src || '').trim()
    if (!value || seen.has(value)) return
    if (!/^(https?:\/\/|media-desk\/files\/)/i.test(value)) return
    seen.add(value)
    counters[role] = (counters[role] ?? 0) + 1
    out.push({ key: `${role}-${String(counters[role]).padStart(2, '0')}`, role, label, kind, src: value })
  }
  const clip = item?.clip ?? {}
  const media = item?.media ?? {}
  const looksVideo = src => /\.(mp4|m4v|mov|webm)(\?|#|$)/i.test(String(src || ''))
  const video = clip.video?.src || ((item?.kind === 'video' || looksVideo(media.src)) ? media.src : '')
  add(video, 'video', '视频', 'video')
  add(clip.video?.poster || media.poster || '', 'poster', '封面图', 'image')
  for (const row of clip.images ?? []) add(row?.src, 'image', '帖子图片', 'image')
  if (media.src && media.src !== video) add(media.src, 'image', '帖子图片', 'image')
  for (const block of clip.article?.blocks ?? []) {
    if (block?.type === 'image') add(block.src, 'article-image', '原文配图', 'image')
  }
  const production = item?.production
  if (production) {
    add(production.cover?.src, 'production-cover', '成稿封面', 'image')
    for (const row of production.images ?? []) add(row?.src, 'production-image', '成稿配图', 'image')
    for (const row of production.shots ?? []) add(row?.src, 'production-shot', '分镜图', 'image')
  }
  return out
}

/** 解析条目的自定义分类与平台话题。 */
export function shareTagsOf(item, customTags = []) {
  const byId = new Map((customTags ?? []).map(tag => [tag.id, tag.name]))
  const ids = [...new Set([...(item?.customTags ?? []), ...(item?.insight?.tagIds ?? [])])]
  const custom = ids.map(id => byId.get(id)).filter(Boolean)
  return { custom: [...new Set(custom)], social: [...new Set(socialTagsOf(item))].slice(0, 10) }
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function clock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

function isoSafe(value) {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString()
}

function pushSection(lines, title, body) {
  if (!body || !String(body).trim()) return
  lines.push('', `## ${title}`, '', String(body).trim())
}

/**
 * 生成给 Agent 读的 Markdown 全文。
 * @param {{item:object, share:object, origin:string, dir?:string}} input - 条目、快照和当前访问来源。
 * @returns {string} Markdown。
 */
export function buildShareMarkdown({ item, share, origin = '', dir = '' }) {
  const data = item ?? share?.item ?? {}
  const clip = data.clip ?? {}
  const insight = data.insight ?? {}
  const production = data.production ?? {}
  const assets = share?.assets ?? []
  const bySrc = new Map(assets.map(asset => [asset.src, asset]))
  const assetUrl = asset => (asset?.available && asset?.file ? shareAssetUrl(origin, share.token, asset.file) : asset?.src)
  const lines = []
  const title = oneLine(data.title || clip.title || '未命名灵感')
  lines.push(`# ${title}`)
  lines.push('', '> 由自媒体工作台生成的分享快照：包含这条内容的全部文本、逐字稿与媒体资源，供 Agent 直接读取。')
  lines.push(`> 生成：${isoSafe(share?.createdAt)} · 有效至：${isoSafe(share?.expiresAt)}`)

  // 基本信息
  const meta = []
  const platform = clip.platform ? String(clip.platform) : ''
  if (data.source) meta.push(`- 来源：${oneLine(data.source)}${platform && platform !== data.source ? `（${platform}）` : ''}`)
  else if (platform) meta.push(`- 来源：${platform}`)
  const sourceUrl = clip.sourceUrl || data.url || ''
  if (sourceUrl) meta.push(`- 原地址：${sourceUrl}`)
  if (data.url && data.url !== sourceUrl) meta.push(`- 条目链接：${data.url}`)
  if (clip.article?.author) meta.push(`- 作者：${oneLine(clip.article.author)}`)
  else if (clip.author) meta.push(`- 作者：${oneLine(clip.author)}`)
  if (clip.article?.publishedAt) meta.push(`- 发布时间：${oneLine(clip.article.publishedAt)}`)
  if (data.id) meta.push(`- 条目 ID：${data.id}`)
  if (data.status) meta.push(`- 状态：${data.status}`)
  if (share?.customTags?.length) meta.push(`- 分类标签：${share.customTags.join(' / ')}`)
  if (share?.socialTags?.length) meta.push(`- 平台话题：${share.socialTags.join(' / ')}`)
  if (Array.isArray(data.tags) && data.tags.length) meta.push(`- 标签：${data.tags.join(' / ')}`)
  pushSection(lines, '基本信息', meta.join('\n'))

  // 媒体
  if (assets.length) {
    const mediaLines = []
    for (const asset of assets) {
      const href = assetUrl(asset)
      if (asset.kind === 'video') {
        if (asset.available && asset.file) mediaLines.push(`- ${asset.label}：[${asset.file}](${href})（${formatBytes(asset.bytes)}，已保存到本地临时快照）`)
        else mediaLines.push(`- ${asset.label}：未能保存到本地快照${asset.error ? `（${asset.error}）` : ''}，原地址：${asset.src}`)
      } else if (asset.available && asset.file) {
        mediaLines.push(`- ${asset.label}：![${asset.label}](${href})（快照文件：\`media/${asset.file}\`）`)
      } else {
        mediaLines.push(`- ${asset.label}：未能保存到本地快照${asset.error ? `（${asset.error}）` : ''}，原地址：${asset.src}`)
      }
    }
    pushSection(lines, '视频与媒体', mediaLines.join('\n'))
  }

  // 原帖文本
  if (clip.summary) pushSection(lines, '原帖摘要', clip.summary)
  const blocks = Array.isArray(clip.article?.blocks) ? clip.article.blocks : []
  if (blocks.length) {
    const intro = []
    if (clip.article?.title && clip.article.title !== data.title) intro.push(`- 原标题：${oneLine(clip.article.title)}`)
    if (clip.article?.author) intro.push(`- 作者：${oneLine(clip.article.author)}`)
    if (clip.article?.publishedAt) intro.push(`- 发布时间：${oneLine(clip.article.publishedAt)}`)
    const body = []
    let imageNo = 0
    for (const block of blocks) {
      if (block?.type === 'text') {
        const text = String(block.text ?? '').trim()
        if (text) body.push(text)
      } else if (block?.type === 'image' && block.src) {
        imageNo += 1
        const asset = bySrc.get(block.src)
        body.push(`![原文配图 ${imageNo}](${asset ? assetUrl(asset) : block.src})`)
      }
    }
    pushSection(lines, '原帖全文', [...intro, body.join('\n\n')].filter(Boolean).join('\n\n'))
  } else if (clip.text?.trim()) {
    pushSection(lines, '原帖正文', clip.text.trim())
  } else if (data.body?.trim()) {
    pushSection(lines, '正文', data.body.trim())
  }
  const note = String(data.body ?? '').trim()
  if (note && (blocks.length || clip.text?.trim()) && note !== String(clip.text ?? '').trim() && note !== String(clip.summary ?? '').trim()) {
    pushSection(lines, '条目备注', note)
  }

  if (clip.ocr?.text?.trim()) pushSection(lines, '图片文字（OCR）', clip.ocr.text.trim())

  // 逐字稿
  const segments = Array.isArray(clip.transcript?.segments) ? clip.transcript.segments : []
  if (segments.length) {
    const lastEnd = segments.at(-1)?.end ?? segments.at(-1)?.start ?? 0
    const rows = [`> 共 ${segments.length} 段 · 时长 ${clock(lastEnd)}`, '']
    for (const seg of segments) {
      const text = oneLine(seg?.text)
      if (!text) continue
      const start = clock(seg?.start)
      const end = seg?.end !== undefined && seg?.end !== null ? clock(seg.end) : ''
      rows.push(`- [${start}${end ? `–${end}` : ''}] ${text}`)
    }
    pushSection(lines, '逐字稿', rows.join('\n'))
  } else if (clip.transcript?.text?.trim()) {
    pushSection(lines, '逐字稿', clip.transcript.text.trim())
  }

  // 拆解
  if (insight.core) pushSection(lines, '核心结论', insight.core)
  if (Array.isArray(insight.viewpoints) && insight.viewpoints.length) {
    pushSection(lines, '它最吸引人的观点', insight.viewpoints.map((row, index) => `${index + 1}. **${oneLine(row.point)}**${row.why ? `\n   ${row.why}` : ''}`).join('\n'))
  }
  if (Array.isArray(insight.knowledge) && insight.knowledge.length) {
    pushSection(lines, '知识点', insight.knowledge.map((row, index) => {
      const source = row.url ? `\n   来源：${row.url}` : ''
      return `${index + 1}. **${oneLine(row.title)}**${row.detail ? `\n   ${row.detail}` : ''}${source}`
    }).join('\n'))
  }
  if (Array.isArray(insight.ideas) && insight.ideas.length) {
    pushSection(lines, '可以长成的新选题', insight.ideas.map((row, index) => `${index + 1}. **${oneLine(row.title)}**${row.hook ? `：${oneLine(row.hook)}` : ''}`).join('\n'))
  }
  if (Array.isArray(insight.sources) && insight.sources.length) {
    pushSection(lines, '参考来源', insight.sources.map(row => `- ${row.url ? `[${oneLine(row.title || row.host || row.url)}](${row.url})` : oneLine(row.title || row.host || '')}${row.snippet ? ` — ${oneLine(row.snippet)}` : ''}`).join('\n'))
  }
  if (Array.isArray(insight.queries) && insight.queries.length) {
    pushSection(lines, '拆解时使用的检索词', insight.queries.map(query => `- ${oneLine(query)}`).join('\n'))
  }

  // 成稿
  const prodLines = []
  if (production.title) prodLines.push(`- 标题：${oneLine(production.title)}`)
  if (production.format) prodLines.push(`- 形式：${production.format === 'article' ? '文章' : '视频脚本'}`)
  if (production.coverText) prodLines.push(`- 封面文字：${oneLine(production.coverText)}`)
  if (Array.isArray(production.facts) && production.facts.length) prodLines.push(`- 事实依据：\n${production.facts.map(row => `  - ${oneLine(row)}`).join('\n')}`)
  if (Array.isArray(production.outline) && production.outline.length) prodLines.push(`- 提纲：\n${production.outline.map((row, index) => `  ${index + 1}. ${oneLine(row)}`).join('\n')}`)
  if (production.characters) prodLines.push(`- 角色/视觉设定：${production.characters}`)
  if (production.notice) prodLines.push(`- 提示：${production.notice}`)
  if (production.article?.trim()) prodLines.push(`### 成稿正文\n\n${production.article.trim()}`)
  if (Array.isArray(production.shots) && production.shots.length) {
    const shots = production.shots.map((shot, index) => {
      const metaLine = [shot.shot, shot.seconds ? `${shot.seconds} 秒` : ''].filter(Boolean).join(' · ')
      const voice = shot.voice ? `\n   口播：${String(shot.voice).trim()}` : ''
      const visual = shot.visual ? `\n   画面：${String(shot.visual).trim()}` : ''
      return `${shot.no ?? index + 1}. ${metaLine || '分镜'}${voice}${visual}`
    })
    prodLines.push(`### 分镜\n\n${shots.join('\n')}`)
  }
  if (prodLines.length) pushSection(lines, '成稿', prodLines.join('\n\n'))

  // 草稿（和成稿正文重复的就不再贴一遍）
  const draftParts = []
  for (const [format, draft] of Object.entries(data.drafts ?? {})) {
    const text = typeof draft === 'string' ? draft : draft?.text
    if (!String(text ?? '').trim()) continue
    if (production.article && String(text).trim() === String(production.article).trim()) continue
    const label = format === 'article' ? '文章' : format === 'script' ? '脚本' : format
    draftParts.push(`### 草稿 · ${label}\n\n${String(text).trim()}`)
  }
  if (draftParts.length) pushSection(lines, '草稿', draftParts.join('\n\n'))

  // 本地快照和 JSON 入口
  const foot = [`- 结构化数据（JSON）：${shareUrl(origin, share?.token || '')}?format=json`]
  if (dir) {
    foot.push(`- 本地临时全文：\`${join(dir, 'content.md')}\``)
    foot.push(`- 本地临时快照：\`${join(dir, 'share.json')}\``)
    foot.push(`- 本地媒体目录：\`${join(dir, 'media')}/\``)
  }
  lines.push('', '---', '', foot.join('\n'), '')
  return lines.join('\n')
}

/** 过期的分享用过期时间判断；没有有效时间也算过期。 */
export function shareExpired(share, now = Date.now()) {
  const expires = Date.parse(share?.expiresAt || '')
  return !Number.isFinite(expires) || expires <= now
}

/** 读一份分享快照；token 不合法、目录不存在或内容损坏都返回 null。 */
export async function readShare(root, token) {
  if (!SHARE_TOKEN_RE.test(String(token || ''))) return null
  const dir = join(root, token)
  try {
    const share = JSON.parse(await readFile(join(dir, 'share.json'), 'utf8'))
    if (!share || share.token !== token || !share.item) return null
    return { share, dir }
  } catch {
    return null
  }
}

/** 清理过期分享和超过一小时还没写完的残缺目录。 */
export async function cleanupShares(root, { now = Date.now() } = {}) {
  let entries = []
  try { entries = await readdir(root, { withFileTypes: true }) } catch { return 0 }
  let removed = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || !SHARE_TOKEN_RE.test(entry.name)) continue
    const dir = join(root, entry.name)
    let expired = true
    try {
      const share = JSON.parse(await readFile(join(dir, 'share.json'), 'utf8'))
      expired = shareExpired(share, now)
    } catch {
      try { expired = now - (await stat(dir)).mtimeMs > 60 * 60 * 1000 } catch { expired = false }
    }
    if (!expired) continue
    try { await rm(dir, { recursive: true, force: true }); removed += 1 } catch {}
  }
  return removed
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length)
  let next = 0
  const run = async () => {
    while (next < list.length) {
      const index = next
      next += 1
      out[index] = await fn(list[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, run))
  return out
}

/** 下载一个公开的远程文件（逐跳检查公网地址，限制体积和类型），落盘到 dest。 */
async function downloadPublicFile(url, dest, { fetchImpl = fetch, maxBytes, kind, timeoutMs = 120_000 } = {}) {
  let current = url
  for (let hop = 0; hop <= 5; hop += 1) {
    const safe = await assertPublicUrl(current)
    const res = await fetchImpl(safe, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': UA, accept: '*/*' },
    })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, safe).toString()
      continue
    }
    if (!res.ok || !res.body) throw new Error(`下载失败（HTTP ${res.status}）`)
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    const length = Number(res.headers.get('content-length') || 0)
    if (length && length > maxBytes) throw new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`)
    const okayType = !type || type === 'application/octet-stream' || type === 'binary/octet-stream' ||
      (kind === 'video' ? type.startsWith('video/') : type.startsWith('image/'))
    if (!okayType) {
      try { await res.body.cancel() } catch {}
      throw new Error(`返回的不是${kind === 'video' ? '视频' : '图片'}（${type}）`)
    }
    let ext = EXT_BY_TYPE[type] || extOfUrl(safe.toString())
    if (!ext || !MIME[ext]) {
      if (!type || type === 'application/octet-stream' || type === 'binary/octet-stream') ext = safeExt('', kind)
      else throw new Error(`不支持的文件类型：${type}`)
    }
    const writer = createWriteStream(dest)
    let bytes = 0
    try {
      for await (const chunk of res.body) {
        const buffer = Buffer.from(chunk)
        bytes += buffer.length
        if (bytes > maxBytes) throw new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`)
        if (!writer.write(buffer)) await once(writer, 'drain')
      }
      writer.end()
      await once(writer, 'finish')
    } catch (err) {
      writer.destroy()
      throw err
    }
    if (!bytes) throw new Error('下载到的文件是空的')
    return { bytes, ext, type }
  }
  throw new Error('跳转次数过多')
}

async function prepareShareAsset({ asset, mediaDir, filesDir, fetchImpl }) {
  const maxBytes = asset.kind === 'video' ? SHARE_MAX_VIDEO_BYTES : SHARE_MAX_IMAGE_BYTES
  const local = LOCAL_FILE_RE.exec(asset.src)
  if (local) {
    const source = join(filesDir, local[1])
    const ext = cleanExt(extname(source))
    if (!ext || !MIME[ext]) throw new Error(`不支持的文件格式：${ext || '未知'}`)
    const info = await stat(source)
    if (!info.isFile()) throw new Error('本地文件不存在')
    if (info.size > maxBytes) throw new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`)
    const file = `${asset.key}${ext}`
    await copyFile(source, join(mediaDir, file))
    return { ...asset, file, ext, mime: MIME[ext], bytes: info.size, available: true }
  }
  const tmp = join(mediaDir, `.${asset.key}.download`)
  try {
    const got = await downloadPublicFile(asset.src, tmp, { fetchImpl, maxBytes, kind: asset.kind })
    const file = `${asset.key}${got.ext}`
    await rename(tmp, join(mediaDir, file))
    return { ...asset, file, ext: got.ext, mime: MIME[got.ext], bytes: got.bytes, available: true }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * 冻结一条内容为本地临时分享快照。
 * @param {{root:string, item:object, customTags?:object[], filesDir:string, origin:string, now?:Date, fetchImpl?:Function}} input
 * @returns {Promise<{share:object, dir:string, file:string}>} 快照信息。
 */
export async function createShare({ root, item, customTags = [], filesDir = '', origin = 'http://127.0.0.1', now = new Date(), fetchImpl = fetch }) {
  if (!root) throw new Error('缺少分享目录')
  if (!item?.id) throw new Error('缺少条目')
  await mkdir(root, { recursive: true })
  await cleanupShares(root, { now: now.getTime() }).catch(() => {})
  let token = ''
  let dir = ''
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const candidate = newShareToken()
    const target = join(root, candidate)
    try {
      await mkdir(target)
      token = candidate
      dir = target
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
    }
  }
  if (!dir) throw new Error('分配分享链接失败')
  const mediaDir = join(dir, 'media')
  await mkdir(mediaDir, { recursive: true })
  try {
    const collected = collectShareAssets(item)
    const assets = await mapLimit(collected, 4, async (asset) => {
      try {
        return await prepareShareAsset({ asset, mediaDir, filesDir, fetchImpl })
      } catch (err) {
        return { ...asset, file: '', ext: '', mime: '', bytes: 0, available: false, error: String(err?.message || err).slice(0, 200) }
      }
    })
    const tags = shareTagsOf(item, customTags)
    const counts = {
      videos: assets.filter(asset => asset.kind === 'video' && asset.available).length,
      images: assets.filter(asset => asset.kind === 'image' && asset.available).length,
      transcriptSegments: Array.isArray(item.clip?.transcript?.segments) ? item.clip.transcript.segments.length : 0,
    }
    const share = {
      version: 1,
      token,
      itemId: item.id,
      title: item.title || '',
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SHARE_TTL_MS).toISOString(),
      assets,
      customTags: tags.custom,
      socialTags: tags.social,
      counts,
      item,
    }
    await writeFile(join(dir, 'share.json'), JSON.stringify(share, null, 2))
    await writeFile(join(dir, 'content.md'), buildShareMarkdown({ item, share, origin, dir }))
    return { share, dir, file: join(dir, 'content.md') }
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

/** 给前端 / JSON 接口的分享摘要（includeItem=true 时带上完整 item 快照）。 */
export function shareClientPayload({ share, dir, origin, includeItem = false }) {
  const url = shareUrl(origin, share.token)
  return {
    token: share.token,
    url,
    markdownUrl: url,
    jsonUrl: `${url}?format=json`,
    itemId: share.itemId,
    title: share.title,
    createdAt: share.createdAt,
    expiresAt: share.expiresAt,
    dir,
    file: join(dir, 'content.md'),
    counts: share.counts ?? { videos: 0, images: 0, transcriptSegments: 0 },
    customTags: share.customTags ?? [],
    socialTags: share.socialTags ?? [],
    assets: (share.assets ?? []).map(asset => ({
      key: asset.key,
      role: asset.role,
      label: asset.label,
      kind: asset.kind,
      file: asset.file || '',
      bytes: asset.bytes || 0,
      available: Boolean(asset.available),
      error: asset.error || '',
      src: asset.src,
      url: asset.available && asset.file ? shareAssetUrl(origin, share.token, asset.file) : null,
    })),
    ...(includeItem ? { item: share.item } : {}),
  }
}
