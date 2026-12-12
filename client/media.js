// 媒体地址：桌面端页面（dsh-app://）里的相对地址会被宿主转发成「不定长的流」，
// Chromium 拿到的 seekable 只有 [0,0]，于是跳时间、拖进度条都只能从头播。
// 这种页面改用宿主给的绝对地址 + 令牌直连宿主取文件；其余情况仍用相对地址（同源、带 cookie）。
const FILES = 'media-desk/files/'

/**
 * 算出一条媒体文件的实际地址。
 * @param {string} file - 相对地址，如 media-desk/files/a.mp4；外链、data:、blob: 原样返回。
 * @param {{base?: string, token?: string}|null} media - 宿主给的前缀和令牌。
 * @param {{protocol?: string, version?: string}} [options] - 页面协议、缓存参数（一般用渲染时间）。
 * @returns {string} 播放器能直接用的地址。
 */
export function mediaUrl(file, media, { protocol = 'http:', version = '' } = {}) {
  const src = String(file ?? '')
  if (!src) return src
  const cache = version ? `v=${encodeURIComponent(version)}` : ''
  const query = cache && !/^(data|blob):/.test(src) ? `?${cache}` : ''
  // 只有「本插件的文件 + 非 http(s) 页面（桌面端）」才需要换成绝对地址
  const reroute = src.startsWith(FILES) && Boolean(media?.base && media?.token) && !/^https?:$/.test(String(protocol))
  if (!reroute) return `${src}${query}`
  const name = src.slice(FILES.length)
  const auth = `t=${encodeURIComponent(media.token)}`
  return `${media.base}${encodeURIComponent(name)}?${cache ? `${auth}&${cache}` : auth}`
}
