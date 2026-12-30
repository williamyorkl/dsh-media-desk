// 桌面端（dsh-app://）把页面请求转发给宿主时，媒体会被当成不定长流：
// Chromium 拿到的 seekable 只有 [0,0]，点时间只能从头播、拖进度条也拖不动。
// 让页面改用「宿主绝对地址 + 每次启动换一把的令牌」直接取文件，绕开那层转发。
import { randomBytes, timingSafeEqual } from 'node:crypto'

/** 只放行这一种路径，别的接口一律还得走宿主鉴权。 */
const FILES = /^\/media-desk\/files\/[\w.-]+$/

/** 页面用的宿主来源：从实际请求的协议与 Host 取，和媒体地址同源。 */
function originOf(req) {
  const forwarded = String(req?.headers?.['x-forwarded-proto'] ?? '').split(',')[0].trim()
  const proto = forwarded || (req?.socket?.encrypted ? 'https' : 'http')
  const host = String(req?.headers?.host ?? '127.0.0.1')
  return `${proto}://${host}`
}

/**
 * 造一把本进程的媒体令牌。
 * @returns {{token: string, allows: (req: object, url: URL) => boolean, origin: (req: object) => string, base: (req: object) => string}}
 */
export function createMediaToken() {
  const token = randomBytes(24).toString('hex')
  return {
    token,
    /**
     * 带对令牌的 GET/HEAD 文件请求可以跳过宿主鉴权（桌面端页面跨站取文件带不上 cookie）。
     * @param {object} req - node 请求。
     * @param {URL} url - 解析好的请求地址。
     * @returns {boolean} 是否放行。
     */
    allows(req, url) {
      if (req?.method !== 'GET' && req?.method !== 'HEAD') return false
      if (!FILES.test(url?.pathname ?? '')) return false
      // `t` 是普通媒体令牌；iframe 里的 HTML 动效自己把 ?t= 当动画时间，改用 mt
      const given = url.searchParams.get('t') ?? url.searchParams.get('mt') ?? ''
      if (given.length !== token.length) return false
      try {
        return timingSafeEqual(Buffer.from(given), Buffer.from(token))
      } catch {
        return false
      }
    },
    /**
     * 页面要用的绝对前缀：桌面端页面是 dsh-app://，相对地址会被转发成不能拖动的流。
     * @param {object} req - node 请求，用来取主机名和协议。
     * @returns {string} 以 /media-desk/files/ 结尾的绝对地址。
     */
    base(req) {
      return `${originOf(req)}/media-desk/files/`
    },
    /**
     * 当前请求的来源（如 http://127.0.0.1:51283），分享短链也用它。
     * @param {object} req - node 请求。
     * @returns {string} 协议 + Host。
     */
    origin(req) {
      return originOf(req)
    },
  }
}
