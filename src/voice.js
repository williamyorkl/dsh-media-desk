// 口播音频：本机 ChatTTS 分段合成、段落音频缓存、合并导出。
//
// 设计要点（改之前先看这里）：
// - 段落是最小生成单位。每段一条 wav，按「文本 + 音色 seed」算哈希，改字才失效，没改就复用。
// - 段尾的 [pause: X.Xs] 不烘进音频，只作为段落的 pause 字段：播放和导出时补静音，
//   所以调停顿不用重跑推理。句子中间的 [pause] 留在文本里，由 worker 转成真静音。
// - worker 是常驻子进程（模型加载一次），空闲一段时间自动退出。
import { spawn, execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { tr } from './i18n.js'

const run = promisify(execFile)
const exec = (cmd, args, options = {}) => run(cmd, args, { maxBuffer: 32 * 1024 * 1024, ...options })

/** worker 脚本位置：仓库里的 scripts/tts-worker.py。 */
export const VOICE_WORKER = fileURLToPath(new URL('../scripts/tts-worker.py', import.meta.url))

export const VOICE_SEED = 13
export const VOICE_PAUSE = 0.45
export const VOICE_MIN_PAUSE = 0.05
export const VOICE_MAX_PAUSE = 3
/** 单段字数上限：口播稿一段通常 20–60 字，超过这个数基本是黏在一起的几段，交给 worker 自己切。 */
export const VOICE_MAX_CHARS = 600

const PAUSE_TAIL = /\s*(\[\s*pause\s*:\s*([\d.]+)\s*s?\s*\])\s*$/i

function expandHome(path) {
  const text = String(path ?? '').trim()
  if (text.startsWith('~/')) return join(homedir(), text.slice(2))
  return text
}

/** 本机 ChatTTS 的 Python：设置里能改，默认 ~/tts-local/chattts-env。 */
export function voicePython(settings = {}) {
  const custom = expandHome(settings?.voiceAudio?.pythonPath)
  const candidates = [
    custom,
    expandHome(process.env.MEDIA_DESK_TTS_PYTHON),
    join(homedir(), 'tts-local', 'chattts-env', 'bin', 'python'),
  ].filter(Boolean)
  return candidates.find(row => existsSync(row)) ?? null
}

/** ChatTTS 的工作目录（权重和 asset 都在这里）。 */
export function voiceModelDir(settings = {}) {
  return expandHome(settings?.voiceAudio?.modelDir) || expandHome(process.env.MEDIA_DESK_TTS_DIR) || join(homedir(), 'tts-local')
}

/** 能不能跑：给界面显示一句人话的原因，不要抛异常。 */
export function voiceStatus(settings = {}) {
  const seed = Number(settings?.voiceAudio?.seed) || VOICE_SEED
  if (!existsSync(VOICE_WORKER)) return { ok: false, reason: tr('插件里缺少 tts-worker.py'), seed }
  const python = voicePython(settings)
  if (!python) return { ok: false, reason: tr('没找到本机 ChatTTS 环境（默认 ~/tts-local/chattts-env）'), seed }
  const modelDir = voiceModelDir(settings)
  const hasModel = existsSync(join(modelDir, 'asset')) || existsSync(join(homedir(), '.cache', 'huggingface', 'hub', 'models--2Noise--ChatTTS'))
  return { ok: true, python, modelDir, hasModel, seed }
}

/** 段落音频的内容哈希：改字或换音色才失效。 */
export function voiceHash(text, seed = VOICE_SEED) {
  return createHash('sha1')
    .update(`${Number(seed) || VOICE_SEED}|${String(text ?? '').trim()}`)
    .digest('hex')
    .slice(0, 12)
}

/** 文件名里的引擎标记：同一段文字在本地和云端各留一份，互不覆盖。 */
function variantTag(variant) {
  return String(variant ?? '').startsWith('qwen') ? 'q' : 'l'
}

export function clampPause(value) {
  // null / undefined 会被 Number() 变成 0，那不是「0 秒停顿」，是「没填」
  if (value === null || value === undefined || value === '') return VOICE_PAUSE
  const n = Number(value)
  if (!Number.isFinite(n)) return VOICE_PAUSE
  return Math.round(Math.min(VOICE_MAX_PAUSE, Math.max(VOICE_MIN_PAUSE, n)) * 100) / 100
}

/** 一段最长多少字：超过就按句号切开。见 splitVoiceScript 的注释。 */
export const VOICE_PARA_MAX = 60

/**
 * 把一行里「句子 + 紧跟其后的控制符」切成一段段。
 * `他怎么能这样。[uv_break] 难道…` 里的 [uv_break] 要跟着前半句走，不能甩到下一句开头。
 * @param {string} text - 一行的正文。
 * @returns {string[]} 句子片段。
 */
function sentenceParts(text) {
  const source = String(text ?? '')
  const parts = []
  let buffer = ''
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    buffer += char
    if (!'。！？；'.includes(char)) continue
    // 句号后面紧跟的 [tag] 归这一句
    const rest = source.slice(i + 1)
    const tags = /^(?:\s*\[[^\]]*\])+/.exec(rest)
    if (tags) {
      buffer += tags[0]
      i += tags[0].length
    }
    parts.push(buffer)
    buffer = ''
  }
  if (buffer) parts.push(buffer)
  return parts.filter(part => part.trim())
}

/**
 * 把一句话太长的段落按标点堆成不超过 max 字的几段。
 * 单句本来就超长时不再硬切——交给 worker 的 split_segments 处理，那里知道怎么按逗号切。
 */
function packByLength(text, max = VOICE_PARA_MAX) {
  const parts = sentenceParts(text)
  if (parts.length <= 1) return [String(text ?? '').trim()].filter(Boolean)
  const groups = []
  let buffer = ''
  for (const part of parts) {
    if (buffer && buffer.length + part.length > max) {
      groups.push(buffer.trim())
      buffer = part
    } else {
      buffer += part
    }
  }
  if (buffer.trim()) groups.push(buffer.trim())
  // 只有一段、或者每段都短得离谱时，退回原样
  return groups.length ? groups : [String(text ?? '').trim()].filter(Boolean)
}

/**
 * 把一行拆成「块」：块尾的 [pause] 决定这一块之后停多久。
 * @param {string} line - 一行正文（还没有摘掉段尾停顿）。
 * @returns {{text: string, pause: number}[]} 块。
 */
function lineChunks(line) {
  const chunks = []
  let buffer = ''
  const source = String(line ?? '')
  let index = 0
  while (index < source.length) {
    const match = /\[\s*pause\s*:\s*([\d.]+)\s*s?\s*\]/i.exec(source.slice(index))
    if (!match) {
      buffer += source.slice(index)
      break
    }
    buffer += source.slice(index, index + match.index)
    index += match.index + match[0].length
    chunks.push({ text: buffer, pause: clampPause(Number(match[1]) || 0) })
    buffer = ''
  }
  if (buffer) chunks.push({ text: buffer, pause: 0 })
  return chunks.length ? chunks : [{ text: source, pause: 0 }]
}

/** 段尾的 [pause: 0.7s] 摘出来当停顿；句子中间的留着给 worker。 */
function hoistPause(line) {
  let rest = String(line ?? '').trim()
  let total = 0
  let found = false
  for (;;) {
    const match = PAUSE_TAIL.exec(rest)
    if (!match) break
    total += Number(match[2]) || 0
    rest = rest.slice(0, match.index).trimEnd()
    found = true
  }
  return { text: rest, pause: found ? clampPause(total) : null }
}

/** 去掉 Markdown 记号：模型偶尔还是会给段首加列表符号或加粗。 */
function stripMarkdown(line) {
  return String(line ?? '')
    .replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
}

// ── 云端引擎：阿里云百炼 Qwen-Audio-TTS ────────────────────────────────────
// 一次 POST 合成一段，返回一个 24 小时有效的 wav 链接，再把字节拉下来。
// 输出是 24kHz 单声道 wav，跟本地 ChatTTS 完全一致，所以播放、合并、导出都不用改。

/** 整篇一次生成时最多送多少字；超了就先别送，免得白等一次超时。 */
export const VOICE_WHOLE_MAX = 4000

/**
 * 把分段稿揉成一篇连续文本（给「整篇一次生成」用）。
 * 段与段直接接上：每段本来就以句号收尾，不再补空格或逗号。
 * @param {object} script - 结构化脚本。
 * @returns {string} 清洗后的整篇文本。
 */
export function joinWholeText(script) {
  const parts = []
  for (const section of script?.sections ?? []) {
    for (const paragraph of section.paragraphs ?? []) {
      const text = stripVoiceTags(paragraph?.text)
      if (text) parts.push(text)
    }
  }
  return parts.join('')
}

export const QWEN_TTS_MODEL = 'qwen-audio-3.1-tts-plus'
export const QWEN_TTS_VOICE = 'longanhuan_v3.1'
export const QWEN_TTS_PATH = '/services/audio/tts/SpeechSynthesizer'

/**
 * 云端返回的 wav 头是流式的：RIFF/data 长度写着 0x7FFFFFFF 左右（约 2GB），
 * 实际文件只有几百 KB。ffprobe 能扫出时长，但浏览器按头里的长度找数据会直接报错播不出来。
 * 这里按真实文件长度把 RIFF 和 data 两个长度改回来。
 * @param {Buffer} input - 下载到的字节。
 * @returns {Buffer} 修好头的字节（不是 wav 就原样返回）。
 */
export function repairWavHeader(input) {
  const buf = Buffer.from(input)
  if (buf.length < 44) return buf
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return buf
  let offset = 12
  let dataOffset = -1
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'data') {
      dataOffset = offset + 8
      break
    }
    const next = offset + 8 + size + (size % 2)
    if (size <= 0 || next <= offset || next > buf.length) break
    offset = next
  }
  // 前面的块长度也被写坏时，退回到直接找 data 标记
  if (dataOffset < 0) {
    const found = buf.indexOf('data', 12)
    if (found >= 0 && found + 8 <= buf.length) dataOffset = found + 8
  }
  if (dataOffset < 0) return buf
  const dataSize = buf.length - dataOffset
  const riffSize = buf.length - 8
  if (buf.readUInt32LE(dataOffset - 4) === dataSize && buf.readUInt32LE(4) === riffSize) return buf
  buf.writeUInt32LE(riffSize, 4)
  buf.writeUInt32LE(dataSize, dataOffset - 4)
  return buf
}

/** 云端不认 ChatTTS 的标签，发之前换成标点：气口保留成逗号，笑声直接去掉。 */
export function stripVoiceTags(text) {
  return String(text ?? '')
    .replace(/\[\s*pause\s*:[^\]]*\]/gi, '，')
    .replace(/\[\s*(?:uv_break|lbreak|laugh)\s*\]/gi, '，')
    // 其余方括号标签（ElevenLabs 风格的情绪标签等）一律丢掉，别让模型念出来
    .replace(/\[\s*\/?\s*[a-zA-Z][a-zA-Z0-9_-]*(?:\s*:[^\]]*)?\]/g, '')
    .replace(/[，,]{2,}/g, '，')
    .replace(/。\s*，/g, '。')
    .replace(/[，,]\s*。/g, '。')
    .replace(/^[，,。、\s]+/, '')
    .trim()
}

/** 组一次合成请求的 body。 */
export function qwenBody({ text, model = QWEN_TTS_MODEL, voice = QWEN_TTS_VOICE, instruction = '', sampleRate = 24000 }) {
  const input = { text: String(text ?? ''), voice, format: 'wav', sample_rate: sampleRate }
  if (instruction) input.instruction = instruction
  return { model, input }
}

/**
 * 合成一段：拿到音频字节和计费字符数。
 * @param {{apiKey: string, baseUrl: string, text: string, model?: string, voice?: string, instruction?: string, fetchImpl?: Function, timeoutMs?: number}} options - 参数。
 * @returns {Promise<{bytes: Buffer, characters: number, requestId: string}>} 结果。
 */
export async function qwenSynthesize(options = {}) {
  const apiKey = String(options.apiKey ?? '').trim()
  const baseUrl = String(options.baseUrl ?? '').trim()
  if (!apiKey) throw Object.assign(new Error(tr('云端引擎还没填 API Key')), { status: 400 })
  if (!baseUrl) throw Object.assign(new Error(tr('云端引擎还没填接口地址')), { status: 400 })
  const text = stripVoiceTags(options.text)
  if (!text) throw Object.assign(new Error(tr('这一段没有可朗读的文字')), { status: 400 })
  const doFetch = options.fetchImpl ?? globalThis.fetch
  const url = `${baseUrl.replace(/\/+$/, '')}${QWEN_TTS_PATH}`
  const body = qwenBody({ text, model: options.model, voice: options.voice, instruction: options.instruction })

  let response
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(20_000, Number(options.timeoutMs) || 120_000)),
    })
  } catch (err) {
    throw Object.assign(new Error(tr('连不上语音服务：{reason}', { reason: err.message })), { status: 502 })
  }

  const raw = await response.text()
  let data = null
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    data = null
  }
  if (!response.ok) {
    const message = data?.message || data?.code || String(raw).slice(0, 160) || `HTTP ${response.status}`
    const hint = response.status === 401 ? tr('（API Key 不对或没开通这个模型）') : ''
    throw Object.assign(new Error(tr('语音服务报错：{message}{hint}', { message, hint })), { status: 502 })
  }
  const audioUrl = data?.output?.audio?.url
  if (!audioUrl) throw Object.assign(new Error(tr('语音服务没返回音频地址')), { status: 502 })

  // 云端 wav 头里的长度是流式占位（≈2GB），不改回真实长度浏览器播不出来
  const bytes = repairWavHeader(Buffer.from(await (await doFetch(audioUrl)).arrayBuffer()))
  if (!bytes.length) throw Object.assign(new Error(tr('下载到的音频是空的')), { status: 502 })
  return { bytes, characters: Number(data?.usage?.characters) || 0, requestId: data?.request_id ?? '' }
}

/** 用 ffprobe 量一段音频的时长（云端不返回时长，只能自己量）。 */
export async function probeAudioDuration(file) {
  try {
    const probe = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
    return Math.round((Number(String(probe.stdout).trim()) || 0) * 1000) / 1000
  } catch {
    return 0
  }
}

/**
 * 把整篇口播稿拆成「小节 → 段落」。`## 小节名` 开新的一节，每个非空行先算一段。
 *
 * 为什么要再切：一行经常是一整段话（实测中位数 63 字、最长 165 字），
 * 整行当一段的话点一次要等一两分钟，试错成本又回来了。所以超过 VOICE_PARA_MAX(60) 字的行
 * 按句号切开，每句一段——「某句话效果不好」正好落在这一层。行内的 [pause] 摘成那一段的停顿，
 * 只影响播放和导出，不烘进音频，改停顿不用重新推理。
 *
 * @param {string} text - 口播稿正文。
 * @returns {{sections: {title: string, paragraphs: {id: string, text: string, pause: number|null}[]}[]}}
 */
export function splitVoiceScript(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const sections = []
  let current = null
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      current = { title: heading[1].trim(), paragraphs: [] }
      sections.push(current)
      continue
    }
    if (!current) {
      current = { title: '', paragraphs: [] }
      sections.push(current)
    }
    const { text: body, pause: tailPause } = hoistPause(line)
    // 先把这一行拆成「气口单元」（每个 [pause] 一个），再按字数堆成段落。
    // 堆的时候把单元间的停顿写回文本里，让 worker 合成真正的停顿——原文的节奏不能丢。
    const units = []
    const chunks = lineChunks(body)
    chunks.forEach((chunk) => {
      const pieces = packByLength(stripMarkdown(chunk.text))
      pieces.forEach((piece, pi) => {
        const cleanPiece = stripMarkdown(piece)
        if (!cleanPiece) return
        units.push({ text: cleanPiece, pause: pi === pieces.length - 1 ? chunk.pause || 0 : VOICE_PAUSE })
      })
    })
    const packed = []
    let buffer = ''
    let length = 0
    let pending = 0
    for (const unit of units) {
      if (buffer && length + unit.text.length > VOICE_PARA_MAX) {
        packed.push({ text: buffer, pause: pending > 0 ? pending : VOICE_PAUSE })
        buffer = ''
        length = 0
        pending = 0
      }
      if (buffer && pending > 0) buffer += `[pause: ${pending.toFixed(1)}s]`
      buffer += unit.text
      length += unit.text.length
      pending = unit.pause
    }
    if (buffer) packed.push({ text: buffer, pause: tailPause ?? (pending > 0 ? pending : VOICE_PAUSE) })
    // 行尾那个 pause 已经单独摘出来了，最后一个单元自带的停顿可能重复，交给上面统一决定
    for (const paragraph of packed) {
      const value = stripMarkdown(paragraph.text)
      if (!value) continue
      current.paragraphs.push({ id: '', text: value, pause: paragraph.pause })
    }
  }
  const kept = sections.filter(section => section.paragraphs.length)
  kept.forEach((section, si) => {
    section.paragraphs.forEach((paragraph, pi) => {
      paragraph.id = `pv${si}_${pi}`
      if (paragraph.pause === null || paragraph.pause === undefined) paragraph.pause = VOICE_PAUSE
    })
  })
  return { sections: kept }
}

/**
 * 把存下来的 voiceScript 收拾成统一结构：兼容老的 `{text}`，补 id、停顿、失效标记。
 * @param {object} script - 帖子上的 voiceScript。
 * @param {number} [seed] - 这篇用的音色。
 * @returns {object|null} 结构化脚本；没有脚本时 null。
 */
export function normalizeVoiceScript(script, seed = VOICE_SEED, variant = '') {
  if (!script || typeof script !== 'object') return null
  let sections = Array.isArray(script.sections) ? script.sections : null
  if (!sections) {
    if (typeof script.text !== 'string' || !script.text.trim()) return null
    sections = splitVoiceScript(script.text).sections
  }
  const value = Number(script.seed) || Number(seed) || VOICE_SEED
  const out = { at: script.at ?? null, model: script.model ?? '', seed: value, sections: [], lastExport: script.lastExport ?? null, whole: script.whole ?? null }
  sections.forEach((section, si) => {
    const rows = Array.isArray(section?.paragraphs) ? section.paragraphs : []
    const paragraphs = rows
      .map((paragraph, pi) => {
        const text = typeof paragraph?.text === 'string' ? paragraph.text : ''
        const id = /^[\w-]{1,40}$/.test(String(paragraph?.id ?? '')) ? String(paragraph.id) : `pv${si}_${pi}`
        const pause = clampPause(paragraph?.pause)
        const hash = voiceHash(text, value)
        const raw = paragraph?.audio
        const audio = raw && typeof raw.file === 'string' && raw.file
          ? {
            file: raw.file,
            dur: Math.max(0, Number(raw.dur) || 0),
            hash: typeof raw.hash === 'string' ? raw.hash : '',
            take: Math.max(0, Math.floor(Number(raw.take) || 0)),
            at: raw.at ?? null,
            seed: Number(raw.seed) || value,
            // 老数据没有这两个字段，一律当「本地、老引擎」生成的
            backend: typeof raw.backend === 'string' && raw.backend ? raw.backend : 'local',
            variant: typeof raw.variant === 'string' && raw.variant ? raw.variant : 'local',
            characters: Number(raw.characters) || 0,
          }
          : null
        return {
          id,
          text,
          pause,
          hash,
          audio,
          // 文字改过：旧音频跟字对不上，不能播
          stale: Boolean(audio && audio.hash !== hash),
          // 换了引擎：音频本身还是好的，能播，但「生成全部」会把它重做
          swapped: Boolean(audio && variant && audio.variant !== variant),
        }
      })
      .filter(row => row.text || row.audio)
    out.sections.push({ title: typeof section?.title === 'string' ? section.title : '', paragraphs })
  })
  return out
}

/** 只保留要落库的字段，别把 stale / hash 这类派生值写进 state。 */
export function voiceScriptForStore(script) {
  const value = normalizeVoiceScript(script)
  if (!value) return null
  return {
    at: value.at,
    model: value.model,
    seed: value.seed,
    lastExport: value.lastExport ?? null,
    whole: value.whole ?? null,
    sections: value.sections.map(section => ({
      title: section.title,
      paragraphs: section.paragraphs.map(paragraph => ({
        id: paragraph.id,
        text: paragraph.text,
        pause: paragraph.pause,
        audio: paragraph.audio ? { ...paragraph.audio } : null,
      })),
    })),
  }
}

/** 小节之间的额外留白：换话题要喘一口气，比段间停顿再长一点。 */
export const VOICE_SECTION_GAP = 0.35

/**
 * 导出/试听的顺序计划：只排已经有音频的段，附带它后面该留多久静音。
 * @param {object} script - 结构化脚本。
 * @returns {{file: string, dur: number, gap: number}[]} 按播放顺序排好的行。
 */
export function voicePlan(script) {
  const rows = []
  const sections = script?.sections ?? []
  sections.forEach((section, si) => {
    section.paragraphs.forEach((paragraph, pi) => {
      if (!paragraph?.audio?.file) return
      const lastInSection = pi === section.paragraphs.length - 1
      const pause = Number(paragraph.pause) || 0
      const gap = lastInSection ? (si === sections.length - 1 ? 0 : pause + VOICE_SECTION_GAP) : pause
      rows.push({ file: paragraph.audio.file, dur: Number(paragraph.audio.dur) || 0, gap: Math.round(gap * 100) / 100 })
    })
  })
  if (rows.length) rows[rows.length - 1].gap = 0
  return rows
}

/**
 * 每段在成片音轨上的位置：开始/结束毫秒（含段间停顿），给时间轴和字幕用。
 * 用的就是 mergeVoice 的顺序和 clampPause 规则，所以和导出的 wav 对得上。
 * @param {object} script - 结构化脚本。
 * @returns {{file: string, text: string, startMs: number, endMs: number, gapMs: number}[]} 段落时间表。
 */
export function voiceMarks(script) {
  const paragraphs = (script?.sections ?? []).flatMap(section => section.paragraphs ?? [])
  if (!paragraphs.length) return []
  // 只凭半截/过期配音去重排整篇稿子，会把后面所有片段挤到同一个时间点。
  // 要么整篇都有可用的当前版本音频，要么退回字数估算，交给时间轴自己等。
  if (paragraphs.some(paragraph => !paragraph.audio?.file || paragraph.stale)) return []
  const rows = []
  let t = 0
  for (const section of script?.sections ?? []) {
    for (const paragraph of section.paragraphs ?? []) {
      if (!paragraph?.audio?.file) continue
      const dur = Number(paragraph.audio.dur) || 0
      rows.push({ file: paragraph.audio.file, text: paragraph.text, startMs: Math.round(t * 1000), endMs: Math.round((t + dur) * 1000), gapMs: 0 })
      t += dur + clampPause(paragraph.pause ?? 0)
    }
  }
  // 停顿用 voicePlan 的实际值（小节尾巴多 0.35s），重新按顺序补一遍
  const plan = voicePlan(script)
  let acc = 0
  rows.forEach((row, i) => {
    const gap = clampPause(plan[i]?.gap ?? 0)
    row.startMs = Math.round(acc * 1000)
    row.endMs = Math.round((acc + (plan[i]?.dur ?? 0)) * 1000)
    row.gapMs = Math.round(gap * 1000)
    acc += (plan[i]?.dur ?? 0) + gap
  })
  return rows
}

/** 与 video-card 的 normalizeDraft 保持同一套去标点规则，用来判断口播稿有没有对上正文。 */
function voiceFingerprint(text) {
  let out = ''
  for (const ch of String(text ?? '')) {
    if (!/^[\s\u3000“”"'‘’`，,。.、；;：:！!？?（）()【】\[\]…—–\-·《》<>]$/u.test(ch)) out += ch.toLowerCase()
  }
  return out
}

/** 口播稿里真正会被念出来的字（去掉 [pause: ...]、[uv_break] 这些标签）。 */
export function voiceSpokenText(script) {
  return (script?.sections ?? [])
    .flatMap(section => section.paragraphs ?? [])
    .map(paragraph => stripVoiceTags(paragraph?.text ?? ''))
    .join('')
}

/**
 * 出片前对配音做体检：口播稿必须对得上当前正文，所有段落都要有当前音频。
 * 半截旧配音如果硬撑成整条时间轴，ChatCut 会报「source range exceeds asset」。
 * @param {{script?: object, draft?: string, marks?: object[], durationMs?: number, expectedMs?: number}} input
 * @returns {{ok: boolean, reason: string, paragraphs: number, ready: number, voiceChars: number, draftChars: number}}
 */
export function voiceBuildReadiness({ script = null, draft = '', marks = [], durationMs = 0, expectedMs = 0 } = {}) {
  const paragraphs = (script?.sections ?? []).flatMap(section => section.paragraphs ?? [])
  const ready = paragraphs.filter(paragraph => paragraph?.audio?.file && !paragraph.stale).length
  const voiceChars = voiceFingerprint(voiceSpokenText(script))
  const draftChars = voiceFingerprint(draft)
  const seconds = Math.round((Number(durationMs) || 0) / 100) / 10
  let reason = ''
  if (!paragraphs.length) reason = '还没有口播稿'
  else if (voiceChars !== draftChars) reason = '口播稿和当前正文对不上（正文改过，但口播还没重新生成）'
  else if (ready < paragraphs.length || !marks.length) reason = `配音还没齐（${ready}/${paragraphs.length} 段有音频，合成后只有 ${seconds} 秒）`
  else if (Number(expectedMs) > 0 && Number(durationMs) + 1200 < Number(expectedMs)) {
    reason = `配音只有 ${seconds} 秒，当前视频需要 ${Math.round(Number(expectedMs) / 100) / 10} 秒`
  }
  return { ok: !reason, reason, paragraphs: paragraphs.length, ready, voiceChars: voiceChars.length, draftChars: draftChars.length }
}

/** 整篇念下来的时长（含段间停顿）。 */
export function voiceTotalDuration(script) {
  return Math.round(voicePlan(script).reduce((sum, row) => sum + row.dur + row.gap, 0) * 1000) / 1000
}

/** 段落音频的文件名。只允许 [\w.-]，因为 /media-desk/files 的路由只认这个。 */
export function voiceFileName(postId, paraId, hash, take = 0, variant = 'local') {
  const post = String(postId ?? '').replace(/[^\w-]/g, '').slice(-8) || 'post'
  const id = String(paraId ?? '').replace(/[^\w-]/g, '') || 'p'
  const digest = String(hash ?? '').replace(/[^\w]/g, '').slice(0, 12) || 'x'
  return `voice_${post}_${id}_${digest}_t${Math.max(0, Math.floor(Number(take) || 0))}_${variantTag(variant)}.wav`
}

/** 在结构里找一段，返回所在小节和段落。 */
export function findVoiceParagraph(script, paraId) {
  for (const [si, section] of (script?.sections ?? []).entries()) {
    for (const [pi, paragraph] of section.paragraphs.entries()) {
      if (paragraph.id === paraId) return { section, paragraph, si, pi }
    }
  }
  return null
}

/** 合并用的单引号转义（concat 列表里路径要用单引号包）。 */
function quotePath(path) {
  return String(path).replace(/'/g, "'\\''")
}

/**
 * 把每段 wav 按顺序拼成一条 mp3，段间按 pause 插静音。
 * @param {{files: string[], gaps: number[], outPath: string}} options - 合并参数。
 * @returns {Promise<{path: string, duration: number, size: number}>} 输出文件信息。
 */
export async function mergeVoice({ files, gaps = [], outPath, format = 'mp3' }) {
  if (!Array.isArray(files) || !files.length) throw Object.assign(new Error(tr('还没有可导出的音频')), { status: 400 })
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-voice-'))
  try {
    const silences = new Map()
    const lines = []
    for (const [index, file] of files.entries()) {
      lines.push(`file '${quotePath(file)}'`)
      const gap = clampPause(gaps[index] ?? 0)
      if (gap > 0) {
        const key = gap.toFixed(2)
        if (!silences.has(key)) {
          const path = join(dir, `gap-${key}.wav`)
          await exec('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', key, '-ac', '1', path])
          silences.set(key, path)
        }
        lines.push(`file '${quotePath(silences.get(key))}'`)
      }
    }
    const listPath = join(dir, 'list.txt')
    await writeFile(listPath, `${lines.join('\n')}\n`, 'utf8')
    // 成片主轨用 wav：mp3 每帧 26ms，几十段拼起来会累积漂移，字幕就错位了
    const codec = format === 'wav'
      ? ['-c:a', 'pcm_s16le']
      : ['-c:a', 'libmp3lame', '-b:a', '192k']
    await exec('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, ...codec, '-ar', '44100', '-ac', '1', outPath])
    const info = await stat(outPath)
    let duration = 0
    try {
      const probe = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outPath])
      duration = Number(String(probe.stdout).trim()) || 0
    } catch {
      duration = 0
    }
    return { path: outPath, duration: Math.round(duration * 1000) / 1000, size: info.size }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 清掉没有被任何帖子引用的段落音频。
 * @param {string} filesDir - 插件的 files 目录。
 * @param {object} state - 当前 state。
 * @returns {Promise<number>} 删掉几个文件。
 */
export async function sweepVoiceFiles(filesDir, state) {
  const keep = new Set()
  for (const post of state?.posts ?? []) {
    for (const section of post?.voiceScript?.sections ?? []) {
      for (const paragraph of section?.paragraphs ?? []) {
        if (paragraph?.audio?.file) keep.add(paragraph.audio.file)
      }
    }
    for (const name of post?.voiceScript?.exports ?? []) keep.add(name)
  }
  let removed = 0
  let names = []
  try {
    names = await readdir(filesDir)
  } catch {
    return 0
  }
  for (const name of names) {
    if (!name.startsWith('voice_')) continue
    if (keep.has(name)) continue
    await rm(join(filesDir, name), { force: true }).catch(() => {})
    removed += 1
  }
  return removed
}

/**
 * 常驻的 ChatTTS worker。一次 start、反复 say，空闲自动退出。
 */
export class VoiceWorker {
  constructor(options = {}) {
    this.python = options.python ?? null
    this.modelDir = options.modelDir ?? join(homedir(), 'tts-local')
    this.threads = Math.max(1, Math.min(8, Number(options.threads) || 4))
    this.idleMs = Math.max(30_000, Number(options.idleMs) || 10 * 60_000)
    this.onLog = options.onLog ?? (() => {})
    this.child = null
    this.ready = null
    this.buffer = ''
    this.pending = new Map()
    this.queue = Promise.resolve()
    this.idle = null
    this.seq = 0
  }

  get running() {
    return Boolean(this.child)
  }

  /** 起进程并等模型加载完。重复调用复用同一个 ready。 */
  start() {
    if (this.ready) return this.ready
    if (!this.python) return Promise.reject(Object.assign(new Error(tr('没找到本机 ChatTTS 环境（默认 ~/tts-local/chattts-env）')), { status: 400 }))
    if (!existsSync(VOICE_WORKER)) return Promise.reject(Object.assign(new Error(tr('插件里缺少 tts-worker.py')), { status: 500 }))

    const child = spawn(this.python, [VOICE_WORKER, '--threads', String(this.threads), '--model-dir', this.modelDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    this.buffer = ''

    this.ready = new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.stop().catch(() => {})
        reject(Object.assign(new Error(tr('ChatTTS 启动超时（模型加载超过 3 分钟）')), { status: 504 }))
      }, 180_000)

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        this.consume(chunk, (message) => {
          if (message.event === 'ready' && !settled) {
            settled = true
            clearTimeout(timer)
            resolve(message)
          }
        })
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', chunk => this.onLog(String(chunk)))
      child.on('error', (err) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(Object.assign(new Error(tr('启动 ChatTTS 失败：{reason}', { reason: err.message })), { status: 500 }))
        }
        this.failAll(err)
      })
      child.on('exit', (code) => {
        const err = new Error(tr('ChatTTS 进程退出了（{code}）', { code: code ?? '?' }))
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(Object.assign(err, { status: 500 }))
        }
        this.failAll(err)
        this.reset()
      })
    })
    // 启动失败时清掉 ready，下一次点播放还能重试；用局部引用判断，别把新起的 ready 清掉
    const ready = this.ready
    ready.catch(() => {
      if (this.ready === ready) this.reset()
    })

    return ready
  }

  reset() {
    this.child = null
    this.ready = null
    this.buffer = ''
    if (this.idle) {
      clearTimeout(this.idle)
      this.idle = null
    }
  }

  failAll(err) {
    for (const [, entry] of this.pending) entry.reject(err)
    this.pending.clear()
  }

  touch() {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => { this.stop().catch(() => {}) }, this.idleMs)
    if (this.idle.unref) this.idle.unref()
  }

  consume(chunk, onReady) {
    this.buffer += chunk
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      index = this.buffer.indexOf('\n')
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        this.onLog(`${line}\n`)
        continue
      }
      if (message.event === 'ready') {
        onReady(message)
        continue
      }
      if (message.pong) continue
      const entry = this.pending.get(message.id)
      if (!entry) continue
      this.pending.delete(message.id)
      if (message.error) entry.reject(Object.assign(new Error(message.error), { status: 502 }))
      else entry.resolve(message)
    }
  }

  /**
   * 合成一段。请求会排队串行执行——一个 worker 同时只跑一条推理。
   * @param {{text: string, out: string, seed?: number, gap?: number, timeoutMs?: number}} options - 合成参数。
   * @returns {Promise<{path: string, dur: number, chunks: number}>} 结果。
   */
  say(options = {}) {
    const task = async () => {
      await this.start()
      const child = this.child
      if (!child) throw Object.assign(new Error(tr('ChatTTS 没在运行')), { status: 500 })
      this.touch()
      const id = `r${++this.seq}`
      return new Promise((resolve, reject) => {
        const timeout = Math.max(30_000, Number(options.timeoutMs) || 10 * 60_000)
        const timer = setTimeout(() => {
          this.pending.delete(id)
          this.stop().catch(() => {})
          reject(Object.assign(new Error(tr('这一段合成超时，worker 已重启')), { status: 504 }))
        }, timeout)
        this.pending.set(id, {
          resolve: (message) => {
            clearTimeout(timer)
            resolve(message)
          },
          reject: (err) => {
            clearTimeout(timer)
            reject(err)
          },
        })
        try {
          child.stdin.write(`${JSON.stringify({ id, text: options.text, out: options.out, seed: options.seed ?? VOICE_SEED, gap: options.gap })}\n`)
        } catch (err) {
          this.pending.delete(id)
          clearTimeout(timer)
          reject(err)
        }
      })
    }
    const next = this.queue.then(task, task)
    this.queue = next.then(() => {}, () => {})
    return next
  }

  /** 主动退出；正在跑的请求会收到错误。 */
  stop() {
    const child = this.child
    this.reset()
    this.failAll(Object.assign(new Error(tr('ChatTTS 已停止')), { status: 499 }))
    if (!child) return Promise.resolve()
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        resolve()
      }
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* 已经没了 */ }
        finish()
      }, 3000)
      child.once('exit', () => { clearTimeout(timer); finish() })
      try {
        child.stdin.write('{"cmd":"quit"}\n')
      } catch {
        /* stdin 可能已经关了 */
      }
      setTimeout(() => {
        try { child.kill('SIGTERM') } catch { /* 已经没了 */ }
      }, 1200)
    })
  }
}
