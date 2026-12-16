// REA Video 命令行：风格库用已安装的 rea-video CLI 做逆向拆解。
// 这里只负责找命令、拼参数、跑子进程；拆解结果的归纳在 creator.js 和 host.js。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { mediaEnv } from './scenes.js'
import { tr } from './i18n.js'

const run = promisify(execFile)
const RUN_TIMEOUT_MS = 30 * 60 * 1000
const MAX_OUTPUT = 64 * 1024 * 1024

function candidates() {
  const home = homedir()
  const names = process.platform === 'win32' ? ['rea-video.cmd', 'rea-video.exe', 'rea-video'] : ['rea-video']
  const dirs = [
    join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...String(process.env.PATH ?? '').split(delimiter),
  ].filter(Boolean)
  const out = []
  for (const dir of dirs) for (const name of names) out.push(join(dir, name))
  return out
}

/**
 * 找本机的 rea-video。测试或自定义安装可以用 DSH_MEDIA_DESK_REA_VIDEO 指名。
 * @returns {string} 可执行文件路径；没装就是空字符串。
 */
export function reaBinary() {
  const configured = String(process.env.DSH_MEDIA_DESK_REA_VIDEO ?? '').trim()
  if (configured) return configured
  return candidates().find(path => existsSync(path)) ?? ''
}

export function reaAvailable() {
  return Boolean(reaBinary())
}

/**
 * @param {string} videoFile - 本地视频文件。
 * @param {string} outDir - REA 输出目录（breakdown.json、report.html、shots/ 等都写在这里）。
 * @param {'zh'|'en'} [lang] - REA 报告的语言。
 * @param {boolean} [moments] - 是否找魔术/反转/高潮等特殊时刻；风格归纳默认不需要。
 * @returns {string[]}
 */
export function reaArgs(videoFile, outDir, lang = 'zh', moments = false) {
  return [
    'decompose', String(videoFile),
    '-o', String(outDir),
    '--lang', lang === 'en' ? 'en' : 'zh',
    ...(moments ? [] : ['--no-moments']),
  ]
}

function tail(value, max = 1200) {
  const raw = String(value ?? '').trim()
  if (raw.length <= max) return raw
  return `…${raw.slice(-max)}`
}

/**
 * 跑一次 REA Video decompose。失败时把 stderr 尾部带出来，界面才能知道是没装、没配置还是视频读不了。
 * @param {{videoFile: string, outDir: string, lang?: 'zh'|'en', signal?: AbortSignal, timeoutMs?: number, env?: NodeJS.ProcessEnv}} input
 * @returns {Promise<{stdout: string, stderr: string}>}
 */
export async function runReaDecompose({ videoFile, outDir, lang = 'zh', signal, timeoutMs = RUN_TIMEOUT_MS, env = process.env }) {
  const bin = reaBinary()
  if (!bin) {
    throw Object.assign(new Error(tr('还没找到 rea-video 命令，先安装 REA Video Skill 的 CLI')), { status: 400 })
  }
  const args = reaArgs(videoFile, outDir, lang)
  try {
    const result = await run(bin, args, {
      env: mediaEnv(env),
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT,
      signal,
    })
    return { stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
  } catch (err) {
    if (err?.code === 'ABORT_ERR') throw err
    const detail = tail(err?.stderr) || tail(err?.stdout) || tail(err?.message, 400)
    throw Object.assign(new Error(tr('REA Video 拆解失败：{detail}', { detail: detail || tr('没有输出') })), { status: 502 })
  }
}
