// 公众号文章：页面里就有全文和图片，直接解析，不用跑 yt-dlp。
// 正文有两个来源，两种页面都得认：
//   - 老版图文页：#js_content 里的 HTML，图在 <img data-src>。
//   - 新版「文字消息」页（page_type 2 / item_show_type 10，小绿书那种图文贴）：
//     页面根本没有 #js_content，正文只存在页内脚本的 window.cgiDataNew 里
//     （content_noencode / text_page_info.content），配图在 picture_page_info_list。
// 抓下来的图片由 clip.js 下载后走原来的存储（七牛 / 本地），正文按顺序保留。
import { assertPublicUrl } from './harvest.js'

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MAX_BYTES = 8_000_000
const MAX_IMAGES = 12
// 页内脚本里图片列表后面紧跟正文，扫的时候在这里收住，别把别的对象的 cdn_url 也算进来
const PAYLOAD_LIMIT = 40_000

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

function decodeText(text) {
  return String(text).replace(/&(#?\w+);/g, (match, name) => ENTITIES[name] ?? match)
}

/** 页内脚本里 JS 字符串的转义换成真字符：\x0a 是换行，\u3000 是空格，\' 是引号。 */
function decodeJsString(raw) {
  return String(raw).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[\s\S])/g, (match, esc) => {
    if (esc.length > 1) return String.fromCharCode(parseInt(esc.slice(1), 16))
    const simple = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"' }
    return simple[esc] ?? esc
  })
}

// 单引号 JS 字符串字面量（含转义），页内脚本里的字段都是这个形状
const QUOTED = /'((?:[^'\\]|\\.)*)'/

/** 页内脚本里的数据字段：新版页面没有 DOM 正文时的唯一来源。 */
const PAYLOAD = {
  content: new RegExp(`content_noencode:\\s*${QUOTED.source}`),
  text: new RegExp(`text_page_info:\\s*\\{\\s*content:\\s*${QUOTED.source}`),
  title: new RegExp(`\\btitle:\\s*${QUOTED.source}`),
  author: new RegExp(`nick_name:\\s*${QUOTED.source}`),
  ct: /ori_create_time:\s*'(\d{10})'/,
  date: /create_time:\s*'(\d{4}-\d{2}-\d{2} \d{2}:\d{2})'/,
}

/** 读一个页内数据字段，读到就解码，读不到给空串。 */
function payloadField(source, key) {
  const raw = PAYLOAD[key].exec(source)?.[1]
  return raw == null ? '' : decodeText(decodeJsString(raw)).trim()
}

/** 只认公众号的文章页（/s、/s/xxx），订阅号和其它页面不掺和。 */
export function isWechatArticle(url) {
  return /^https?:\/\/mp\.weixin\.qq\.com\/s(?:[/?#]|$)/i.test(String(url))
}

/** 老版图文页：#js_content 里的标签拆成文字段和图片，按原文顺序。 */
function htmlBlocks(source) {
  const start = source.indexOf('id="js_content"')
  if (start < 0) return []
  const open = source.indexOf('>', start)
  const end = source.indexOf('<script', open)
  if (open < 0 || end < 0) return []
  const body = source.slice(open + 1, end)
  const blocks = []
  for (const part of body.split(/(<img\b[^>]*>)/i)) {
    if (/^<img/i.test(part)) {
      const raw = /data-src="([^"]+)"/i.exec(part)?.[1] || /src="([^"]+)"/i.exec(part)?.[1] || ''
      const src = decodeText(raw).trim()
      if (/^https?:\/\//i.test(src)) blocks.push({ type: 'image', src })
      continue
    }
    const text = decodeText(part
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/(p|section|div|h[1-6]|blockquote|li|tr|td)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''))
      .split('\n')
      .map(line => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
    if (text) blocks.push({ type: 'text', text })
  }
  return blocks
}

/** 新版文字消息的配图：picture_page_info_list 里每张图一个 cdn_url。 */
function payloadImages(source) {
  const start = source.indexOf('picture_page_info_list')
  if (start < 0) return []
  const tail = source.slice(start, start + PAYLOAD_LIMIT)
  // 列表之后就是正文/视频信息，越过去再扫会捞到别的对象的图
  const stops = ['text_page_info', 'video_page_info', 'content_noencode'].map(key => tail.indexOf(key, 1)).filter(at => at > 0)
  const region = stops.length ? tail.slice(0, Math.min(...stops)) : tail
  const urls = []
  for (const match of region.matchAll(/cdn_url:\s*'((?:[^'\\]|\\.)*)'/g)) {
    const src = decodeText(decodeJsString(match[1])).trim()
    if (/^https?:\/\//i.test(src)) urls.push(src)
  }
  return [...new Set(urls)].slice(0, MAX_IMAGES)
}

/** 新版文字消息：正文一段一行，空行不要；配图跟在文字后面。 */
function payloadBlocks(source) {
  const body = payloadField(source, 'content') || payloadField(source, 'text')
  const blocks = []
  for (const line of body.split(/\r?\n/)) {
    const text = line.replace(/\s+/g, ' ').trim()
    if (text) blocks.push({ type: 'text', text })
  }
  for (const src of payloadImages(source)) blocks.push({ type: 'image', src })
  return blocks
}

/** 收尾：图片去重截断，文字拼成一段全文。 */
function pack(blocks) {
  if (!blocks.length) return null
  const images = [...new Set(blocks.filter(block => block.type === 'image').map(block => block.src))].slice(0, MAX_IMAGES)
  const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
  return { blocks, images, text }
}

/**
 * 把文章页拆成按原文顺序的块。老版看 #js_content，新版看页内数据，都不认识就 null。
 * @param {string} html - 文章页 HTML。
 * @returns {{blocks: object[], images: string[], text: string}|null} 正文块；没有正文时 null。
 */
export function parseArticle(html) {
  const source = String(html || '')
  const carried = htmlBlocks(source)
  if (carried.length) return pack(carried)
  return pack(payloadBlocks(source))
}

/**
 * 标题 / 作者 / 发布时间 / 摘要。老版在 meta 和脚本变量里，新版在 cgiDataNew 里。
 * @param {string} html - 文章页 HTML。
 * @returns {{title: string, summary: string, author: string, publishedAt: string|null}} 元信息。
 */
export function parseMeta(html) {
  const source = String(html || '')
  const pick = regex => {
    const value = regex.exec(source)?.[1]
    return value ? decodeText(value).replace(/<[^>]+>/g, '').trim() : ''
  }
  const title = pick(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || pick(/id="activity-name"[^>]*>([\s\S]*?)<\/h1>/i) || payloadField(source, 'title')
  const summary = pick(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i) || pick(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i)
  const author = pick(/var nickname = (?:htmlDecode\()?"([^"]*)"/) || pick(/id="js_name"[^>]*>([\s\S]*?)<\/a>/i) || payloadField(source, 'author')
  // 新版页面没有 var ct，用 ori_create_time（秒）；只有「2026-12-11 16:13」这种字符串时按北京时间算
  const ct = /var ct = "(\d{10})"/.exec(source)?.[1] || PAYLOAD.ct.exec(source)?.[1]
  const stamp = PAYLOAD.date.exec(source)?.[1]
  const publishedAt = ct
    ? new Date(Number(ct) * 1000).toISOString()
    : stamp ? new Date(`${stamp.replace(' ', 'T')}:00+08:00`).toISOString() : null
  return { title, summary, author, publishedAt }
}

/**
 * 抓一篇公众号文章：正文块、图片列表、元信息。
 * @param {string} raw - 文章链接。
 * @param {typeof fetch} [fetchImpl] - 便于测试。
 * @returns {Promise<object>} { url, title, summary, author, publishedAt, blocks, images, text }
 */
export async function wechatArticle(raw, fetchImpl = fetch) {
  const url = await assertPublicUrl(raw)
  const res = await fetchImpl(url, {
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`公众号页面打不开：HTTP ${res.status}`)
  const html = await res.text()
  if (html.length > MAX_BYTES) throw new Error('公众号页面太大，先不抓了')
  const meta = parseMeta(html)
  const body = parseArticle(html)
  if (!body) throw new Error('这篇公众号没有正文（可能被删除、需要登录，或是一篇纯图片消息）')
  return { url: url.toString(), ...meta, ...body }
}
