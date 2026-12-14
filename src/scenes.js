// 本地切镜头：用 ffmpeg 的场景检测找切点、按合理间距切分场景区间，并抽代表帧缩略图。
// 不调 ChatCut、不花额度；素材本来就在本机（或先下到临时目录）。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 确保子进程找得到 Homebrew 里的 ffmpeg/ffprobe/yt-dlp。 */
export function mediaEnv(base = process.env) {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin']
  const current = String(base?.PATH || '')
  const parts = current ? current.split(':') : []
  for (const dir of extra) {
    if (!parts.includes(dir)) parts.unshift(dir)
  }
  return { ...base, PATH: parts.join(':') }
}

/** 探测本地视频时长（秒）。 */
export async function probeDuration(file) {
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ], { env: mediaEnv(), maxBuffer: 4 * 1024 * 1024 })
    const dur = Number(String(stdout).trim())
    return Number.isFinite(dur) && dur > 0 ? Math.round(dur * 10) / 10 : 0
  } catch {
    return 0
  }
}

/**
 * 把原始切点整理成结构化场景区间 [{ index, start, end, mid }]：
 * 1) 过滤间距小于 minGap 的微切点（避免闪白/淡入产生一堆 0.3s 碎片）
 * 2) 若某段持续超过 maxScene（如暗景慢镜头没触发 scene 阈值），自动均匀细分，保证整片都有视觉覆盖
 * 3) 代表帧取区间内偏前中点（避开 0.0s 黑场淡入和结尾黑场）
 * @param {number[]} rawCuts - ffmpeg 检出的原始切点秒数。
 * @param {number} duration - 视频总时长（秒），0 表示未知。
 * @param {{minGap?: number, maxScene?: number, limit?: number}} [options]
 * @returns {{cuts: number[], starts: number[], ranges: {index: number, start: number, end: number, mid: number}[]}}
 */
export function buildSceneRanges(rawCuts, duration = 0, { minGap = 2.0, maxScene = 14, limit = 20 } = {}) {
  const dur = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) : 0
  const sorted = [...new Set((rawCuts ?? []).map(Number).filter(t => Number.isFinite(t) && t > 0.5 && (!dur || t < dur - 0.8)))].sort((a, b) => a - b)

  // 合并间隔过短的切点
  const filtered = []
  let last = 0
  for (const t of sorted) {
    if (t - last >= minGap) {
      filtered.push(Math.round(t * 10) / 10)
      last = t
    }
  }

  // 构建基础区间，并对超长单段自动细分（让视觉索引覆盖长镜头里的动作演进）
  const anchors = [0, ...filtered]
  const rawRanges = []
  for (let i = 0; i < anchors.length; i += 1) {
    const start = anchors[i]
    const next = anchors[i + 1] ?? (dur > start ? dur : start + 8)
    const span = next - start
    if (dur && maxScene > 0 && span > maxScene) {
      const pieces = Math.min(6, Math.ceil(span / Math.max(6, maxScene * 0.75)))
      const step = span / pieces
      for (let k = 0; k < pieces; k += 1) {
        const s = Math.round((start + step * k) * 10) / 10
        const e = Math.round((k === pieces - 1 ? next : start + step * (k + 1)) * 10) / 10
        if (e - s >= 0.8) rawRanges.push({ start: s, end: e })
      }
    } else if (span >= 0.5) {
      rawRanges.push({ start: Math.round(start * 10) / 10, end: Math.round(next * 10) / 10 })
    }
  }

  // 超出 limit 时均匀抽样，保留片头到片尾的完整覆盖而不是粗暴砍掉后半片
  let picked = rawRanges
  if (picked.length > limit && limit > 0) {
    const stride = (picked.length - 1) / Math.max(1, limit - 1)
    const chosen = []
    const seen = new Set()
    for (let i = 0; i < limit; i += 1) {
      const idx = Math.min(picked.length - 1, Math.round(i * stride))
      if (!seen.has(idx)) {
        seen.add(idx)
        chosen.push(picked[idx])
      }
    }
    picked = chosen
  }

  const ranges = picked.map((row, index) => {
    const span = Math.max(0.4, row.end - row.start)
    // 避开片头淡入：第 0 秒起头至少偏移 0.8s（如果区间够长）
    const offset = row.start === 0 && span > 2 ? Math.min(1.5, span * 0.35) : span * 0.45
    const mid = Math.round((row.start + offset) * 10) / 10
    return { index, start: row.start, end: row.end, mid }
  })

  const starts = ranges.length ? ranges.map(r => r.start) : [0]
  return { cuts: filtered, starts, ranges }
}

/**
 * 找一条视频的镜头切点与场景区间。
 * @param {string} file - 本地视频路径。
 * @param {{threshold?: number, limit?: number, minGap?: number, maxScene?: number}} [options]
 * @returns {Promise<{cuts: number[], starts: number[], ranges: {index: number, start: number, end: number, mid: number}[], duration: number}>}
 */
export async function detectSceneCuts(file, { threshold = 0.26, limit = 18, minGap = 2.0, maxScene = 14 } = {}) {
  let stderr = ''
  const duration = await probeDuration(file)
  try {
    const result = await run('ffmpeg', [
      '-hide_banner', '-i', file,
      '-vf', `select='gt(scene,${threshold})',showinfo`,
      '-an', '-f', 'null', '-',
    ], { env: mediaEnv(), maxBuffer: 16 * 1024 * 1024 })
    stderr = result.stderr ?? ''
  } catch (err) {
    // ffmpeg 输出在 stderr 里，退出码 0 才正常；有输出就继续解析
    stderr = err?.stderr ?? ''
  }
  const times = [...String(stderr).matchAll(/pts_time:([0-9.]+)/g)].map(match => Number(match[1]))
  const built = buildSceneRanges(times, duration, { minGap, maxScene, limit })
  return { ...built, duration }
}

/**
 * 抽一帧当缩略图/视觉分析输入。
 * @param {string} file - 本地视频。
 * @param {number} at - 第几秒。
 * @param {string} outPath - 输出 jpg。
 * @param {{width?: number, quality?: number}} [options]
 * @returns {Promise<boolean>} 是否成功。
 */
export async function extractFrame(file, at, outPath, { width = 360, quality = 4 } = {}) {
  try {
    await run('ffmpeg', [
      '-v', 'error', '-y', '-ss', String(Math.max(0, at)), '-i', file,
      '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', String(quality), outPath,
    ], { env: mediaEnv() })
    return true
  } catch {
    return false
  }
}
