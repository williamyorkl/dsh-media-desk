// 审片样张：从当前成片抽出每段的实际帧，随审片反馈一起交给 Antigravity 回看。
import { join } from 'node:path'
import { extractFrame } from './scenes.js'

/**
 * 每段取几张、取在什么时间。动效段取 4 个时间点，才能看到它有没有中途停住；
 * 生图/电影段在中间取 1 张。
 * @param {object} plan - 当前（按真实配音排过时间的）视频计划。
 * @returns {{segmentNo:number, segmentKey:string, title:string, atMs:number, timeMs:number, fraction:number}[]}
 */
export function reviewFramePlan(plan) {
  const out = []
  for (const segment of plan?.segments ?? []) {
    const start = Number(segment.startMs)
    const end = Number(segment.endMs)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 500) continue
    const motion = (segment.shots ?? []).some(shot => shot.kind === 'motion')
    const fractions = motion ? [0.08, 0.33, 0.66, 0.9] : [0.5]
    for (const fraction of fractions) {
      const atMs = Math.max(0, Math.round(start + (end - start) * fraction))
      out.push({
        segmentNo: segment.no,
        segmentKey: segment.visualKey || `s${segment.no}`,
        title: segment.title || '',
        atMs,
        timeMs: atMs,
        fraction,
      })
    }
  }
  // 索引是整片共用的：只抽一段时也保留同一套编号，避免全局审片和分段审片互相覆盖样张文件。
  return out.map((point, index) => ({ ...point, index }))
}

/**
 * 抽取审片样张。抽不出的帧跳过，不因为画面文件不可读而阻断审片反馈提交。
 * @param {{plan:object, videoPath:string, filesDir:string, postId:string}} input
 * @returns {Promise<{frames:object[], errors:number}>} frames[].file 是工作台相对路径。
 */
export async function extractReviewFrames({ plan, videoPath, filesDir, postId, segmentKey = '' }) {
  const points = reviewFramePlan(plan)
  const safePost = String(postId ?? '').replace(/[^\w-]/g, '').slice(-8) || 'post'
  const frames = []
  let errors = 0
  for (const point of points) {
    if (segmentKey && point.segmentKey !== segmentKey) continue
    const name = `review_${safePost}_s${point.segmentNo}_${point.index}.jpg`
    const out = join(filesDir, name)
    const ok = await extractFrame(videoPath, point.timeMs / 1000, out, { width: 360, quality: 5 })
    if (!ok) {
      errors += 1
      continue
    }
    frames.push({ ...point, file: `media-desk/files/${name}` })
  }
  return { frames, errors }
}
