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

/**
 * 预览 HTML 动效时用的地址：令牌改挂到 mt，避免把 ?t= 误当成动画时间参数。
 * 动效 HTML 自己会读 ?t=<秒数> 渲染定格帧，看到 t 就停掉循环动画——桌面端原来的
 * 媒体令牌正好叫 t，所以 iframe 会停在第 0 秒，看起来一片黑。
 * @param {string} file - 相对地址，如 media-desk/files/a.html。
 * @param {{base?: string, token?: string}|null} media - 宿主给的前缀和令牌。
 * @param {{protocol?: string, version?: string}} [options] - 页面协议、缓存参数。
 * @returns {string} iframe 可以直接用的地址。
 */
export function mediaFrameUrl(file, media, { protocol = 'http:', version = '' } = {}) {
  const src = mediaUrl(file, media, { protocol, version })
  if (!/^https?:\/\//i.test(src)) return src
  const url = new URL(src)
  const token = url.searchParams.get('t')
  if (!token) return src
  url.searchParams.delete('t')
  url.searchParams.set('mt', token)
  return url.toString()
}

/**
 * 弹窗预览用的地址：保持相对地址，桌面端由 dsh-app://app 同源代理到宿主。
 * DSH 会按来源策略拒绝 dsh-app 页面里直接访问宿主 http 地址的媒体（403 forbidden），
 * 即使 URL 带了媒体令牌也一样；同源相对地址会由桌面端转发并自动补上登录凭证。
 * 预览只做展示，所以不吃 mediaUrl 的「绝对地址 + 令牌」改道。
 * "打开原文件"仍用 mediaFrameUrl / mediaUrl，让外部浏览器能直接播。
 * @param {string} file - 相对地址，如 media-desk/files/a.html；外链、data:、blob: 原样返回。
 * @param {string} [version] - 缓存参数，一般是生成时间。
 * @returns {string} img/video/iframe 可以直接用的同源地址。
 */
export function mediaPreviewUrl(file, version = '') {
  const src = String(file ?? '')
  if (!src) return src
  const query = version && !/^(data|blob):/.test(src) ? `?v=${encodeURIComponent(version)}` : ''
  return `${src}${query}`
}

/**
 * 桌面端（dsh-app://）不能直接 fetch 宿主 http 地址：DSH 的来源策略会把跨源媒体
 * 连令牌一起 403。主播放器因此改走同源相对地址读取整份 Blob，再包成 blob: URL：
 * 既绕开 403，也保留任意拖动需要的字节长度（dsh-app 转发层会裁掉 content-length）。
 * 浏览器和测试页（http/file）保持普通相对地址，不用整份下载。
 */
export function needsSameOriginMediaFetch(file, protocol = 'http:') {
  return String(file ?? '').startsWith(FILES) && String(protocol) === 'dsh-app:'
}
