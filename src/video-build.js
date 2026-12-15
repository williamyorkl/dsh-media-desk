// 把镜头表变成导演级 ChatCut 工程：
// 配音主轨 + 语义精准入点与防循环推进画面 + 宽银幕电影感画幅 + 电影原声气口 + 分段情绪 BGM + 免费转场音效 + 高亮字幕 → 导出 mp4。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { downloadOriginal, refreshCookies } from './clip.js'
import { mediaEnv } from './scenes.js'
import { pickStartSec } from './video-card.js'
import { captionLayoutArgs, captionStyleArgs } from './caption-spec.js'

const run = promisify(execFile)
const exec = (cmd, args, options = {}) => run(cmd, args, { env: mediaEnv(), maxBuffer: 32 * 1024 * 1024, ...options })

/** 片上帧率：和 ChatCut 默认一致。 */
export const BUILD_FPS = 30

/** 字幕卡最多几个字。 */
const CAPTION_MAX = 18

/** 根据视觉资产文件后缀判断 ChatCut 对应的资产类型。 */
export function assetTypeForFile(filePath) {
  const ext = extname(String(filePath || '')).toLowerCase()
  if (['.html', '.htm', '.jsx', '.tsx'].includes(ext)) return 'motion-graphic'
  if (['.mp4', '.mov', '.webm', '.m4v'].includes(ext)) return 'video'
  if (ext === '.svg') return 'svg'
  return 'image'
}

/**
 * ChatCut 无头导出只会预加载以 type:"font" 属性声明的字体。
 * 目前视觉导演的动效只使用这两套 ChatCut/Google Fonts 字体；出现时才声明，避免字体悄悄回退。
 * @param {string} filePath - 动效 HTML 的本地路径。
 * @returns {object[]} push_asset 的 properties。
 */
export function motionFontProperties(filePath) {
  let source = ''
  try { source = readFileSync(filePath, 'utf8') } catch {}
  const known = [
    { key: 'fontSans', label: '中文字体', type: 'font', defaultValue: 'Noto Sans SC' },
    { key: 'fontMono', label: '数字字体', type: 'font', defaultValue: 'JetBrains Mono' },
  ]
  return known.filter(row => source.includes(`"${row.defaultValue}"`) || source.includes(`'${row.defaultValue}'`) || source.includes(row.defaultValue))
}

/** 把 media-desk/files/... 或绝对路径解析成本机可读文件路径。 */
function resolveAssetPath(file, filesDir) {
  const raw = String(file || '').trim()
  if (!raw) return ''
  if (raw.startsWith('media-desk/files/') && filesDir) return join(filesDir, raw.slice('media-desk/files/'.length))
  return raw
}

/** 画幅 → 画布尺寸。 */
export function canvasOf(aspect) {
  return String(aspect ?? '').includes('16:9') ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
}

// 起点可以是第 0 帧；时长至少 1 帧
const toFrame = ms => Math.max(0, Math.round((Number(ms) || 0) * BUILD_FPS / 1000))
const msToFrames = ms => Math.max(1, Math.floor((Number(ms) || 0) * BUILD_FPS / 1000))

/**
 * 口播主轨要铺多少帧：有段落时间表按时间表，没有就用合并音频的实际时长。
 * 不能拿视频计划的估算总时长硬拉一条 18 秒的配音，ChatCut 会拒绝越界。
 * @param {{marks?: object[], voiceDurationMs?: number, planTotalMs?: number}} input
 * @returns {number}
 */
export function voiceTrackFrames({ marks = [], voiceDurationMs = 0, planTotalMs = 0 } = {}) {
  const markedMs = (marks ?? []).reduce((max, row) => Math.max(max, Number(row?.endMs) || 0), 0)
  const ms = markedMs || Number(voiceDurationMs) || Number(planTotalMs) || 0
  return Math.max(1, msToFrames(ms))
}

/** 规范化读取某镜的 pick（兼容旧的纯数字秒数与新的视觉语义对象）。 */
export function pickMeta(picks = {}, key = '') {
  const raw = picks?.[key]
  if (raw === null || raw === undefined) return { start: 0, end: 0, sceneIndex: -1, keepAudio: false, reason: '' }
  if (typeof raw === 'object') {
    return {
      start: Math.max(0, Number(raw.start ?? raw.t ?? 0) || 0),
      end: Math.max(0, Number(raw.end ?? 0) || 0),
      sceneIndex: Number.isInteger(Number(raw.sceneIndex)) ? Number(raw.sceneIndex) : -1,
      keepAudio: Boolean(raw.keepAudio),
      reason: String(raw.reason || ''),
    }
  }
  return { start: Math.max(0, Number(raw) || 0), end: 0, sceneIndex: -1, keepAudio: false, reason: '' }
}

/**
 * 决定画面缩放方式：
 * 9:16 竖屏成片 + 16:9 横屏电影切片 + 卡片要求电影感/宽银幕/黑边 → 用 contain 居中保留完整电影构图，
 * 避免 cover 把左右 2/3 的双人眼神/大远景全裁掉。其余情况仍用 cover 铺满。
 */
export function fitModeFor({ plan, assetSize = {}, canvas = { width: 1080, height: 1920 }, shotText = '' }) {
  const portraitCanvas = canvas.height > canvas.width
  const landscapeSource = Number(assetSize.w) > 0 && Number(assetSize.h) > 0 && assetSize.w > assetSize.h * 1.15
  if (!portraitCanvas || !landscapeSource) return 'cover'
  if (/满屏|铺满/.test(String(shotText || ''))) return 'cover'
  const globalText = `${plan?.global?.aspect ?? ''} ${plan?.global?.style ?? ''} ${plan?.global?.raw ?? ''}`
  if (/宽银幕|黑边|电影感|居中|letterbox/i.test(globalText)) return 'contain'
  // 即使全局没写，横屏电影放进竖屏也默认保留完整宽银幕构图
  return 'contain'
}

/** 把中文 BGM 情绪描述翻成 ChatCut 免费曲库能精准命中的英文搜索词。 */
export function bgmQueryFor(mood) {
  const text = String(mood ?? '').trim()
  if (!text) return 'cinematic ambient'
  if (/悬疑|大提琴|暗黑|压抑|低沉|委屈|紧张|黑帮/i.test(text)) return 'dark suspense cello tension'
  if (/史诗|交响|高燃|爆发|壮阔|鼓点|冲破|上升/i.test(text)) return 'epic orchestral cinematic inspiring'
  if (/管风琴|空间|空灵|时空|科幻|宇宙|冷静|俯瞰/i.test(text)) return 'ethereal space ambient cinematic'
  if (/脉冲|宽广|氛围|抽离|思考|理性|打开/i.test(text)) return 'atmospheric ambient pulse documentary'
  if (/温暖|治愈|钢琴|平静|释怀/i.test(text)) return 'emotional piano calm reflective'
  if (/^[a-z0-9\s-]+$/i.test(text)) return text
  return 'cinematic documentary ambient'
}

/** 把音效提示词转成 ChatCut 免费音效库搜索词。 */
export function sfxQueryFor(cue) {
  const map = {
    boom: 'cinematic boom impact',
    whoosh: 'whoosh transition',
    tick: 'clock tick',
    drum: 'epic drum hit',
    typewriter: 'typewriter click',
  }
  return map[String(cue || '').toLowerCase()] ?? 'cinematic impact'
}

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
 * @returns {{startFrame: number, wantFrames: number, durationFrames: number, sourceInUs: number}|null} 放不下时返回 null。
 */
export function shotSpan({ segmentNo, shotIndex, atMs, nextAtMs, segmentEndMs, picks = {}, remainMs = 0, cursorFrame = 0 }) {
  const segEnd = toFrame(segmentEndMs)
  let startFrame = toFrame(atMs)
  if (startFrame < cursorFrame) startFrame = cursorFrame
  if (startFrame >= segEnd) return null
  const endFrame = Math.min(segEnd, Math.max(startFrame + 15, toFrame(nextAtMs ?? segmentEndMs)))
  const want = Math.max(1, endFrame - startFrame)
  const pickSec = pickStartSec(picks[`${segmentNo}-${shotIndex}`])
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


/**
 * 重新下高清原片时该下哪一段：
 * - 素材本身就是从长视频里截的一段（clip.section）→ 按同一切口重下，本地 0 秒仍然等于素材 0 秒；
 * - 素材是整条原片 → 只下真正用到的那一段（前后各留 4 秒余量）；
 * - 基本用满整条 → 下全片。
 * @param {{clip?: object|null, range?: {start: number, end: number}}} input - range 用素材自己的时间轴（秒）。
 * @returns {{section: {start: number, end: number}|null, baseMs: number}} baseMs = 本地文件 0 秒对应的素材时间
 */
export function originalWindow({ clip = null, range = { start: 0, end: 0 } } = {}) {
  const own = clip?.section ?? null
  const ownStart = own ? Math.max(0, Number(own.start) || 0) : 0
  const fullDurSec = (clip?.video?.dur || 0) / 1000
  const wantFull = !range.end || range.end <= range.start || (fullDurSec > 0 && range.end - range.start > fullDurSec * 0.75)
  const section = own
    ? { start: ownStart, end: Math.round((ownStart + Math.max(1, fullDurSec || 30)) * 10) / 10 }
    : wantFull ? null : { start: Math.max(0, Math.floor(range.start - 4)), end: Math.ceil(range.end + 4) }
  return { section, baseMs: own ? 0 : (section ? section.start * 1000 : 0) }
}

/**
 * 把一个镜头需求拆成 1 到多个不重复的连续画面切片（彻底告别同一素材从 0.0s 原地鬼畜循环！）：
 * - 如果镜头写了「快闪 0.5 秒」，精准裁出 flashMs 的高冲击快切；
 * - 如果这一镜口播比单个场景段更长，顺着 visualIndex 里未用过的后续场景按 4–7 秒节奏自然推进；
 * - 即使没有 visualIndex，也会沿素材自身时间轴顺延偏移，而非退回 0.0s 重播。
 * @param {{shot: object, startFrame: number, wantFrames: number, asset: object, item?: object, pick?: object, usedScenes?: Set<number>}} input
 * @returns {{startFrame: number, durationFrames: number, sourceInSec: number, keepAudio: boolean, sceneIndex: number}[]}
 */
export function planShotSlices({ shot, startFrame, wantFrames, asset, item = null, pick = {}, usedScenes = new Set() }) {
  const windowStartSec = (asset.windowStartMs ?? 0) / 1000
  const assetDurSec = Math.max(0.5, (asset.durationMs ?? 0) / 1000)
  const assetEndSec = windowStartSec + assetDurSec
  const scenes = (item?.visualIndex?.scenes ?? []).filter(s => s.start >= windowStartSec - 0.5 && s.start < assetEndSec - 0.4)
  const keepAudio = Boolean(pick.keepAudio || shot?.keepAudio)

  // 快闪镜头：精确执行 flashMs（如 0.5s = 15 帧）
  const maxFrames = shot?.flashMs ? Math.min(wantFrames, Math.max(6, Math.round((shot.flashMs / 1000) * BUILD_FPS))) : wantFrames

  // 起点优先用语义匹配到的 pick.start；若未指定且已有视觉索引，自动挑一个还没用过的场景，而不是一律从 0.0s
  let curStartSec = Math.max(windowStartSec, Number(pick.start) || 0)
  let startIdx = -1
  if (scenes.length) {
    if (pick.sceneIndex >= 0) {
      startIdx = scenes.findIndex(s => s.index === pick.sceneIndex)
    }
    if (startIdx < 0 && pick.start > 0) {
      startIdx = scenes.findIndex(s => pick.start >= s.start - 0.6 && pick.start < s.end)
    }
    if (startIdx < 0) {
      startIdx = scenes.findIndex(s => !usedScenes.has(s.index))
      if (startIdx < 0) startIdx = 0
      curStartSec = Math.max(windowStartSec, scenes[startIdx].start)
    }
  }

  const slices = []
  let at = startFrame
  let left = maxFrames

  if (scenes.length > 1 && startIdx >= 0) {
    // 按视觉场景表顺序推进：单镜超过 7 秒时优先切入下一景别，保持电影剪辑呼吸感
    const PACE_FRAMES = Math.round(6.5 * BUILD_FPS)
    let cursorIdx = startIdx
    for (let guard = 0; guard < 12 && left > 0; guard += 1) {
      const sc = scenes[cursorIdx % scenes.length]
      const srcSec = guard === 0 ? Math.max(windowStartSec, Math.min(curStartSec, assetEndSec - 0.5)) : Math.max(windowStartSec, sc.start)
      const scEnd = Math.min(assetEndSec - 0.15, sc.end > srcSec ? sc.end : assetEndSec - 0.15)
      const availFrames = Math.max(1, Math.floor((scEnd - srcSec) * BUILD_FPS))
      // 如果后面还有更多口播时长需要承接，单场景最多停留 PACE_FRAMES 后顺延下一幕
      const cap = left > PACE_FRAMES + 30 && scenes.length > 1 ? Math.min(availFrames, PACE_FRAMES) : availFrames
      const frames = Math.max(1, Math.min(left, cap))
      usedScenes.add(sc.index)
      slices.push({
        startFrame: at,
        durationFrames: frames,
        sourceInSec: srcSec,
        keepAudio: guard === 0 && keepAudio,
        sceneIndex: sc.index,
      })
      at += frames
      left -= frames
      // 找下一个未用场景；全用过就顺延下一索引
      let nextIdx = -1
      for (let step = 1; step <= scenes.length; step += 1) {
        const cand = (cursorIdx + step) % scenes.length
        if (!usedScenes.has(scenes[cand].index)) {
          nextIdx = cand
          break
        }
      }
      cursorIdx = nextIdx >= 0 ? nextIdx : (cursorIdx + 1) % scenes.length
    }
    return slices
  }

  // 无视觉索引兜底：顺序沿素材自身时间推进，而不是反复跳回 0.0s
  let offsetSec = Math.max(windowStartSec, Math.min(curStartSec, Math.max(windowStartSec, assetEndSec - 0.5)))
  for (let loop = 0; loop < 6 && left > 0; loop += 1) {
    const availSec = Math.max(0.2, assetEndSec - offsetSec - 0.12)
    const availFrames = Math.max(1, Math.floor(availSec * BUILD_FPS))
    const frames = Math.min(left, availFrames)
    slices.push({
      startFrame: at,
      durationFrames: frames,
      sourceInSec: offsetSec,
      keepAudio: loop === 0 && keepAudio,
      sceneIndex: -1,
    })
    at += frames
    left -= frames
    // 下一段若需要续放，换一个不同的起点偏移，避免机械原地重播
    if (left > 0) {
      const nextOffset = offsetSec + frames / BUILD_FPS
      offsetSec = nextOffset < assetEndSec - 1.5
        ? nextOffset
        : windowStartSec + Math.min(Math.max(0, assetDurSec * 0.35), Math.max(0, assetDurSec - 2))
    }
  }
  return slices
}

/** 本地视频信息探测（时长 + 分辨率 + 是否有音轨）。 */
async function probeVideo(file) {
  try {
    const { stdout } = await exec('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file,
    ])
    const data = JSON.parse(stdout || '{}')
    const streams = Array.isArray(data.streams) ? data.streams : []
    const v = streams.find(s => s.codec_type === 'video') ?? {}
    const hasAudio = streams.some(s => s.codec_type === 'audio')
    const durationMs = Math.round((Number(data.format?.duration) || 0) * 1000)
    return { durationMs, w: Number(v.width) || 0, h: Number(v.height) || 0, hasAudio }
  } catch {
    return { durationMs: 0, w: 0, h: 0, hasAudio: false }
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
 * 跑一遍导演级构建：配音主轨 → 素材（含原声/视觉索引区间）→ 多镜推进排画面 & 宽银幕构图 → 转场/特效 → 高亮字幕 → 分段情绪 BGM & 音效 → 导出。
 * @param {object} options - 构建参数。
 * @returns {Promise<object>} 工程 id、导出的 mp4 路径等。
 */
export async function buildVideoChatCut({ client, post, plan, marks = [], voicePath, voiceDurationMs = 0, filesDir = '', items = [], picks = {}, visualAssets = null, captionSpec = null, clipSettings = {}, highQuality = true, onProgress = () => {} }) {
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

  // 三条音轨：A1 口播主轨 + A2 分段情绪 BGM + A3 转场/撞击音效
  const audioTracks = await client.call('edit_track', { projectId, action: 'create', type: 'audio', count: 3 })
  const audioIds = (audioTracks.tracks ?? []).filter(row => row.type === 'audio').map(row => row.id)
  const voiceTrackId = audioIds[0]
  const bgmTrackId = audioIds[1]
  const sfxTrackId = audioIds[2]

  stage('voice', '导入配音')
  const voiceAsset = await client.call('push_asset', { projectId, filePath: voicePath, skipTranscription: true, name: '配音' })
  const voiceAssetId = voiceAsset.results?.[0]?.assetId
  if (!voiceAssetId) throw new Error('配音导入失败')
  const voiceFrames = voiceTrackFrames({ marks, voiceDurationMs, planTotalMs: plan.totalMs })
  await client.call('edit_item', {
    projectId,
    adds: [{ type: 'audio', assetId: voiceAssetId, trackId: voiceTrackId, startFrame: 0, durationFrames: voiceFrames }],
  })

  // 统计每条用到的素材：所需时间区间 + 是否需要保留电影原声
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const used = new Map()
  const ranges = new Map()
  const needsAudio = new Set()
  for (const segment of plan.segments ?? []) {
    const shots = segment.shots ?? []
    for (let i = 0; i < shots.length; i += 1) {
      const shot = shots[i]
      if (!shot.materialItemId) continue
      used.set(shot.materialItemId, shot)
      const key = `${segment.no}-${shot.index}`
      const meta = pickMeta(picks, key)
      if (meta.keepAudio || shot.keepAudio) needsAudio.add(shot.materialItemId)
      const item = byId.get(shot.materialItemId)
      const scenes = item?.visualIndex?.scenes ?? []
      const nextAt = shots[i + 1]?.atMs ?? segment.endMs
      const need = Math.max(4, (nextAt - shot.atMs) / 1000) + 4
      const range = ranges.get(shot.materialItemId) ?? { start: Infinity, end: 0 }
      if (scenes.length > 1) {
        // 有视觉索引时覆盖整个索引区间（典型电影切片 1–5 分钟），让多镜顺序推进不会出界
        range.start = Math.min(range.start, Math.max(0, scenes[0].start))
        range.end = Math.max(range.end, scenes.at(-1).end + 2)
      } else {
        range.start = Math.min(range.start, Math.max(0, meta.start - 1))
        range.end = Math.max(range.end, meta.start + need)
      }
      ranges.set(shot.materialItemId, range)
    }
  }

  stage('assets', `导入素材 ${used.size} 条`)
  const assets = new Map()
  const masters = join(homedir(), '.dsh', 'media-desk', 'masters')
  await mkdir(masters, { recursive: true }).catch(() => {})
  const sourceCache = new Map()
  const dir = join(tmpdir(), `desk-cut-${Date.now()}`)
  await mkdir(dir, { recursive: true })
  if (highQuality) await refreshCookies(clipSettings?.cookieRefresh)
  try {
    let index = 0
    for (const [itemId] of used) {
      index += 1
      try {
        const item = byId.get(itemId)
        stage('assets', `素材 ${index}/${used.size}：${String(item?.alias || item?.title || itemId).slice(0, 20)}`)
        const src = item?.clip?.video?.src ?? item?.media?.src ?? ''
        const range = ranges.get(itemId) ?? { start: 0, end: 0 }
        let local = ''
        let baseMs = 0
        let fromOriginal = false
        if (highQuality && item?.clip?.sourceUrl) {
          const url = item.clip.sourceUrl
          // 素材可能是从长视频里截的切片（自动配片只下切片），切窗口时按同一切口对齐
          const { section, baseMs: windowBaseMs } = originalWindow({ clip: item.clip, range })
          const key = `${url}#${section ? `${section.start}-${section.end}` : 'all'}`
          const cachePath = join(masters, `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.mp4`)
          if (sourceCache.has(key)) {
            local = sourceCache.get(key).path
            baseMs = sourceCache.get(key).baseMs
            fromOriginal = true
          } else if (existsSync(cachePath)) {
            local = cachePath
            baseMs = windowBaseMs
            fromOriginal = true
            sourceCache.set(key, { path: local, baseMs })
          } else {
            const sub = join(dir, `src-${itemId}`)
            await mkdir(sub, { recursive: true })
            try {
              local = await downloadOriginal(url, sub, { cookiesFile: clipSettings?.cookiesFile ?? '', maxHeight: 1920, section })
              if (local) {
                baseMs = windowBaseMs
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
        const info = await probeVideo(local)
        const durationMs = info.durationMs
        const startMs = Math.max(0, Math.min(range.start * 1000 - baseMs, Math.max(0, durationMs - 2000)))
        const endMs = Math.max(startMs + 2000, Math.min(range.end * 1000 - baseMs, durationMs))
        let pushFile = local
        let windowStart = baseMs
        const keepTrackAudio = needsAudio.has(itemId) && info.hasAudio
        // 只裁剪真正需要缩小的长片；若该片含原声气口，保留 AAC 音轨
        if (durationMs && endMs - startMs < durationMs - 4000) {
          const cut = join(dir, `cut-${itemId}.mp4`)
          const audioArgs = keepTrackAudio ? ['-map', '0:a?', '-c:a', 'aac', '-b:a', '128k'] : ['-an']
          await exec('ffmpeg', [
            '-v', 'error', '-y', '-ss', String(startMs / 1000), '-i', local,
            '-t', String(Math.max(1, (endMs - startMs) / 1000)),
            '-map', '0:v:0', ...audioArgs, '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', cut,
          ])
          pushFile = cut
          windowStart = baseMs + startMs
        }
        const pushed = await client.call('push_asset', { projectId, filePath: pushFile, skipTranscription: true, name: String(item?.alias || item?.title || '素材').slice(0, 40) })
        const assetId = pushed.results?.[0]?.assetId
        if (!assetId) continue
        const pushedInfo = pushFile === local ? info : await probeVideo(pushFile)
        assets.set(itemId, {
          assetId,
          durationMs: pushedInfo.durationMs,
          w: pushedInfo.w || info.w,
          h: pushedInfo.h || info.h,
          hasAudio: pushedInfo.hasAudio,
          windowStartMs: windowStart,
          fromOriginal,
        })
      } catch (err) {
        stage('assets', `素材跳过：${err.message}`)
      }
    }

    // 导入 Antigravity / Nano Banana 3 生成的空镜静帧与 SVG/HTML 动态动画
    const visMap = visualAssets ?? post?.visualAssets ?? {}
    const pushedVisuals = new Map()
    for (const segment of plan.segments ?? []) {
      const shots = segment.shots ?? []
      for (let i = 0; i < shots.length; i += 1) {
        const shot = shots[i]
        const key = `${segment.no}-${shot.index}`
        const vAsset = shot.visualAsset ?? visMap[key]
        if (!vAsset?.file) continue
        const localFile = resolveAssetPath(vAsset.file, filesDir)
        if (!localFile || !existsSync(localFile)) continue
        const nextAt = shots[i + 1]?.atMs ?? segment.endMs
        const durMs = Math.max(1500, Number(vAsset.durationMs) || (nextAt - shot.atMs))
        const assetType = assetTypeForFile(localFile)
        try {
          stage('assets', `导入视觉资产 ${key}（${assetType === 'motion-graphic' ? 'SVG 动画' : assetType === 'image' ? '生图' : assetType}）`)
          const pushArgs = {
            projectId,
            filePath: localFile,
            name: `${assetType === 'motion-graphic' ? '动画' : '视觉'}_${key}`,
          }
          if (assetType === 'motion-graphic') {
            pushArgs.type = 'motion-graphic'
            pushArgs.width = canvas.width
            pushArgs.height = canvas.height
            // 动效实际要盖住整段（哪怕作者只写了 6–8 秒的循环时长）；否则 edit_item 会超出素材长度。
            const shotSpanMs = Math.max(1500, nextAt - shot.atMs)
            pushArgs.duration = Math.max(1_000_000, Math.round(Math.max(durMs, shotSpanMs) * 1000))
            const properties = motionFontProperties(localFile)
            if (properties.length) pushArgs.properties = properties
          } else if (assetType === 'svg') {
            pushArgs.type = 'svg'
          } else if (assetType === 'video') {
            pushArgs.skipTranscription = true
          }
          const pushed = await client.call('push_asset', pushArgs)
          const assetId = pushed.results?.[0]?.assetId
          if (assetId) pushedVisuals.set(key, { assetId, type: assetType, source: vAsset.source || 'antigravity' })
        } catch (err) {
          stage('assets', `视觉资产 ${key} 跳过：${err.message}`)
        }
      }
    }

    stage('shots', '排画面与电影节奏')
    const adds = []
    const clipMeta = [] // 记录每条落轨片段对应的段号和特效意图，供后续加转场/慢推
    const usedScenesByItem = new Map()
    let cursorFrame = 0
    for (const segment of plan.segments ?? []) {
      const shots = segment.shots ?? []
      for (let i = 0; i < shots.length; i += 1) {
        const shot = shots[i]
        const key = `${segment.no}-${shot.index}`
        const segEnd = toFrame(segment.endMs)
        let startFrame = toFrame(shot.atMs)
        if (startFrame < cursorFrame) startFrame = cursorFrame
        if (startFrame >= segEnd) continue
        const nextAt = shots[i + 1]?.atMs ?? segment.endMs
        const endFrame = Math.min(segEnd, Math.max(startFrame + 15, toFrame(nextAt)))
        const wantFrames = Math.max(1, endFrame - startFrame)

        // 优先放置已生成的空镜图片 / SVG+GSAP 动画资产
        const vEntry = pushedVisuals.get(key)
        if (vEntry) {
          const entry = {
            type: vEntry.type,
            assetId: vEntry.assetId,
            trackId: videoTrackId,
            startFrame,
            durationFrames: wantFrames,
          }
          if (vEntry.type === 'image') entry.fit = 'cover'
          else if (vEntry.type === 'svg') entry.fit = 'contain'
          else if (vEntry.type === 'video') {
            entry.fit = 'cover'
            entry.media = 'video'
            entry.sourceIn = 0
          }
          adds.push(entry)
          clipMeta.push({ segNo: segment.no, effect: shot.effect || (vEntry.type === 'image' ? '慢推' : ''), useAudio: false, isImage: vEntry.type === 'image' })
          cursorFrame = Math.max(cursorFrame, startFrame + wantFrames)
          continue
        }

        if (!shot.materialItemId) continue
        const asset = assets.get(shot.materialItemId)
        if (!asset) continue
        const item = byId.get(shot.materialItemId)
        const meta = pickMeta(picks, key)
        const usedSet = usedScenesByItem.get(shot.materialItemId) ?? new Set()
        usedScenesByItem.set(shot.materialItemId, usedSet)

        const slices = planShotSlices({ shot, startFrame, wantFrames, asset, item, pick: meta, usedScenes: usedSet })
        const fit = fitModeFor({ plan, assetSize: { w: asset.w, h: asset.h }, canvas, shotText: shot.text })
        for (const slice of slices) {
          const useAudio = slice.keepAudio && asset.hasAudio
          const entry = {
            type: 'video',
            assetId: asset.assetId,
            trackId: videoTrackId,
            startFrame: slice.startFrame,
            durationFrames: slice.durationFrames,
            sourceIn: Math.max(0, Math.round((slice.sourceInSec * 1000 - (asset.windowStartMs ?? 0)) * 1000)),
            fit,
            media: useAudio ? 'audio-video' : 'video',
          }
          if (/定格/.test(shot.effect || '')) {
            entry.freezeAtFrame = slice.startFrame + Math.max(1, Math.floor(slice.durationFrames * 0.7))
          }
          adds.push(entry)
          clipMeta.push({ segNo: segment.no, effect: shot.effect || '', useAudio })
          cursorFrame = Math.max(cursorFrame, slice.startFrame + slice.durationFrames)
        }
      }
    }

    const placedIds = []
    for (let i = 0; i < adds.length; i += 20) {
      const batch = adds.slice(i, i + 20)
      try {
        const res = await client.call('edit_item', { projectId, adds: batch })
        const returned = res?.adds ?? []
        for (let k = 0; k < batch.length; k += 1) placedIds.push(returned[k]?.id ?? null)
      } catch {
        // 如果某个片段带了原声/定格在当前 ChatCut 版本被拒，降级安全重试，绝不让整片失败
        const safeBatch = batch.map(({ freezeAtFrame: _f, ...rest }) => (rest.type === 'video' ? { ...rest, media: 'video' } : rest))
        const res = await client.call('edit_item', { projectId, adds: safeBatch })
        const returned = res?.adds ?? []
        for (let k = 0; k < safeBatch.length; k += 1) placedIds.push(returned[k]?.id ?? null)
      }
    }

    // 静态生图空镜自动加电影感 Ken Burns 缓慢推镜（失败不阻塞主流程）
    try {
      const zoomAdds = []
      for (let i = 0; i < placedIds.length; i += 1) {
        if (!placedIds[i] || !clipMeta[i]?.isImage) continue
        zoomAdds.push({
          type: 'pixel-effect',
          assetId: 'builtin:effect-zoom',
          targetItemId: placedIds[i],
          propertyOverrides: { scaleFrom: 1.0, scaleTo: 1.08 },
        })
      }
      if (zoomAdds.length) {
        await client.call('edit_item', { projectId, adds: zoomAdds.slice(0, 12) }).catch(() => {})
      }
    } catch {}

    // 段落衔接处加柔和电影叠化转场 + 慢推镜头加轻柔推进（失败不阻塞主流程）
    try {
      const transRes = await client.call('browse_library', { projectId, category: 'transitions', query: 'dissolve', limit: 2 })
      const dissolveId = transRes?.results?.[0]?.id
      const transAdds = []
      if (dissolveId) {
        for (let i = 1; i < placedIds.length; i += 1) {
          if (!placedIds[i - 1] || !placedIds[i]) continue
          // 只在大段落切换、且非「硬切/快闪」处加 0.35s 电影叠化
          if (clipMeta[i].segNo !== clipMeta[i - 1].segNo && !/硬切|快闪/.test(clipMeta[i].effect)) {
            const gap = adds[i].startFrame - (adds[i - 1].startFrame + adds[i - 1].durationFrames)
            if (Math.abs(gap) <= 2) {
              transAdds.push({
                type: 'pixel-transition',
                assetId: dissolveId,
                outgoingItemId: placedIds[i - 1],
                incomingItemId: placedIds[i],
                durationFrames: 10,
              })
            }
          }
        }
      }
      if (transAdds.length) {
        await client.call('edit_item', { projectId, adds: transAdds.slice(0, 20) }).catch(() => {})
      }
    } catch {}

    stage('captions', '上字幕与金句高亮')
    const allHighlights = [...new Set((plan.segments ?? []).flatMap(s => s.highlights ?? []).filter(w => w.length >= 2))]
    const cards = []
    for (const mark of marks) cards.push(...captionCards(mark))
    if (cards.length) {
      const track = await client.call('edit_captions', { projectId, action: 'create_track', name: '字幕' })
      const captionTrackId = track.trackId
      // 字幕审美归 Antigravity：有 captionSpec 就按它落 ChatCut 样式和位置，没回传才用插件默认。
      await client.call('edit_captions', {
        projectId,
        action: 'set_track_style',
        trackId: captionTrackId,
        style: captionStyleArgs(captionSpec),
      })
      const captionLayout = captionLayoutArgs(captionSpec)
      if (captionLayout) {
        await client.call('edit_captions', {
          projectId,
          action: 'update_track',
          trackId: captionTrackId,
          layout: captionLayout,
        })
      }

      let rev = track.revision
      for (let i = 0; i < cards.length; i += 80) {
        const slice = cards.slice(i, i + 80)
        const edits = []
        for (let j = 0; j < slice.length; j += 1) {
          const card = slice[j]
          const ref = `c${i + j}-${card.startMs}`
          edits.push({
            action: 'create_card',
            trackId: captionTrackId,
            captionsItemId: track.captionsItemId,
            ref,
            startFrame: toFrame(card.startMs),
            durationFrames: Math.max(2, toFrame(card.endMs) - toFrame(card.startMs)),
            text: card.text,
          })
          // 命中剪辑卡【高亮词】的字幕卡用暖黄色放大强调
          if (allHighlights.some(kw => card.text.includes(kw))) {
            edits.push({
              action: 'set_card_style',
              cardId: `$${ref}`,
              style: { color: '#F6C84C', fontSize: '54px', fontWeight: '700' },
            })
          }
        }
        try {
          const res = await client.call('edit_captions', { projectId, action: 'batch', revision: rev, edits })
          rev = res?.revision ?? (await client.call('read_captions', { projectId, trackId: captionTrackId, limit: 1 })).revision
        } catch {
          // 降级：只创建字幕卡不带单卡高亮样式
          const plain = edits.filter(e => e.action === 'create_card')
          await client.call('edit_captions', { projectId, action: 'batch', revision: rev, edits: plain })
          rev = (await client.call('read_captions', { projectId, trackId: captionTrackId, limit: 1 })).revision
        }
      }
    }

    stage('music', '铺分段情绪 BGM 与音效')
    try {
      const segs = plan.segments ?? []
      const bgmRules = (plan.global?.bgm ?? []).length
        ? plan.global.bgm
        : [{ from: segs[0]?.no ?? 1, to: segs.at(-1)?.no ?? 1, mood: 'cinematic documentary' }]

      const usedMusicIds = new Set()
      let bgmCursor = 0
      const singleBgm = bgmRules.length === 1
      for (let idx = 0; idx < bgmRules.length; idx += 1) {
        const rule = bgmRules[idx]
        const covered = segs.filter(s => s.no >= rule.from && s.no <= rule.to)
        const startFrame = idx === 0 ? 0 : Math.max(bgmCursor, covered.length ? toFrame(covered[0].startMs) : bgmCursor)
        const endFrame = idx === bgmRules.length - 1
          ? voiceFrames
          : Math.min(voiceFrames, covered.length ? toFrame(covered.at(-1).endMs) : Math.round(voiceFrames * ((idx + 1) / bgmRules.length)))
        const durFrames = endFrame - startFrame
        if (durFrames < BUILD_FPS) continue

        const found = await client.call('browse_library', { projectId, category: 'music', query: bgmQueryFor(rule.mood), limit: 6 })
        const results = found?.results ?? []
        const voiceSafe = results.filter(r => r.voiceSafe)
        const pool = voiceSafe.length ? voiceSafe : results
        const picked = pool.find(r => !usedMusicIds.has(r.id)) ?? results.find(r => !usedMusicIds.has(r.id)) ?? results[0]
        if (!picked) continue
        usedMusicIds.add(picked.id)

        const added = await client.call('edit_item', {
          projectId,
          adds: [{ type: 'audio', assetId: picked.id, trackId: bgmTrackId, startFrame, ...(singleBgm ? {} : { durationFrames: durFrames }) }],
        })
        const bgmItemId = added.adds?.[0]?.id
        if (bgmItemId) {
          if (singleBgm) {
            try {
              await client.call('retarget_audio', { projectId, itemId: bgmItemId, matchVideoDuration: true })
            } catch {
              await client.call('edit_item', { projectId, updates: [{ id: bgmItemId, durationFrames: voiceFrames }] }).catch(() => {})
            }
          } else {
            await client.call('edit_item', {
              projectId,
              updates: [{ id: bgmItemId, durationFrames: durFrames, fadeInDurationFrames: idx === 0 ? 15 : 30, fadeOutDurationFrames: 36 }],
            }).catch(() => {})
          }
        }
        bgmCursor = endFrame
      }
      await client.call('edit_track', { projectId, action: 'update', trackId: voiceTrackId, audioDucking: { role: 'anchor' } })
      await client.call('edit_track', { projectId, action: 'update', trackId: bgmTrackId, audioDucking: { role: 'follower', attackMs: 120, releaseMs: 400 } })
    } catch (err) {
      stage('music', `BGM 跳过：${err.message}`)
    }

    // 铺关键转场/撞击音效（Boom / Whoosh / 鼓点 / 滴答）
    if (sfxTrackId) {
      try {
        const sfxCache = new Map()
        const sfxAdds = []
        let lastSfxFrame = -90
        for (const segment of plan.segments ?? []) {
          const cue = segment.sfxCues?.[0]
          if (!cue) continue
          const triggerShot = (segment.shots ?? []).find(s => s.trigger || /硬切|快闪/.test(s.effect || '')) ?? segment.shots?.[0]
          const frame = toFrame(triggerShot?.atMs ?? segment.startMs)
          if (frame - lastSfxFrame < 45 || frame >= voiceFrames - 15) continue
          if (!sfxCache.has(cue)) {
            const res = await client.call('browse_library', { projectId, category: 'sound-effects', query: sfxQueryFor(cue), limit: 2 }).catch(() => null)
            sfxCache.set(cue, res?.results?.[0]?.id ?? null)
          }
          const sfxId = sfxCache.get(cue)
          if (sfxId) {
            sfxAdds.push({ type: 'audio', assetId: sfxId, trackId: sfxTrackId, startFrame: frame, decibelAdjustment: -8 })
            lastSfxFrame = frame
          }
        }
        if (sfxAdds.length) {
          await client.call('edit_item', { projectId, adds: sfxAdds.slice(0, 16) }).catch(() => {})
        }
      } catch {}
    }

    stage('export', '导出成片')
    const { outputPath } = await exportProject(client, projectId)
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
