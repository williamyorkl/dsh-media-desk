// 把镜头表变成 ChatCut 工程：配音主轨 + 画面 + 字幕 + BGM，最后导出 mp4。
// 只做「能自动做对」的事；缺素材的镜头先留黑，等人在 ChatCut 里补。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { downloadOriginal, refreshCookies } from './clip.js'

const run = promisify(execFile)

/** 片上帧率：和 ChatCut 默认一致。 */
export const BUILD_FPS = 30

/** 字幕卡最多几个字。 */
const CAPTION_MAX = 18

/** 画幅 → 画布尺寸。 */
export function canvasOf(aspect) {
  return String(aspect ?? '').includes('16:9') ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
}

// 起点可以是第 0 帧；时长至少 1 帧
const toFrame = ms => Math.max(0, Math.round((Number(ms) || 0) * BUILD_FPS / 1000))
const msToFrames = ms => Math.max(1, Math.floor((Number(ms) || 0) * BUILD_FPS / 1000))

/** 一句话按标点切成字幕卡，时间按字数分。 */
export function captionCards(mark, max = CAPTION_MAX) {
  const text = String(mark?.text ?? '').replace(/\s+/g, '')
  if (!text) return []
  // 先按句末切，再按逗号切（竖屏字幕一句话太长会压到画面）
  const pieces = text.split(/(?<=[。！？；!?;，,、])/u).filter(Boolean)
  const merged = []
  for (const piece of pieces) {
    if (!piece) continue
    const last = merged.at(-1)
    if (last && (last.text + piece).length <= max) last.text += piece
    else merged.push({ text: piece })
  }
  // 没有标点的超长句只能硬切
  const chunks = []
  for (const row of merged) {
    for (let i = 0; i < row.text.length; i += max) chunks.push(row.text.slice(i, i + max))
  }
  const total = chunks.join('').length || 1
  let acc = Number(mark.startMs) || 0
  const span = Math.max(1, (Number(mark.endMs) || 0) - acc)
  return chunks.map((piece) => {
    const startMs = Math.round(acc)
    acc += (piece.length / total) * span
    return { text: piece, startMs, endMs: Math.round(acc) }
  })
}

/**
 * 一个镜头在时间轴上的位置：起点、长度、素材内起点。
 * 素材不够长就只用剩下的部分；被前一个镜头挡住就往后挪。
 * @param {object} input - segmentNo/shotIndex/atMs/nextAtMs/segmentEndMs/picks/durationMs/cursorFrame。
 * @returns {{startFrame: number, durationFrames: number, sourceInUs: number}|null} 放不下时返回 null。
 */
export function shotSpan({ segmentNo, shotIndex, atMs, nextAtMs, segmentEndMs, picks = {}, remainMs = 0, cursorFrame = 0 }) {
  const segEnd = toFrame(segmentEndMs)
  let startFrame = toFrame(atMs)
  if (startFrame < cursorFrame) startFrame = cursorFrame
  if (startFrame >= segEnd) return null
  const endFrame = Math.min(segEnd, Math.max(startFrame + 15, toFrame(nextAtMs ?? segmentEndMs)))
  const want = Math.max(1, endFrame - startFrame)
  const pickSec = Math.max(0, Number(picks[`${segmentNo}-${shotIndex}`]) || 0)
  // remainMs 是「这条素材从挑的起点还剩多少毫秒」：0 表示不知道，负数表示已经不够了
  if (remainMs < 0) return null
  const spareMs = remainMs > 0 ? remainMs - 120 : 0
  const usable = remainMs > 0 ? Math.floor((spareMs * BUILD_FPS) / 1000) : want
  if (remainMs > 0 && usable <= 0) return null
  return {
    startFrame,
    wantFrames: want,
    durationFrames: Math.max(1, Math.min(want, usable)),
    sourceInUs: Math.round(pickSec * 1_000_000),
  }
}

/** 本地视频时长（毫秒）。 */
async function probeMs(file) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
    return Math.round((Number(String(stdout).trim()) || 0) * 1000)
  } catch {
    return 0
  }
}

/**
 * 导出工程并等到出片：建 ChatCut 工程之后、或人在 ChatCut 里改完之后，都走这里。
 * @param {object} client - ChatCut 客户端。
 * @param {string} projectId - 工程 id。
 * @param {{resolution?: string}} [options] - 分辨率。
 * @returns {Promise<{outputPath: string, taskId: string}>} 成片路径和任务 id。
 */
export async function exportProject(client, projectId, { resolution = '1080p' } = {}) {
  const task = await client.call('export', { projectId, format: 'video', resolution, fps: BUILD_FPS })
  const taskId = task.taskId
  if (!taskId) throw new Error('导出没返回任务 id')
  let outputPath = task.outputPath ?? ''
  for (let i = 0; i < 40; i += 1) {
    const progress = await client.call('track_progress', { projectId, action: 'wait', target: 'export', exportTaskIds: [taskId] }, { timeout: 70_000 })
    const entry = (progress.entries ?? []).find(row => row.id === taskId)
    if (entry?.outputPath) outputPath = entry.outputPath
    if (progress.terminal || entry?.terminal) {
      if (entry?.error) throw new Error(`导出失败：${entry.error}`)
      break
    }
  }
  if (!outputPath) throw new Error('导出完成但没拿到文件路径')
  return { outputPath, taskId }
}

/**
 * 跑一遍构建。每个阶段都会回调 onProgress，前端据此显示进度。
 * @param {object} options - 构建参数。
 * @returns {Promise<object>} 工程 id、导出的 mp4 路径等。
 */
export async function buildVideoChatCut({ client, post, plan, marks = [], voicePath, filesDir = '', items = [], picks = {}, clipSettings = {}, highQuality = true, onProgress = () => {} }) {
  if (!voicePath) throw new Error('还没有配音音频，先生成口播')
  const stage = (name, detail = '') => onProgress({ stage: name, detail, at: new Date().toISOString() })

  stage('project', '建工程')
  const canvas = canvasOf(plan.global?.aspect)
  const created = await client.call('create_project', {
    name: `[工作台] ${String(post.title || '未命名').slice(0, 40)}`,
    compositionWidth: canvas.width,
    compositionHeight: canvas.height,
    openWindow: false,
  })
  const projectId = created.projectId
  const timelineId = created.timelineId
  const videoTrackId = created.trackId
  if (!projectId || !timelineId || !videoTrackId) throw new Error('ChatCut 没返回工程或轨道')

  // 两条音轨：口播 + BGM
  const audioTracks = await client.call('edit_track', { projectId, action: 'create', type: 'audio', count: 2 })
  const audioIds = (audioTracks.tracks ?? []).filter(row => row.type === 'audio').map(row => row.id)
  const voiceTrackId = audioIds[0]
  const bgmTrackId = audioIds[1]

  stage('voice', '导入配音')
  const voiceAsset = await client.call('push_asset', { projectId, filePath: voicePath, skipTranscription: true, name: '配音' })
  const voiceAssetId = voiceAsset.results?.[0]?.assetId
  if (!voiceAssetId) throw new Error('配音导入失败')
  const voiceMs = marks.length ? Math.max(...marks.map(row => row.endMs)) : Number(plan.totalMs) || 0
  const voiceFrames = Math.max(1, msToFrames(voiceMs))
  await client.call('edit_item', {
    projectId,
    adds: [{ type: 'audio', assetId: voiceAssetId, trackId: voiceTrackId, startFrame: 0, durationFrames: voiceFrames }],
  })

  // 画面：先把用到的素材下到本地再推进 ChatCut
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const used = new Map()
  // 每条素材要用到的「素材内区间」：挑的场景起点 + 这一镜要撑多久
  const ranges = new Map()
  for (const segment of plan.segments ?? []) {
    const shots = segment.shots ?? []
    for (let i = 0; i < shots.length; i += 1) {
      const shot = shots[i]
      if (!shot.materialItemId) continue
      used.set(shot.materialItemId, shot)
      const pick = Math.max(0, Number(picks[`${segment.no}-${shot.index}`]) || 0)
      const nextAt = shots[i + 1]?.atMs ?? segment.endMs
      const need = Math.max(2, (nextAt - shot.atMs) / 1000) + 3
      const range = ranges.get(shot.materialItemId) ?? { start: Infinity, end: 0 }
      range.start = Math.min(range.start, Math.max(0, pick - 1))
      range.end = Math.max(range.end, pick + need)
      ranges.set(shot.materialItemId, range)
    }
  }
  stage('assets', `导入素材 ${used.size} 条`)
  const assets = new Map()
  // 下过的原片留在本机缓存里：YouTube 会拦频繁请求，重剪时不该再下一次
  const masters = join(homedir(), '.dsh', 'media-desk', 'masters')
  await mkdir(masters, { recursive: true }).catch(() => {})
  // 同一条视频被两条素材引用时只下一次原片
  const sourceCache = new Map()
  const dir = join(tmpdir(), `desk-cut-${Date.now()}`)
  await mkdir(dir, { recursive: true })
  // 下原片前先把 YouTube cookies 从浏览器刷一遍，不然容易撞「确认你不是机器人」
  if (highQuality) await refreshCookies(clipSettings?.cookieRefresh)
  try {
    let index = 0
    for (const [itemId, shot] of used) {
      index += 1
      try {
        const item = byId.get(itemId)
        stage('assets', `素材 ${index}/${used.size}：${String(item?.alias || item?.title || itemId).slice(0, 20)}`)
        const src = item?.clip?.video?.src ?? item?.media?.src ?? ''
        const range = ranges.get(itemId) ?? { start: 0, end: 0 }
        let local = ''
        // 原片从第几秒开始（整条下载是 0，分段下载是区间起点）
        let baseMs = 0
        let fromOriginal = false
        // 先用原片（导入时那份是压缩过的，做成片会糊）
        if (highQuality && item?.clip?.sourceUrl) {
          const url = item.clip.sourceUrl
          const section = range.end > range.start
            ? { start: Math.max(0, Math.ceil(range.start - 5)), end: Math.ceil(range.end + 5) }
            : null
          const key = `${url}#${section ? `${section.start}-${section.end}` : 'all'}`
          const cachePath = join(masters, `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.mp4`)
          if (sourceCache.has(key)) {
            local = sourceCache.get(key).path
            baseMs = sourceCache.get(key).baseMs
            fromOriginal = true
          } else if (existsSync(cachePath)) {
            local = cachePath
            baseMs = section ? section.start * 1000 : 0
            fromOriginal = true
            sourceCache.set(key, { path: local, baseMs })
          } else {
            const sub = join(dir, `src-${itemId}`)
            await mkdir(sub, { recursive: true })
            try {
              local = await downloadOriginal(url, sub, { cookiesFile: clipSettings?.cookiesFile ?? '', maxHeight: 1920, section })
              if (local) {
                baseMs = section ? section.start * 1000 : 0
                fromOriginal = true
                sourceCache.set(key, { path: local, baseMs })
                await copyFile(local, cachePath).catch(() => {})
              }
            } catch (err) {
              local = ''
              stage('assets', `原片没下下来，用七牛那份：${String(err.stderr || err.message).split('\n').filter(Boolean).at(-1)?.slice(0, 80)}`)
            }
          }
        }
        if (!local) {
          if (/^https?:/i.test(src)) {
            const res = await fetch(src)
            if (!res.ok) throw new Error(`下载素材失败（${res.status}）`)
            local = join(dir, `${itemId}${extname(new URL(src).pathname) || '.mp4'}`)
            await writeFile(local, Buffer.from(await res.arrayBuffer()))
          } else if (src.startsWith('media-desk/files/') && filesDir) {
            local = join(filesDir, src.slice('media-desk/files/'.length))
          }
        }
        if (!local) continue
        const durationMs = await probeMs(local)
        // 文件里的时间 = 源时间 - baseMs
        const startMs = Math.max(0, Math.min(range.start * 1000 - baseMs, Math.max(0, durationMs - 2000)))
        const endMs = Math.max(startMs + 2000, Math.min(range.end * 1000 - baseMs, durationMs))
        let pushFile = local
        let windowStart = baseMs
        // 只把用到的那一段裁出来推进工程：原片整条塞进去又慢又占地方
        if (durationMs && endMs - startMs < durationMs - 1500) {
          const cut = join(dir, `cut-${itemId}.mp4`)
          // 输入侧 seek + -t 时长：输出侧 -ss/-to 混用会写不出东西
          // 只要画面：工程里这些素材不带音轨，配音量轨单独放
          await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(startMs / 1000), '-i', local, '-t', String(Math.max(1, (endMs - startMs) / 1000)), '-map', '0:v:0', '-an', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', cut])
          pushFile = cut
          windowStart = baseMs + startMs
        }
        const pushed = await client.call('push_asset', { projectId, filePath: pushFile, skipTranscription: true, name: String(item?.alias || item?.title || '素材').slice(0, 40) })
        const assetId = pushed.results?.[0]?.assetId
        if (!assetId) continue
        assets.set(itemId, { assetId, durationMs: await probeMs(pushFile), windowStartMs: windowStart, fromOriginal })
      } catch (err) {
        stage('assets', `素材跳过：${err.message}`)
      }
    }

    stage('shots', '排画面')
    const adds = []
    // 同一条轨道上一帧只能有一个画面：按时间顺序排，被前面挡住的往后挪
    let cursorFrame = 0
    for (const segment of plan.segments ?? []) {
      const shots = segment.shots ?? []
      const segEnd = msToFrames(segment.endMs)
      for (let i = 0; i < shots.length; i += 1) {
        const shot = shots[i]
        if (!shot.materialItemId) continue
        const asset = assets.get(shot.materialItemId)
        if (!asset) continue
        const pickMs = Math.max(0, Number(picks[`${segment.no}-${shot.index}`]) || 0) * 1000
        const remainMs = asset.durationMs ? asset.durationMs - (pickMs - (asset.windowStartMs ?? 0)) : 0
        const span = shotSpan({
          segmentNo: segment.no,
          shotIndex: shot.index,
          atMs: shot.atMs,
          nextAtMs: shots[i + 1]?.atMs,
          segmentEndMs: segment.endMs,
          picks,
          remainMs,
          cursorFrame,
        })
        if (!span) continue
        // 素材比这段短时，把它接着放几遍，别让画面空着（最多 3 遍）
        let at = span.startFrame
        let left = span.wantFrames
        for (let loop = 0; loop < 3 && left > 0; loop += 1) {
          const frames = Math.min(span.durationFrames, left)
          adds.push({
            type: 'video',
            assetId: asset.assetId,
            trackId: videoTrackId,
            startFrame: at,
            durationFrames: frames,
            sourceIn: Math.max(0, Math.round((Math.max(0, Number(picks[`${segment.no}-${shot.index}`]) || 0) * 1000 - (asset.windowStartMs ?? 0)) * 1000)),
            // 铺满画布：素材尺寸五花八门，contain 会留一圈黑边
            fit: 'cover',
            // 只要画面：素材原声不要，否则会跟配音抢音轨（只加画面就不带音轨，muted 会报错）
            media: 'video',
          })
          at += frames
          left -= frames
        }
        cursorFrame = at
      }
    }
    for (let i = 0; i < adds.length; i += 20) {
      await client.call('edit_item', { projectId, adds: adds.slice(i, i + 20) })
    }

    stage('captions', '上字幕')
    const cards = []
    for (const mark of marks) cards.push(...captionCards(mark))
    if (cards.length) {
      const track = await client.call('edit_captions', { projectId, action: 'create_track', name: '字幕' })
      const captionTrackId = track.trackId
      for (let i = 0; i < cards.length; i += 80) {
        const edits = cards.slice(i, i + 80).map(card => ({
          action: 'create_card',
          trackId: captionTrackId,
          captionsItemId: track.captionsItemId,
          ref: `c${i}-${card.startMs}`,
          startFrame: toFrame(card.startMs),
          durationFrames: Math.max(2, toFrame(card.endMs) - toFrame(card.startMs)),
          text: card.text,
        }))
        await client.call('edit_captions', { projectId, action: 'batch', revision: track.revision, edits })
        track.revision = (await client.call('read_captions', { projectId, trackId: captionTrackId, limit: 1 })).revision
      }
      void captionTrackId
    }

    stage('music', '铺 BGM')
    try {
      const mood = plan.global?.bgm?.[0]?.mood ?? 'cinematic'
      const found = await client.call('browse_library', { projectId, category: 'music', query: mood, limit: 3 })
      const track = found.results?.[0]
      if (track) {
        const added = await client.call('edit_item', {
          projectId,
          adds: [{ type: 'audio', assetId: track.id, trackId: bgmTrackId, startFrame: 0 }],
        })
        const bgmItemId = added.adds?.[0]?.id
        // 曲子比片长短就先拉长到片长；长过片长的裁掉
        if (bgmItemId) {
          try {
            await client.call('retarget_audio', { projectId, itemId: bgmItemId, matchVideoDuration: true })
          } catch {
            await client.call('edit_item', { projectId, updates: [{ id: bgmItemId, durationFrames: voiceFrames }] }).catch(() => {})
          }
        }
        await client.call('edit_track', { projectId, action: 'update', trackId: voiceTrackId, audioDucking: { role: 'anchor' } })
        await client.call('edit_track', { projectId, action: 'update', trackId: bgmTrackId, audioDucking: { role: 'follower', attackMs: 120, releaseMs: 400 } })
      }
    } catch (err) {
      stage('music', `BGM 跳过：${err.message}`)
    }

    stage('export', '导出成片')
    const { outputPath } = await exportProject(client, projectId)
    // 有多少条用了原片、多少条退回七牛低清：成片出来时明确告诉用户
    const quality = { original: 0, fallback: 0 }
    for (const asset of assets.values()) {
      if (asset.fromOriginal) quality.original += 1
      else quality.fallback += 1
    }
    return { projectId, timelineId, outputPath, voiceFrames, shotCount: adds.length, captionCount: cards.length, quality }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
