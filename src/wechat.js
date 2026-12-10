// 公众号文章：mp.weixin.qq.com 的页面里就有全文和图片，直接解析 #js_content，不用跑 yt-dlp。
// 抓下来的图片由 clip.js 下载后走原来的存储（七牛 / 本地），正文按「文字段 + 图片」的顺序保留。
import { assertPublicUrl } from './harvest.js'

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MAX_BYTES = 8_000_000
const MAX_IMAGES = 12

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

function decodeText(text) {
  return String(text).replace(/&(#?\w+);/g, (match, name) => ENTITIES[name] ?? match)
}

/** 只认公众号的文章页（/s、/s/xxx），订阅号和其它页面不掺和。 */
export function isWechatArticle(url) {
  return /^https?:\/\/mp\.weixin\.qq\.com\/s(?:[/?#]|$)/i.test(String(url))
}

/**
 * 把 #js_content 里的 HTML 拆成按原文顺序的块。
 * @param {string} html - 文章页 HTML。
 * @returns {{blocks: object[], images: string[], text: string}|null} 正文块；没有正文时 null。
 */
export function parseArticle(html) {
  const source = String(html || '')
  const start = source.indexOf('id="js_content"')
  if (start < 0) return null
  const open = source.indexOf('>', start)
  const end = source.indexOf('<script', open)
  if (open < 0 || end < 0) return null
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
  if (!blocks.length) return null
  const images = [...new Set(blocks.filter(block => block.type === 'image').map(block => block.src))].slice(0, MAX_IMAGES)
  const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
  return { blocks, images, text }
}

/**
 * 标题 / 作者 / 发布时间 / 摘要。
 * @param {string} html - 文章页 HTML。
 * @returns {{title: string, summary: string, author: string, publishedAt: string|null}} 元信息。
 */
export function parseMeta(html) {
  const source = String(html || '')
  const pick = regex => {
    const value = regex.exec(source)?.[1]
    return value ? decodeText(value).replace(/<[^>]+>/g, '').trim() : ''
  }
  const title = pick(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || pick(/id="activity-name"[^>]*>([\s\S]*?)<\/h1>/i)
  const summary = pick(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i) || pick(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i)
  const author = pick(/var nickname = (?:htmlDecode\()?"([^"]*)"/) || pick(/id="js_name"[^>]*>([\s\S]*?)<\/a>/i)
  const ct = /var ct = "(\d{10})"/.exec(source)?.[1]
  const publishedAt = ct ? new Date(Number(ct) * 1000).toISOString() : null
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
