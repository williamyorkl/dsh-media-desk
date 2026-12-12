// 稿子 ↔ 成片：点镜头表上的时间，把播放器跳到成片对应位置；同时算出播放头在哪一段、哪一镜。
// 时间一律按毫秒（和 video-plan 里一致），播放器用秒。

/**
 * 把 <video> 跳到某个毫秒位置。
 * 元数据还没到时先等 loadedmetadata，跳不过去也不报错（成片可能还没就绪）。
 * @param {HTMLVideoElement|null} video - 播放器。
 * @param {number} ms - 目标毫秒。
 * @returns {boolean} 是否立刻跳了；false 表示在等元数据或没有播放器。
 */
export function seekVideo(video, ms) {
  if (!video || !Number.isFinite(Number(ms))) return false
  const target = Math.max(0, Number(ms) / 1000)
  const apply = () => {
    const duration = Number(video.duration)
    const last = Number.isFinite(duration) && duration > 0 ? Math.max(0, duration - 0.05) : target
    try {
      video.currentTime = Math.min(target, last)
    } catch {
      return
    }
    const playing = typeof video.play === 'function' ? video.play() : null
    if (playing && typeof playing.catch === 'function') playing.catch(() => {})
  }
  if (Number(video.readyState) >= 1) {
    apply()
    return true
  }
  if (typeof video.addEventListener === 'function') video.addEventListener('loadedmetadata', apply, { once: true })
  return false
}

/**
 * 播放头落在哪：第几段、第几镜（下标，从 0 起；没有成片时是 -1）。
 * 取最后一个「开始时间 ≤ 现在」的；成片比稿子长时最后一段一直亮着。
 * @param {{startMs: number, shots?: {atMs: number}[]}[]} segments - 镜头表的段。
 * @param {number} nowMs - 播放头毫秒。
 * @returns {{seg: number, shot: number}} 段下标和段内镜头下标。
 */
export function locate(segments, nowMs) {
  const list = Array.isArray(segments) ? segments : []
  const now = Number(nowMs)
  if (!list.length || !Number.isFinite(now)) return { seg: -1, shot: -1 }
  let seg = -1
  for (let i = 0; i < list.length; i += 1) {
    if (Number(list[i]?.startMs) <= now) seg = i
  }
  if (seg < 0) return { seg: -1, shot: -1 }
  const shots = Array.isArray(list[seg].shots) ? list[seg].shots : []
  let shot = -1
  for (let i = 0; i < shots.length; i += 1) {
    if (Number(shots[i]?.atMs) <= now) shot = i
  }
  return { seg, shot }
}
