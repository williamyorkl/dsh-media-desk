// 链接剪藏：抓元数据、下载视频、压到网页能播的尺寸，再落到本地或七牛。
// 下载优先用平台自己的脚本（小红书），其余平台一律走 yt-dlp（YouTube / X / B 站 / 抖音…）。
import { execFile } from 'node:child_process'
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { harvest } from './harvest.js'
import { asrStatus, transcribe } from './asr.js'
import { ocrFiles, ocrStatus } from './ocr.js'
import { isWechatArticle, wechatArticle } from './wechat.js'
import { layoutProfileOf } from './layout.js'
import { mediaEnv } from './scenes.js'

const run = promisify(execFile)
const XHS = join(homedir(), '.dsh', 'skills', 'media-collection', 'scripts', 'xhs_download.py')

/** 单条剪藏视频的体积上限，超过就用 ffmpeg 压小。 */
export const CLIP_LIMIT = 14 * 1024 * 1024

/** 平台识别。返回稳定的小写标识，界面上再翻译成人话。 */
export function platformOf(raw) {
  let host = ''
  try {
    host = new URL(String(raw)).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return 'web'
  }
  const at = suffix => host === suffix || host.endsWith(`.${suffix}`)
  if (at('xiaohongshu.com') || at('xhslink.cn') || at('xhslink.com')) return 'xiaohongshu'
  if (at('youtube.com') || at('youtu.be')) return 'youtube'
  if (at('x.com') || at('twitter.com')) return 'x'
  if (at('bilibili.com') || at('b23.tv')) return 'bilibili'
  if (at('douyin.com') || at('v.douyin.com')) return 'douyin'
  return 'web'
}

/** 七牛上的对象名：固定前缀 + 条目 id，重复剪同一篇会覆盖而不是堆垃圾。 */
export function clipObjectKey(prefix, itemId, ext) {
  const clean = String(prefix || 'media-desk/clips').replace(/^\/+|\/+$/g, '')
  const safe = String(itemId || 'clip').replace(/[^A-Za-z0-9_-]/g, '')
  return `${clean}/${safe}/${safe}${ext}`
}

/**
 * 从命令行输出里取 JSON（小红书脚本前面会打进度，--info 又是多行美化 JSON）。
 * 先定位最后一个行首或串首的 `{`，解析不通就往前找能闭合的位置重试。
 */
export function lastJson(text) {
  const raw = String(text || '').trim()
  if (!raw) return null
  const at = raw.lastIndexOf('\n{')
  const start = at >= 0 ? at + 1 : raw.indexOf('{')
  if (start < 0) return null
  const body = raw.slice(start)
  try {
    return JSON.parse(body)
  } catch {}
  for (let i = body.length; i > 0; i -= 1) {
    const ch = body[i - 1]
    if (ch !== '}' && ch !== ']') continue
    try {
      return JSON.parse(body.slice(0, i))
    } catch {}
  }
  return null
}

const exec = (cmd, args, options = {}) => run(cmd, args, { env: mediaEnv(), maxBuffer: 64 * 1024 * 1024, ...options })

function topicsOf(text) {
  const tags = []
  for (const match of String(text || '').matchAll(/#([^#\s\[\]]+)(?:\[话题\])?/g)) {
    const name = match[1].trim()
    if (name && !tags.includes(name)) tags.push(name)
    if (tags.length >= 10) break
  }
  return tags
}

async function xhsInfo(url) {
  const { stdout } = await exec('python3', [XHS, url, '--info'], { timeout: 180_000 })
  const info = lastJson(stdout)
  if (!info?.ok) throw new Error('小红书页面没解析出来')
  return { platform: 'xiaohongshu', title: info.title || '', text: info.desc || '', images: info.images || [], type: info.type, socialTags: topicsOf(info.desc) }
}

const cookieArgs = cookiesFile => (cookiesFile ? ['--cookies', cookiesFile] : [])

/** 取 cookie 前先跑一次刷新命令（比如从浏览器重新导出），失败不打断剪藏。 */
export async function refreshCookies(command) {
  if (!command) return
  try {
    await exec('bash', ['-lc', command], { timeout: 120_000 })
  } catch {}
}

async function ytInfo(url, cookiesFile) {
  const { stdout } = await exec('yt-dlp', ['-J', '--no-warnings', '--no-playlist', ...cookieArgs(cookiesFile), url], { timeout: 180_000 })
  const data = JSON.parse(stdout)
  return {
    platform: platformOf(url),
    title: data.title || '',
    text: data.description || '',
    duration: data.duration || 0,
    thumbnail: data.thumbnail || null,
    images: data.thumbnail ? [data.thumbnail] : [],
    type: 'video',
    socialTags: Array.isArray(data.tags) ? data.tags.slice(0, 10) : [],
  }
}

/**
 * 只下某一段时 yt-dlp 的参数。整条 4K 有时要下好几百兆，等不起；
 * 自动配片也只该拿「那一场」，不是整部电影。
 * @param {{start?: number, end?: number}|null} section - 秒
 * @returns {string[]}
 */
export function sectionArgs(section) {
  if (!section) return []
  const start = Math.max(0, Number(section.start) || 0)
  const end = Math.max(start + 1, Number(section.end) || 0)
  return ['--download-sections', `*${start.toFixed(1)}-${end.toFixed(1)}`, '--force-keyframes-at-cuts']
}

/**
 * 下原片（给剪辑用）：不限 720，能拿到多高拿多高。
 * 导入时那份是网页能播的压缩版，做成片会糊，所以剪辑前按需重下一份。
 * @param {string} url - 原视频链接。
 * @param {string} dir - 临时目录。
 * @param {{cookiesFile?: string, maxHeight?: number, section?: {start: number, end: number}}} [options] - cookies、画质上限和只下的那一段。
 * @returns {Promise<string|null>} 本地文件路径。
 */
export async function downloadOriginal(url, dir, { cookiesFile = '', maxHeight = 2160, section = null } = {}) {
  const template = join(dir, 'orig.%(ext)s')
  await exec('yt-dlp', [
    '-f', `bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/b`,
    '--merge-output-format', 'mp4', '--no-playlist', '--no-warnings',
    ...sectionArgs(section), ...cookieArgs(cookiesFile), '-o', template, url,
  ], { timeout: 1_800_000 })
  const found = await exec('bash', ['-lc', `ls -1 "${dir}"/orig.* 2>/dev/null | head -1`])
  return found.stdout.trim() || null
}

/** 图片宽高：有了它界面才能先占位，图加载完不会把正文顶得跳一下。 */
async function imageSize(file) {
  try {
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file])
    const stream = JSON.parse(stdout || '{}').streams?.[0] ?? {}
    const w = Number(stream.width) || 0
    const h = Number(stream.height) || 0
    return w && h ? { w, h } : {}
  } catch {
    return {}
  }
}

/** 下载公众号正文里的配图（顺序即原文顺序）。 */
async function downloadArticleImages(urls, dir) {
  const downloaded = []
  for (const [index, url] of (urls ?? []).entries()) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', referer: 'https://mp.weixin.qq.com/' },
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) continue
      const type = String(res.headers.get('content-type') || '').toLowerCase()
      const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : type.includes('gif') ? '.gif' : '.jpg'
      const file = join(dir, `article-${index + 1}${ext}`)
      await writeFile(file, Buffer.from(await res.arrayBuffer()))
      const size = await imageSize(file)
      downloaded.push({ url, file, ...size })
    } catch {}
  }
  return downloaded
}

/** 下到临时目录，返回视频文件路径（图片笔记则返回 null + 图片列表）。 */
async function download(url, platform, dir, cookiesFile, section = null) {
  if (platform === 'xiaohongshu') {
    const { stdout } = await exec('python3', [XHS, url, '--dir', dir], { timeout: 900_000 })
    const info = lastJson(stdout)
    if (!info?.ok) throw new Error('小红书下载失败')
    if (info.type !== 'video') return { video: null, images: info.files || [] }
    return { video: info.files?.[0] ?? null, images: [] }
  }
  const template = join(dir, 'source.%(ext)s')
  await exec('yt-dlp', [
    '-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[ext=mp4]/b',
    '--merge-output-format', 'mp4', '--no-playlist', '--no-warnings',
    ...sectionArgs(section), ...cookieArgs(cookiesFile), '-o', template, url,
  ], { timeout: 1_800_000 })
  const found = await exec('bash', ['-lc', `ls -1 "${dir}"/source.* 2>/dev/null | head -1`])
  const file = found.stdout.trim()
  return { video: file || null, images: [] }
}

async function videoSize(file) {
  const { stdout } = await exec('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file,
  ])
  const stream = JSON.parse(stdout || '{}').streams?.[0] ?? {}
  return { w: Number(stream.width) || 0, h: Number(stream.height) || 0 }
}

/** 落盘后的真实时长（秒）：只下了一段时，info.duration 是整条视频的，不能直接当素材时长用。 */
async function videoDuration(file) {
  try {
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file])
    const sec = Number(JSON.parse(stdout || '{}').format?.duration) || 0
    return sec > 0 ? Math.round(sec * 10) / 10 : 0
  } catch {
    return 0
  }
}

/** 超过上限就压：先 720 宽 CRF33，仍超标再按码率压到 480 宽。 */
async function shrink(file) {
  const info = await stat(file)
  if (info.size <= CLIP_LIMIT) return file
  const small = `${file}.small.mp4`
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-c:v', 'libx264', '-crf', '33', '-preset', 'veryfast', '-vf', 'scale=720:-2', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', small])
  if ((await stat(small)).size <= CLIP_LIMIT) return small
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file])
  const duration = Number(JSON.parse(stdout || '{}').format?.duration) || 60
  const kbps = Math.max(120, Math.floor((CLIP_LIMIT * 8) / (duration * 1000) * 0.85))
  const tiny = `${file}.tiny.mp4`
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-c:v', 'libx264', '-b:v', `${kbps}k`, '-maxrate', `${Math.floor(kbps * 1.3)}k`, '-bufsize', `${kbps * 2}k`, '-preset', 'slow', '-vf', 'scale=480:-2', '-c:a', 'aac', '-b:a', '48k', '-ac', '1', '-movflags', '+faststart', tiny])
  return (await stat(tiny)).size < (await stat(small)).size ? tiny : small
}

async function poster(file, dir) {
  const out = join(dir, 'poster.jpg')
  try {
    await exec('ffmpeg', ['-v', 'error', '-y', '-ss', '2', '-i', file, '-frames:v', '1', '-q:v', '3', out])
  } catch {
    await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-frames:v', '1', '-q:v', '3', out])
  }
  return out
}

async function qiniuUpload(file, key, clipSettings) {
  const { bucket, domain } = clipSettings
  if (!bucket) throw new Error('没配置七牛空间')
  await exec('qn', ['upload', bucket, file, '--key', key, '--overwrite', '--json'], { timeout: 600_000 })
  const args = ['url', bucket, key, '--json']
  if (domain) args.push('--domain', domain)
  const { stdout } = await exec('qn', args)
  const url = JSON.parse(stdout)?.data?.url
  if (!url) throw new Error('七牛没返回访问地址')
  const scheme = clipSettings?.scheme ?? 'auto'
  if (scheme === 'http') return url.replace(/^https:/, 'http:')
  if (scheme === 'https') return url.replace(/^http:/, 'https:')
  // auto：七牛测试域名（*.gdipper.com）没有证书，只能 http；自定义域名保持 https
  return /(^|\.)gdipper\.com(:\d+)?\//.test(url) ? url.replace(/^https:/, 'http:') : url
}

function storageOf(settings) {
  const clip = settings?.clip ?? {}
  return {
    storage: clip.storage === 'qiniu' ? 'qiniu' : 'local',
    bucket: clip.bucket ?? '',
    domain: clip.domain ?? '',
    prefix: clip.prefix ?? 'media-desk/clips',
    cookiesFile: clip.cookiesFile ?? '',
    cookieRefresh: clip.cookieRefresh ?? '',
    asr: { enabled: clip.asr?.enabled !== false, model: clip.asr?.model ?? '', lang: clip.asr?.lang ?? 'zh' },
    // auto = 按域名判断（七牛测试域名只能 http）；也可强制 http/https
    scheme: ['http', 'https'].includes(clip.scheme) ? clip.scheme : 'auto',
  }
}

async function storeLocal({ video, cover, imageFiles }, itemId, filesDir) {
  await mkdir(filesDir, { recursive: true })
  const result = { storage: 'local' }
  if (video) {
    const name = `clip-${itemId}${extname(video) || '.mp4'}`
    await copyFile(video, join(filesDir, name))
    const size = await videoSize(join(filesDir, name))
    result.video = { src: `media-desk/files/${name}`, w: size.w, h: size.h }
  }
  if (cover) {
    const name = `clip-${itemId}.jpg`
    await copyFile(cover, join(filesDir, name))
    result.poster = `media-desk/files/${name}`
    if (result.video) result.video.poster = result.poster
  }
  result.images = []
  // 上限在调用方按平台切好了（公众号 12 张、其他 6 张），这里直接照单落盘
  for (const [index, file] of (imageFiles ?? []).entries()) {
    const name = `clip-${itemId}-${index + 1}${extname(file) || '.jpg'}`
    await copyFile(file, join(filesDir, name))
    result.images.push({ src: `media-desk/files/${name}` })
  }
  return result
}

async function storeQiniu({ video, cover, imageFiles }, itemId, clipSettings, maxImages = 6) {
  const result = { storage: 'qiniu' }
  if (video) {
    const url = await qiniuUpload(video, clipObjectKey(clipSettings.prefix, itemId, extname(video) || '.mp4'), clipSettings)
    const size = await videoSize(video)
    result.video = { src: url, w: size.w, h: size.h }
  }
  if (cover) result.video = { ...(result.video ?? {}), poster: await qiniuUpload(cover, clipObjectKey(clipSettings.prefix, `${itemId}-cover`, '.jpg'), clipSettings) }
  result.images = []
  for (const [index, file] of (imageFiles ?? []).slice(0, maxImages).entries()) {
    const src = await qiniuUpload(file, clipObjectKey(clipSettings.prefix, `${itemId}-${index + 1}`, extname(file) || '.jpg'), clipSettings)
    const size = await imageSize(file)
    result.images.push({ src, ...size })
  }
  return result
}

/**
 * 剪藏一条链接。调用方负责把结果写进条目（item.clip）。
 * @param {{url: string, itemId: string, filesDir: string, settings: object, section?: {start: number, end: number}|null}} input
 *   section：只下这一段（自动配片从长片源里截名场面用），下到的文件时间轴从 0 开始。
 * @returns {Promise<object>} 可直接存进 item.clip 的记录
 */
export async function buildClip({ url, itemId, filesDir, settings, fallbackTitle = '', onStage, purpose = 'idea', section = null }) {
  // 片源只要视频本身和封面：转录和 OCR 都是给写稿用的，跳过能省一次 ASR 和一次视觉识别
  const textNeeded = purpose !== 'footage'
  const platform = platformOf(url)
  const dir = join(tmpdir(), `desk-clip-${itemId}-${Date.now()}`)
  await mkdir(dir, { recursive: true })
  try {
    const clipSettings = storageOf(settings)
    let info
    let media
    let article = null
    let articleFiles = []
    if (isWechatArticle(url)) {
      // 公众号文章：页面里就有全文和配图，抓下来再按顺序落到七牛
      article = await wechatArticle(url)
      articleFiles = await downloadArticleImages(article.images, dir)
      info = { platform: 'wechat', title: article.title, text: article.text, summary: article.summary, author: article.author, publishedAt: article.publishedAt, images: [], socialTags: topicsOf(article.text) }
      media = { video: null, images: articleFiles.map(row => row.file) }
    } else if (platform === 'xiaohongshu') {
      info = await xhsInfo(url)
      media = await download(url, platform, dir, clipSettings.cookiesFile)
    } else {
      await refreshCookies(clipSettings.cookieRefresh)
      try {
        info = await ytInfo(url, clipSettings.cookiesFile)
        media = await download(url, platform, dir, clipSettings.cookiesFile, section)
      } catch (err) {
        // yt-dlp 不支持这类页面（或平台不让抓）时，退回读 og 元数据，至少把文字和封面留住
        const page = await harvest(url)
        if (!page.title && !page.description) throw err
        // 抓不到时 og 标题常是「- YouTube」这类空壳，优先用条目自己的标题
        const generic = !page.title || /^\s*-?\s*YouTube\s*$/.test(page.title)
        info = { platform: 'web', title: generic && fallbackTitle ? fallbackTitle : (page.title || fallbackTitle || ''), text: page.description || '', images: page.image ? [page.image] : [] }
        media = { video: null, images: [] }
      }
    }
    const imageFiles = (media.images?.length ? media.images : []).filter(row => typeof row === 'string')
    let video = null
    let cover = null
    let transcript = null
    let transcriptError = null
    if (media.video) {
      video = await shrink(media.video)
      cover = await poster(video, dir)
    } else if (imageFiles.length === 0 && info.thumbnail) {
      // 只有缩略图时把它当封面，正文还能看
      imageFiles.push(info.thumbnail)
    }
    // 网页兜底拿到的是远程图片地址，原样引用，不用下载复制
    const remoteOnly = !video && imageFiles.length > 0 && imageFiles.every(row => /^https?:/.test(row))
    const stored = remoteOnly
      ? { storage: 'link', images: imageFiles.slice(0, 6).map(src => ({ src })) }
      : clipSettings.storage === 'qiniu'
        ? await storeQiniu({ video, cover, imageFiles }, itemId, clipSettings, article ? 12 : 6)
        : await storeLocal({ video, cover, imageFiles: article ? imageFiles.slice(0, 12) : imageFiles }, itemId, filesDir)

    // 时长：片源卡片和剪辑都要它。只下了一段时，info 里的是整条源视频的时长，
    // 必须用落盘文件重新量一次，否则素材时间轴会拖到两小时之外。
    if (stored.video) {
      const ownDur = section ? await videoDuration(video) : 0
      const durSec = ownDur || Number(info.duration) || 0
      if (durSec > 0) stored.video.dur = Math.round(durSec * 1000)
    }

    // 图片素材：先认出图里的文字，分析才有内容可用
    let ocr = null
    if (textNeeded && !media.video && imageFiles.length && clipSettings.ocr !== false && ocrStatus().ok) {
      try {
        const result = await ocrFiles(imageFiles.slice(0, 6))
        if (result.text) ocr = { text: result.text, engine: 'vision', images: result.items.length, at: new Date().toISOString() }
      } catch {}
    }

    // 第一步（下载→压缩→上传）完成后先落一次，让视频能马上看
    // 公众号：正文块里的图片换成上传后的地址，顺序和原文一致
    let articleBlocks = null
    if (article) {
      const uploaded = new Map(articleFiles.map((row, index) => [row.url, { src: stored.images?.[index]?.src, w: row.w, h: row.h }]))
      articleBlocks = article.blocks.flatMap(block => {
        if (block.type !== 'image') return [block]
        const hit = uploaded.get(block.src)
        if (!hit?.src) return []
        return [{ type: 'image', src: hit.src, ...(hit.w && hit.h ? { w: hit.w, h: hit.h } : {}) }]
      })
    }
    const base = {
      status: 'running',
      stage: video && textNeeded && clipSettings.asr.enabled ? 'transcribing' : 'done',
      platform: info.platform ?? platform,
      // 排版档案在服务端定一次，前端不再靠猜：素材一落定就写进去
      profile: layoutProfileOf({
        platform: info.platform ?? platform,
        video: video ? { src: 'x' } : null,
        images: stored.images ?? [],
        article: articleBlocks ? { blocks: articleBlocks } : null,
      }),
      sourceUrl: url,
      title: info.title || '',
      text: info.text || '',
      ...(info.summary ? { summary: info.summary } : {}),
      ...(articleBlocks ? { article: { title: article.title, author: article.author, publishedAt: article.publishedAt, blocks: articleBlocks } } : {}),
      socialTags: info.socialTags ?? topicsOf(info.text),
      // 这条素材在原视频里的位置：0 就是「素材 0 秒」对应的原片秒数，重新下高清版时按它对齐
      ...(section ? { section: { start: Math.max(0, Math.round((Number(section.start) || 0) * 10) / 10), end: Math.max(0, Math.round((Number(section.end) || 0) * 10) / 10) } } : {}),
      ...stored,
    }
    if (onStage) {
      try {
        await onStage(base)
      } catch {}
    }

    // 第二步：本地转写（片源不需要）
    if (video && textNeeded && clipSettings.asr.enabled) {
      try {
        transcript = await transcribe(video, { dir, model: clipSettings.asr.model, lang: clipSettings.asr.lang })
      } catch (err) {
        transcriptError = err.message
      }
    }
    return {
      ...base,
      status: 'done',
      stage: 'done',
      ...(transcript ? { transcript } : {}),
      ...(ocr ? { ocr } : {}),
      ...(transcriptError ? { transcriptError } : {}),
      fetchedAt: new Date().toISOString(),
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
