// 本机 Gemini App / Antigravity 自带的 agy 命令行：用已登录的个人 Google AI Pro 账号生成初稿。
// 这条路径不需要 API Key：终端里执行一次 `agy login` 之后，插件直接用
// `--effort max` + `--json-schema` 调它，输出的就是初稿要的 JSON。
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { tr } from './i18n.js'

const run = promisify(execFile)

// 优先找 ~/.local/bin/agy（agy install 建的入口），其次找 App 内置二进制
function agyCandidates() {
  return [
    join(homedir(), '.local', 'bin', 'agy'),
    '/Applications/Gemini.app/Contents/Helpers/agy',
    '/Applications/Antigravity.app/Contents/Helpers/agy',
  ]
}

/**
 * 找本机的 agy 可执行文件；测试可以用环境变量指一个假的可执行文件。
 * @returns {string} 路径；没装就是空字符串。
 */
export function agyBinary() {
  const configured = String(process.env.DSH_MEDIA_DESK_AGY ?? '').trim()
  if (configured) return configured
  return agyCandidates().find(path => existsSync(path)) ?? ''
}

let statusCache = { at: 0, signedIn: false, bin: '' }
let modelsCache = { at: 0, models: null, bin: '' }
let proxyCache = { at: 0, proxy: null }

/**
 * 从 macOS `scutil --proxy` 输出里提取系统代理。
 * Go 写的 agy CLI 不会自动读 macOS 系统代理，桌面宿主进程通常也不带 shell 代理变量，
 * 这里帮它补上，避免直连超时或地区节点不一致。
 * @param {string} output - scutil --proxy 标准输出。
 * @returns {{HTTPS_PROXY?: string, HTTP_PROXY?: string, ALL_PROXY?: string}} 代理环境变量。
 */
export function parseMacSystemProxy(output) {
  const map = {}
  for (const line of String(output ?? '').split('\n')) {
    const match = /^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/.exec(line)
    if (match) map[match[1]] = match[2]
  }
  const out = {}
  if (map.HTTPSEnable === '1' && map.HTTPSProxy && map.HTTPSPort) {
    out.HTTPS_PROXY = `http://${map.HTTPSProxy}:${map.HTTPSPort}`
  }
  if (map.HTTPEnable === '1' && map.HTTPProxy && map.HTTPPort) {
    out.HTTP_PROXY = `http://${map.HTTPProxy}:${map.HTTPPort}`
  }
  if (!out.HTTPS_PROXY && !out.HTTP_PROXY && map.SOCKSEnable === '1' && map.SOCKSProxy && map.SOCKSPort) {
    out.ALL_PROXY = `socks5://${map.SOCKSProxy}:${map.SOCKSPort}`
  }
  return out
}

async function detectMacSystemProxy() {
  if (process.platform !== 'darwin') return {}
  const now = Date.now()
  if (proxyCache.proxy && now - proxyCache.at < 60_000) return proxyCache.proxy
  let proxy = {}
  try {
    const { stdout } = await run('/usr/sbin/scutil', ['--proxy'], { timeout: 2_000, maxBuffer: 64 << 10 })
    proxy = parseMacSystemProxy(stdout)
  } catch {}
  proxyCache = { at: now, proxy }
  return proxy
}

/**
 * 构造传给 agy 子进程的环境变量：
 * 1. 清掉 GEMINI_API_KEY / GOOGLE_API_KEY，确保始终走个人 Google AI Pro 订阅配额而不是 API Key 计费；
 * 2. 若外部未显式配代理，则继承 macOS 系统代理，并确保 localhost/127.0.0.1 走直连（避免本地服务回环）。
 * @param {NodeJS.ProcessEnv} [baseEnv] - 基础环境变量。
 * @param {Record<string, string>|null} [detectedProxy] - 检测到的系统代理。
 * @returns {Record<string, string>} 子进程环境。
 */
export function agyChildEnv(baseEnv = process.env, detectedProxy = null) {
  const env = { ...baseEnv }
  delete env.GEMINI_API_KEY
  delete env.GOOGLE_API_KEY
  const hasProxy = Boolean(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy)
  if (!hasProxy && detectedProxy && typeof detectedProxy === 'object') {
    if (detectedProxy.HTTPS_PROXY) {
      env.HTTPS_PROXY = detectedProxy.HTTPS_PROXY
      env.https_proxy = detectedProxy.HTTPS_PROXY
    }
    if (detectedProxy.HTTP_PROXY) {
      env.HTTP_PROXY = detectedProxy.HTTP_PROXY
      env.http_proxy = detectedProxy.HTTP_PROXY
    }
    if (detectedProxy.ALL_PROXY) {
      env.ALL_PROXY = detectedProxy.ALL_PROXY
      env.all_proxy = detectedProxy.ALL_PROXY
    }
  }
  if (!env.NO_PROXY && !env.no_proxy) {
    env.NO_PROXY = '127.0.0.1,localhost'
    env.no_proxy = '127.0.0.1,localhost'
  }
  return env
}

async function resolveAgyEnv() {
  const hasProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy)
  const detected = hasProxy || process.env.DSH_MEDIA_DESK_AGY ? null : await detectMacSystemProxy()
  return agyChildEnv(process.env, detected)
}

/** 登录状态：`agy login --status` 退出码 0 就是已登录；结果缓存一分钟。 */
export async function agySignedIn(bin = agyBinary()) {
  if (!bin) return false
  const now = Date.now()
  if (statusCache.bin === bin && now - statusCache.at < 60_000) return statusCache.signedIn
  let signedIn = false
  try {
    const env = await resolveAgyEnv()
    await run(bin, ['login', '--status'], { env, timeout: 8_000, maxBuffer: 1 << 20 })
    signedIn = true
  } catch {}
  statusCache = { at: now, bin, signedIn }
  return signedIn
}

/**
 * 解析 `agy models` 输出里的可用模型列表。
 * 兼容 JSON、表格行、带星号/前缀标记的文本输出。
 * @param {string} stdout - 命令标准输出。
 * @returns {Array<{id: string, name: string}>} 去重后的模型列表。
 */
export function parseAgyModels(stdout) {
  const raw = String(stdout ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim()
  if (!raw) return []
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.models) ? parsed.models : []
      return list
        .map(item => (typeof item === 'string'
          ? { id: item.trim(), name: item.trim() }
          : { id: String(item?.id || item?.model || item?.name || '').trim(), name: String(item?.displayName || item?.label || item?.name || item?.id || '').trim() }))
        .filter(item => item.id)
    } catch {}
  }
  const seen = new Set()
  const rows = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^(error:|available\b|models?\b|model\s+id\b|name\b|use\b|run\b|[-=─═]{3,})/i.test(trimmed)) continue
    const cleaned = trimmed.replace(/^[*•›✓→-]\s+/, '').trim()
    const match = /^([a-z0-9][a-z0-9._:/-]{2,})(\s{2,}|\t|\s+[-–—]\s+|\s+\()?(.*)$/i.exec(cleaned)
    if (!match) continue
    const id = match[1].trim()
    if (!/[-._:/\d]/.test(id) && !/^(gemini|claude|gpt|o\d)/i.test(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    const sep = match[2] ?? ''
    let rest = (match[3] ?? '').trim()
    if (sep.includes('(') && rest.endsWith(')')) rest = rest.slice(0, -1).trim()
    rows.push({ id, name: rest ? `${id} · ${rest.slice(0, 60)}` : id })
  }
  return rows
}

/** 查询当前 agy 账号可用的模型列表；缓存一分钟。 */
export async function agyModels(bin = agyBinary()) {
  if (!bin) return []
  const now = Date.now()
  if (modelsCache.bin === bin && modelsCache.models && now - modelsCache.at < 60_000) return modelsCache.models
  let models = []
  try {
    const env = await resolveAgyEnv()
    const { stdout } = await run(bin, ['models'], { env, timeout: 10_000, maxBuffer: 2 << 20 })
    models = parseAgyModels(stdout)
  } catch {}
  modelsCache = { at: now, bin, models }
  return models
}

/** 登录状态或代理变了（比如刚跑完 agy login）时主动丢缓存。 */
export function resetAgyStatusCache() {
  statusCache = { at: 0, signedIn: false, bin: '' }
  modelsCache = { at: 0, models: null, bin: '' }
  proxyCache = { at: 0, proxy: null }
}

/** 初稿要求的 JSON 结构，交给 agy 的 --json-schema 强制模型按这个形状回话。 */
export function draftJsonSchema() {
  return {
    type: 'object',
    properties: {
      title: { type: 'string' },
      blocks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            quotes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string' },
                  source: {
                    type: 'object',
                    properties: { m: { type: 'integer' }, from: { type: 'number' }, to: { type: 'number' } },
                    required: ['m', 'from', 'to'],
                    additionalProperties: false,
                  },
                },
                required: ['text', 'source'],
                additionalProperties: false,
              },
            },
          },
          required: ['text'],
          additionalProperties: false,
        },
      },
    },
    required: ['blocks'],
    additionalProperties: false,
  }
}

/**
 * 拼命令行参数。prompt 挂在 --print= 上（CLI 不接受把 prompt 当位置参数）。
 * @param {{prompt: string, model?: string, effort?: string, schema?: object}} request - 参数。
 * @returns {string[]} argv。
 */
export function buildAgyArgs({ prompt, model = '', effort = 'max', schema = draftJsonSchema() }) {
  const args = [
    `--print=${prompt}`,
    '--output-format', 'json',
    '--effort', effort || 'max',
    '--disable-slash-commands',
    '--json-schema', JSON.stringify(schema),
  ]
  if (model) args.push('--model', String(model))
  return args
}

/** 从 CLI 输出里取最后一条带 status 的 JSON（兼容单行 JSON 和末尾多行格式化 JSON）。 */
export function parseAgyEnvelope(stdout) {
  const raw = String(stdout ?? '')
  const lines = raw.split('\n').map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue
    try {
      const parsed = JSON.parse(lines[i])
      if (parsed && typeof parsed === 'object' && 'status' in parsed) return parsed
    } catch {}
  }
  // 兜底：部分版本会把 --output-format json 按多行缩进输出
  const end = raw.lastIndexOf('}')
  if (end > 0) {
    let start = raw.lastIndexOf('\n{', end)
    if (start >= 0) start += 1
    else if (raw.trimStart().startsWith('{')) start = raw.indexOf('{')
    if (start >= 0 && start < end) {
      try {
        const parsed = JSON.parse(raw.slice(start, end + 1))
        if (parsed && typeof parsed === 'object' && ('status' in parsed || 'response' in parsed || 'structured_output' in parsed)) {
          return parsed
        }
      } catch {}
    }
  }
  return null
}

/** 把 CLI 的报错翻成人话：登录、地区、超时、额度、其它。 */
export function agyErrorMessage(detail) {
  const text = String(detail ?? '')
  if (/not eligible|not currently available in your location/i.test(text)) {
    return tr('本机 Antigravity 账号或代理节点地区不受支持：请确认代理指向美/日/新节点，并用已开通 Antigravity 的 Google Pro 账号重新执行 agy login')
  }
  if (/Please sign in|Authentication required|authentication failed|not authenticated|not logged in/i.test(text)) {
    return tr('本机 Gemini App 还没登录：先在终端运行一次 agy login，再点生成初稿')
  }
  if (/timed out|timeout|ETIMEDOUT|killed|AbortError/i.test(text)) return tr('本机 Gemini App 这次没在时限内回话，请重试')
  if (/quota|exhausted|limit reached|429/i.test(text)) return tr('本机 Gemini App 的额度用完了，换一档模型或稍后再试')
  return ''
}

/**
 * 用本机 Gemini App / Antigravity 生成一段文本（初稿要 JSON，schema 由调用方给）。
 * @param {{system?: string, user: string, model?: string, effort?: string, timeoutMs?: number, schema?: object, signal?: AbortSignal}} request - 请求。
 * @returns {Promise<{text: string, usage: object|null}>} 模型回复正文。
 */
export async function agyDraft({ system = '', user, model = '', effort = 'max', timeoutMs = 240_000, schema = draftJsonSchema(), signal = undefined }) {
  const bin = agyBinary()
  if (!bin) throw Object.assign(new Error(tr('没找到 Gemini App 自带的命令行工具（agy）')), { status: 502 })
  if (!(await agySignedIn(bin))) {
    throw Object.assign(new Error(tr('本机 Gemini App 还没登录：先在终端运行一次 agy login，再点生成初稿')), { status: 502 })
  }
  // 放到临时目录里跑，别让 agent 去翻工作台的文件
  const cwd = join(tmpdir(), 'media-desk-agy')
  await mkdir(cwd, { recursive: true })
  const env = await resolveAgyEnv()
  const prompt = system ? `${system}\n\n${user}` : user
  let stdout = ''
  try {
    ({ stdout } = await run(bin, buildAgyArgs({ prompt, model, effort, schema }), {
      cwd,
      env,
      timeout: timeoutMs,
      maxBuffer: 16 << 20,
      signal,
    }))
  } catch (err) {
    const detail = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`
    const friendly = agyErrorMessage(detail)
    throw Object.assign(new Error(friendly || tr('本机 Gemini App 调用失败：{detail}', { detail: detail.trim().slice(-300) })), { status: 502 })
  }
  const envelope = parseAgyEnvelope(stdout)
  if (!envelope) throw Object.assign(new Error(tr('本机 Gemini App 没有返回结果')), { status: 502 })
  if ('status' in envelope && String(envelope.status).toUpperCase() !== 'SUCCESS') {
    throw Object.assign(new Error(agyErrorMessage(envelope.error) || tr('本机 Gemini App 调用失败：{detail}', { detail: String(envelope.error || envelope.status).slice(0, 300) })), { status: 502 })
  }
  // 优先取 structured_output（--json-schema 产物），其次兼容 response / result / text
  const payload = envelope.structured_output ?? envelope.response ?? envelope.result ?? envelope.text
  const text = payload && typeof payload === 'object'
    ? JSON.stringify(payload)
    : String(payload ?? '')
  if (!text.trim()) throw Object.assign(new Error(tr('本机 Gemini App 没有返回正文')), { status: 502 })
  return { text, usage: envelope.usage ?? null }
}
