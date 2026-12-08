// 本地语音转写：whisper.cpp，离线、零 Key，输出带时间戳的逐字稿。
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { cpus, homedir } from 'node:os'
import { promisify } from 'node:util'

const run = promisify(execFile)
const exec = (cmd, args, options = {}) => run(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...options })

const MODEL_DIR = join(homedir(), '.whisper')
const MODEL_CANDIDATES = ['ggml-large-v3-turbo-q5_0.bin', 'ggml-small.bin', 'ggml-base.bin', 'ggml-base-q5_1.bin']
// 正在下载的半成品会被 existsSync 误判，按已知体积兜底
const MODEL_MIN_MB = { 'ggml-large-v3-turbo-q5_0.bin': 450, 'ggml-small.bin': 400, 'ggml-base.bin': 120, 'ggml-base-q5_1.bin': 45 }

/** 在 PATH 里找一个可执行文件（插件进程的 PATH 和终端一致，但别假设）。 */
export function which(bin) {
  for (const dir of String(process.env.PATH || '').split(':')) {
    if (!dir) continue
    const full = join(dir, bin)
    if (existsSync(full)) return full
  }
  return null
}

function usableModel(path) {
  if (!path || !existsSync(path)) return false
  const min = MODEL_MIN_MB[basename(path)]
  if (!min) return true
  try {
    return statSync(path).size >= min * 1024 * 1024
  } catch {
    return false
  }
}

export function findModel(preferred = '') {
  const paths = [
    preferred,
    process.env.WHISPER_MODEL,
    ...MODEL_CANDIDATES.map(name => join(MODEL_DIR, name)),
  ].filter(Boolean)
  return paths.find(usableModel) ?? null
}

/** 转写不可用时返回原因，调用方决定是跳过还是提示。 */
export function asrStatus(preferred = '') {
  const cli = which('whisper-cli')
  const model = findModel(preferred)
  if (!cli) return { ok: false, reason: '没找到 whisper-cli（brew install whisper.cpp）' }
  if (!model) return { ok: false, reason: '没找到 whisper 模型（放 ~/.whisper/ 下）' }
  return { ok: true, cli, model }
}

/** whisper.cpp 的 JSON 转成 {text, segments:[{start,end,text}]}，offsets 是毫秒。 */
export function parseWhisperJson(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return { text: '', segments: [], language: null }
  }
  const segments = (Array.isArray(data?.transcription) ? data.transcription : [])
    .map(row => {
      const from = Number(row?.offsets?.from)
      const to = Number(row?.offsets?.to)
      const text = String(row?.text ?? '').trim()
      if (!text) return null
      const start = Number.isFinite(from) ? Math.round(from / 10) / 100 : 0
      const end = Number.isFinite(to) ? Math.round(to / 10) / 100 : start
      return { start, end, text }
    })
    .filter(Boolean)
  return {
    text: segments.map(row => row.text).join(''),
    segments,
    language: data?.result?.language ?? null,
  }
}

/**
 * 对一个视频/音频文件做转写。
 * @param {string} file 媒体路径
 * @param {{dir: string, model?: string, lang?: string, timeout?: number}} options
 */
export async function transcribe(file, { dir, model = '', lang = 'auto', timeout = 15 * 60_000 } = {}) {
  const status = asrStatus(model)
  if (!status.ok) throw Object.assign(new Error(status.reason), { unavailable: true })
  const wav = join(dir, 'asr.wav')
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { timeout: 300_000 })
  const base = join(dir, 'asr')
  // 中文素材给一句初始提示，减少繁体输出和口音误判
  const prompt = lang === 'zh' ? ['--prompt', '以下是普通话的句子，请用简体中文转写。'] : []
  await exec(status.cli, [
    '-m', status.model, '-f', wav, '-l', lang, '-oj', '-of', base, '-np',
    '-t', String(Math.max(2, Math.min(8, cpus().length || 4))),
    ...prompt,
  ], { timeout })
  const raw = await readFile(`${base}.json`, 'utf8').catch(() => '')
  await rm(wav, { force: true }).catch(() => {})
  await rm(`${base}.json`, { force: true }).catch(() => {})
  const parsed = parseWhisperJson(raw)
  if (!parsed.segments.length) throw new Error('逐字稿是空的（可能没有人声）')
  return {
    ...parsed,
    engine: 'whisper.cpp',
    model: basename(status.model),
    dir: dirname(status.model),
    at: new Date().toISOString(),
  }
}
