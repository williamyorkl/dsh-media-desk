// 本地切镜头：用 ffmpeg 的场景检测找切点，再抽几张缩略图。
// 不调 ChatCut、不花额度；素材本来就在本机（或先下到临时目录）。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * 找一条视频的镜头切点。
 * @param {string} file - 本地视频路径。
 * @param {{threshold?: number, limit?: number}} [options] - 阈值（越高越少）和最多几个场景。
 * @returns {Promise<{cuts: number[], starts: number[]}>} 切点秒数、每个场景的起点秒数。
 */
export async function detectSceneCuts(file, { threshold = 0.3, limit = 12 } = {}) {
  let stderr = ''
  try {
    const result = await run('ffmpeg', [
      '-hide_banner', '-i', file,
      '-vf', `select='gt(scene,${threshold})',showinfo`,
      '-an', '-f', 'null', '-',
    ], { maxBuffer: 16 * 1024 * 1024 })
    stderr = result.stderr ?? ''
  } catch (err) {
    // ffmpeg 输出在 stderr 里，退出码 0 才正常；有输出就继续解析
    stderr = err?.stderr ?? ''
  }
  const times = [...String(stderr).matchAll(/pts_time:([0-9.]+)/g)].map(match => Number(match[1]))
  // 开头 0.5 秒内的「切点」多半是淡入，不算场景
  const cuts = [...new Set(times.filter(t => Number.isFinite(t) && t > 0.5))].sort((a, b) => a - b)
  const starts = [0, ...cuts].slice(0, Math.max(1, limit))
  return { cuts, starts }
}

/**
 * 抽一帧当缩略图。
 * @param {string} file - 本地视频。
 * @param {number} at - 第几秒。
 * @param {string} outPath - 输出 jpg。
 * @returns {Promise<boolean>} 是否成功。
 */
export async function extractFrame(file, at, outPath) {
  try {
    await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.max(0, at)), '-i', file, '-frames:v', '1', '-vf', 'scale=240:-2', '-q:v', '5', outPath])
    return true
  } catch {
    return false
  }
}
