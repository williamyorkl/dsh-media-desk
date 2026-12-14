// 本机 Gemini App 自带的 agy 命令行：用已登录的 Gemini 账号生成初稿。
// 这条路径不需要 API Key：终端里执行一次 `agy login` 之后，插件直接用
// `--effort max` + `--json-schema` 调它，输出的就是初稿要的 JSON。
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { tr } from './i18n.js'

const run = promisify(execFile)

// Gemini 桌面版和 Antigravity 都带这个二进制，装哪个都行
const AGY_CANDIDATES = [
  '/Applications/Gemini.app/Contents/Helpers/agy',
  '/Applications/Antigravity.app/Contents/Helpers/agy',
]

/**
 * 找本机的 agy 可执行文件；测试可以用环境变量指一个假的可执行文件。
 * @returns {string} 路径；没装就是空字符串。
 */
export function agyBinary() {
  const configured = String(process.env.DSH_MEDIA_DESK_AGY ?? '').trim()
  if (configured) return configured
  return AGY_CANDIDATES.find(path => existsSync(path)) ?? ''
}

let statusCache = { at: 0, signedIn: false, bin: '' }

/** 登录状态：`agy login --status` 退出码 0 就是已登录；结果缓存一分钟。 */
export async function agySignedIn(bin = agyBinary()) {
  if (!bin) return false
  const now = Date.now()
  if (statusCache.bin === bin && now - statusCache.at < 60_000) return statusCache.signedIn
  let signedIn = false
  try {
    await run(bin, ['login', '--status'], { timeout: 8_000, maxBuffer: 1 << 20 })
    signedIn = true
  } catch {}
  statusCache = { at: now, bin, signedIn }
  return signedIn
}

/** 登录状态变了（比如刚跑完 agy login）时主动丢缓存。 */
export function resetAgyStatusCache() {
  statusCache = { at: 0, signedIn: false, bin: '' }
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

/** 从 CLI 输出里取最后一条带 status 的 JSON（前面可能混着日志）。 */
export function parseAgyEnvelope(stdout) {
  const lines = String(stdout ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue
    try {
      const parsed = JSON.parse(lines[i])
      if (parsed && typeof parsed === 'object' && 'status' in parsed) return parsed
    } catch {}
  }
  return null
}

/** 把 CLI 的报错翻成人话：登录、超时、额度、其它。 */
export function agyErrorMessage(detail) {
  const text = String(detail ?? '')
  if (/Please sign in|Authentication required|authentication failed|not authenticated/i.test(text)) {
    return tr('本机 Gemini App 还没登录：先在终端运行一次 agy login，再点生成初稿')
  }
  if (/timed out|timeout|ETIMEDOUT|killed/i.test(text)) return tr('本机 Gemini App 这次没在时限内回话，请重试')
  if (/quota|exhausted|limit reached|429/i.test(text)) return tr('本机 Gemini App 的额度用完了，换一档模型或稍后再试')
  return ''
}

/**
 * 用本机 Gemini App 生成一段文本（初稿要 JSON，schema 由调用方给）。
 * @param {{system?: string, user: string, model?: string, effort?: string, timeoutMs?: number, schema?: object}} request - 请求。
 * @returns {Promise<{text: string, usage: object|null}>} 模型回复正文。
 */
export async function agyDraft({ system = '', user, model = '', effort = 'max', timeoutMs = 240_000, schema = draftJsonSchema() }) {
  const bin = agyBinary()
  if (!bin) throw Object.assign(new Error(tr('没找到 Gemini App 自带的命令行工具（agy）')), { status: 502 })
  if (!(await agySignedIn(bin))) {
    throw Object.assign(new Error(tr('本机 Gemini App 还没登录：先在终端运行一次 agy login，再点生成初稿')), { status: 502 })
  }
  // 放到临时目录里跑，别让 agent 去翻工作台的文件
  const cwd = join(tmpdir(), 'media-desk-agy')
  await mkdir(cwd, { recursive: true })
  const prompt = system ? `${system}\n\n${user}` : user
  let stdout = ''
  try {
    ({ stdout } = await run(bin, buildAgyArgs({ prompt, model, effort, schema }), { cwd, timeout: timeoutMs, maxBuffer: 16 << 20 }))
  } catch (err) {
    const detail = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`
    const friendly = agyErrorMessage(detail)
    throw Object.assign(new Error(friendly || tr('本机 Gemini App 调用失败：{detail}', { detail: detail.trim().slice(-300) })), { status: 502 })
  }
  const envelope = parseAgyEnvelope(stdout)
  if (!envelope) throw Object.assign(new Error(tr('本机 Gemini App 没有返回结果')), { status: 502 })
  if (String(envelope.status).toUpperCase() !== 'SUCCESS') {
    throw Object.assign(new Error(agyErrorMessage(envelope.error) || tr('本机 Gemini App 调用失败：{detail}', { detail: String(envelope.error || envelope.status).slice(0, 300) })), { status: 502 })
  }
  // response 可能是字符串（里面包着 JSON），也可能已经是对象
  const text = envelope.response && typeof envelope.response === 'object'
    ? JSON.stringify(envelope.response)
    : String(envelope.response ?? '')
  if (!text.trim()) throw Object.assign(new Error(tr('本机 Gemini App 没有返回正文')), { status: 502 })
  return { text, usage: envelope.usage ?? null }
}
