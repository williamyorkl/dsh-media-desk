// 博主主页链接的解析与公开资料抓取。
// 分享短链（小红书 / 抖音 / B 站 / TikTok）先跟跳转，再判断是主页还是单条内容。
import { assertPublicUrl, harvest } from './harvest.js'
import { extractUrl } from './url.js'
import { parseLink } from './creator.js'
import { tr } from './i18n.js'

const MAX_BYTES = 1_500_000
const MAX_HOPS = 5
const PAGE_TIMEOUT_MS = 10_000
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return String(text ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (all, name) => named[name.toLowerCase()] ?? all)
    .trim()
}

function metaContent(html, names) {
  for (const name of names) {
    const a = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i').exec(html)
    if (a?.[1]) return decodeEntities(a[1])
    const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i').exec(html)
    if (b?.[1]) return decodeEntities(b[1])
  }
  return ''
}

function titleTag(html) {
  return decodeEntities(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '')
}

function decodeJsonString(raw) {
  try {
    return JSON.parse(`"${raw}"`)
  } catch {
    return String(raw ?? '').replace(/\\"/g, '"').replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  }
}

function parseFollowerValue(value) {
  const text = String(value ?? '').trim()
  const match = /^([\d.,]+)\s*(万|千|亿|w|k|m)?/i.exec(text)
  if (!match) return null
  const unit = { 万: 1e4, 千: 1e3, 亿: 1e8, w: 1e4, k: 1e3, m: 1e6 }[String(match[2] ?? '').toLowerCase()] ?? 1
  const n = Number(match[1].replace(/,/g, '')) * unit
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}

function followersFromHtml(html, description) {
  const embedded = /"fans"\s*:\s*"([^"]+)"/i.exec(html)?.[1]
  if (embedded) {
    const n = parseFollowerValue(embedded)
    if (n) return n
  }
  const m = /([\d.,]+)\s*(万|千|亿|w|k|m)?\s*(?:位|个)?\s*粉丝/i.exec(description || '')
  return m ? parseFollowerValue(`${m[1]}${m[2] ?? ''}`) : null
}

/** 从主页标题里去掉平台后缀、@ 和「的个人主页」。 */
export function cleanProfileName(title, platform = '') {
  let name = String(title ?? '').trim()
  if (!name) return ''
  name = name.replace(/^@+/, '')
  name = name.replace(/\s*(?:的)?(?:个人)?主页\s*$/u, '')
  name = name.replace(/\s*[-–—|·]\s*(?:小红书|抖音|哔哩哔哩|bilibili|YouTube|TikTok|Instagram|\bX\b).*$/i, '')
  if (platform === 'xiaohongshu') name = name.replace(/\s*[-–—|·]\s*小红书.*$/i, '')
  return name.trim().slice(0, 80)
}

/**
 * 解析小红书的公开主页 HTML：昵称、简介、头像、粉丝数。
 * 这些字段在分享页的 HTML 里用 JSON 内嵌，不依赖登录或 Monid。
 */
export function profileFromXhsHtml(html) {
  const title = metaContent(html, ['og:title', 'twitter:title']) || titleTag(html)
  const description = metaContent(html, ['og:description', 'description', 'twitter:description'])
  const nicknames = [...String(html).matchAll(/"nickname"\s*:\s*"((?:\\.|[^"\\])*)"/g)]
    .map(match => decodeJsonString(match[1]))
    .filter(Boolean)
  const bios = [...String(html).matchAll(/"desc"\s*:\s*"((?:\\.|[^"\\])*)"/g)]
    .map(match => decodeJsonString(match[1]))
    .filter(value => value && value.length <= 300)
  const images = [...String(html).matchAll(/https:\/\/[^"'\s<>\\]+\.(?:jpg|jpeg|png|webp)/gi)].map(match => match[0].replace(/&amp;/gi, '&'))
  const avatar = images.find(url => /sns-avatar|\/avatar\//i.test(url)) || ''
  const name = cleanProfileName(nicknames[0] || title, 'xiaohongshu')
  const bio = bios.sort((a, b) => b.length - a.length)[0] || ''
  const followers = followersFromHtml(html, description)
  if (!name && !followers && !avatar) return null
  return { name, bio, avatar, followers, title, description }
}

/** 其他平台的公开主页：复用现成的 harvest（og 标题、简介、封面、粉丝数）。 */
export function profileFromHarvest(info, parsed) {
  if (!info) return null
  return {
    name: cleanProfileName(info.title || '', parsed?.platform) || '',
    bio: info.description || '',
    avatar: info.image || '',
    followers: Number.isFinite(info.followers) && info.followers > 0 ? info.followers : null,
    title: info.title || '',
    description: info.description || '',
  }
}

/** 从一条小红书笔记页里找作者；页面 JSON 里的第一个 user 对象就是作者。 */
export function xhsAuthorFromHtml(html) {
  const blocks = [...String(html).matchAll(/"user"\s*:\s*\{([^{}]+)\}/g)].map(match => match[1])
  for (const block of blocks) {
    const id = /"userId"\s*:\s*"([0-9a-f]{24})"/i.exec(block)?.[1]
    const rawName = /"nickName"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(block)?.[1] ?? /"nickname"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(block)?.[1]
    const name = rawName ? decodeJsonString(rawName) : ''
    if (id && name) {
      return { platform: 'xiaohongshu', id, handle: id, name, url: `https://www.xiaohongshu.com/user/profile/${id}` }
    }
  }
  return null
}

/**
 * 给已有灵感补作者：小红书笔记用移动端 UA 打开；失败返回 null，不打断收藏流程。
 */
export async function fetchXhsPostAuthor(rawUrl, { fetchImpl = fetch, checkUrl = assertPublicUrl } = {}) {
  let parsed
  try {
    parsed = await resolveSharedLink(rawUrl, { fetchImpl, checkUrl })
  } catch {
    return null
  }
  if (!parsed || parsed.kind !== 'post') return null
  const page = await fetchHtmlPage(parsed.url, { fetchImpl, checkUrl })
  return xhsAuthorFromHtml(page.html)
}

/** YouTube 的公开 oEmbed 接口会返回频道名和频道链接，不需要 yt-dlp 或登录。 */
export async function fetchYouTubeAuthor(rawUrl, { fetchImpl = fetch } = {}) {
  const parsed = parseLink(rawUrl)
  if (!parsed || parsed.platform !== 'youtube' || parsed.kind !== 'post') return null
  let videoId = ''
  try {
    videoId = new URL(parsed.url).searchParams.get('v') || ''
  } catch {}
  if (!videoId) return null
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`
  const res = await fetchImpl(endpoint, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) return null
  let data
  try {
    data = await res.json()
  } catch {
    return null
  }
  const url = String(data?.author_url ?? '')
  const channelId = /\/channel\/([\w-]+)/.exec(url)?.[1] || ''
  const at = /\/@([^/?]+)/.exec(url)?.[1] || ''
  return {
    platform: 'youtube',
    id: channelId,
    handle: at ? `@${at}` : '',
    name: decodeEntities(data?.author_name ?? ''),
    url,
  }
}

async function readBody(res, maxBytes) {
  if (!res.body?.getReader) {
    const buffer = Buffer.from(await res.arrayBuffer())
    return buffer.subarray(0, maxBytes).toString('utf8')
  }
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  while (size < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(Buffer.from(value))
    size += value.length
  }
  await reader.cancel().catch(() => {})
  return Buffer.concat(chunks).toString('utf8')
}

async function fetchHtmlPage(rawUrl, { fetchImpl = fetch, checkUrl = assertPublicUrl } = {}) {
  let current = rawUrl
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    let target
    try {
      target = await checkUrl(current)
    } catch (err) {
      throw Object.assign(new Error(tr('这个链接不能抓取：{error}', { error: err.message })), { status: 400 })
    }
    let res
    try {
      res = await fetchImpl(target, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
        headers: {
          'user-agent': MOBILE_UA,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      })
    } catch (err) {
      throw Object.assign(new Error(tr('打开链接失败：{error}', { error: err.message })), { status: 502 })
    }
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      await Promise.resolve(res.body?.cancel?.()).catch(() => {})
      current = new URL(location, target).toString()
      continue
    }
    if (!res.ok) {
      throw Object.assign(new Error(tr('页面返回 {status}，可能需要登录或被平台拦截', { status: res.status })), { status: 502 })
    }
    const type = String(res.headers.get('content-type') || '')
    if (type && !/html|xml/i.test(type)) throw Object.assign(new Error(tr('这条链接打开后不是网页')), { status: 400 })
    return { url: current, html: await readBody(res, MAX_BYTES) }
  }
  throw Object.assign(new Error(tr('短链跳转次数太多，没能打开')), { status: 400 })
}

/**
 * 从整段分享文案里提取 URL；如果是短链，跟到最终页面再判断是主页还是单条内容。
 * @param {string} text - 可能是纯链接，也可能是「复制口令… https://xhslink.com/...」。
 * @returns {Promise<ReturnType<typeof parseLink>>}
 */
export async function resolveSharedLink(text, { fetchImpl = fetch, checkUrl = assertPublicUrl } = {}) {
  const found = extractUrl(text)
  if (!found) throw Object.assign(new Error(tr('没找到链接，请贴一条链接或包含链接的分享文案')), { status: 400 })
  const direct = parseLink(found)
  if (!direct) throw Object.assign(new Error(tr('这个链接打不开，请检查一下')), { status: 400 })
  if (direct.kind !== 'short') return direct
  const page = await fetchHtmlPage(found, { fetchImpl, checkUrl })
  const parsed = parseLink(page.url)
  if (!parsed) throw Object.assign(new Error(tr('短链打开后没认出这是什么页面')), { status: 400 })
  if (parsed.kind === 'link' && /login|signin|passport/i.test(new URL(page.url).pathname)) {
    throw Object.assign(new Error(tr('短链打开后是登录页，可能已经过期，请重新复制分享文案')), { status: 400 })
  }
  if (parsed.kind === 'short') {
    throw Object.assign(new Error(tr('这条短链没能解析出博主主页或单条内容')), { status: 400 })
  }
  return parsed
}

/**
 * 收藏博主时顺手抓公开主页资料；失败时调用方仍然可以只保存链接。
 * @param {{url: string, platform: string, handle: string}} parsed
 */
export async function fetchCreatorProfile(parsed, { fetchImpl = fetch, checkUrl = assertPublicUrl } = {}) {
  if (!parsed?.url) return null
  if (parsed.platform === 'xiaohongshu') {
    const page = await fetchHtmlPage(parsed.url, { fetchImpl, checkUrl })
    return profileFromXhsHtml(page.html)
  }
  const info = await harvest(parsed.url, fetchImpl)
  return profileFromHarvest(info, parsed)
}
