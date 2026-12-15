// ChatCut 的本机 MCP 客户端：起一个 stdio 子进程，按 JSON-RPC 一行一条说话。
// 插件自己调，不经过会话，也不需要人盯着 ChatCut 窗口。
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** ChatCut Desktop 装的桥接脚本。 */
export const DEFAULT_BIN = join(homedir(), 'Library', 'Application Support', 'ChatCut', 'chatcut-mcp')

/** 成片要用的工具，少一个就说明 ChatCut 版本不对，早点报错。 */
export const REQUIRED_TOOLS = [
  'create_project', 'push_asset', 'edit_item', 'edit_track', 'edit_captions',
  'browse_library', 'export', 'track_progress', 'manage_timelines',
]

/** 从 tools/call 的 content 里抠出 JSON。ChatCut 会先给结果，再给几段提示文字。 */
export function payloadOf(result) {
  const texts = (result?.content ?? []).filter(row => row?.type === 'text' && typeof row.text === 'string').map(row => row.text)
  for (const text of texts) {
    try {
      return JSON.parse(text)
    } catch {}
  }
  return { text: texts.join('\n').trim() }
}

/** 从失败结果里优先取具体原因（常见于 push_asset 的 results[].error），别只报工具名。 */
export function chatcutFailureMessage(result, name = '调用') {
  const data = payloadOf(result)
  const rows = [
    ...(Array.isArray(data?.results) ? data.results : []),
    ...(Array.isArray(result?.structuredContent?.results) ? result.structuredContent.results : []),
  ]
  const nested = rows.find(row => row?.error)?.error
  const message = data?.error || nested || result?.structuredContent?.error || data?.text
  return String(message || `ChatCut 调用失败：${name}`)
}

export class ChatCutClient {
  /**
   * @param {{bin?: string, clientId?: string}} [options] - 桥接脚本路径和客户端标识。
   */
  constructor({ bin = process.env.CHATCUT_MCP_BIN || DEFAULT_BIN, clientId = 'deepseek_harness' } = {}) {
    this.bin = bin
    this.clientId = clientId
    this.proc = null
    this.buffer = ''
    this.pending = new Map()
    this.seq = 0
    this.tools = new Set()
    this.stderr = ''
    this.connecting = null
  }

  /** 连上并校验必需工具；重复调用只连一次。 */
  async connect() {
    if (this.tools.size) return this
    if (this.connecting) return this.connecting
    this.connecting = (async () => {
      this.proc = spawn(this.bin, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CHATCUT_MCP_CLIENT: this.clientId },
      })
      this.proc.stdout.setEncoding('utf8')
      this.proc.stdout.on('data', chunk => this.#onData(chunk))
      this.proc.stderr.setEncoding('utf8')
      this.proc.stderr.on('data', chunk => { this.stderr = `${this.stderr}${chunk}`.slice(-4000) })
      this.proc.on('exit', () => {
        const error = new Error(`ChatCut 连接断开了${this.stderr ? `：${this.stderr.trim().split('\n').at(-1)}` : ''}`)
        for (const entry of this.pending.values()) entry.reject(error)
        this.pending.clear()
        this.proc = null
        this.tools = new Set()
        this.connecting = null
      })
      await this.#rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'media-desk', version: '1.0.0' },
      }, 20_000)
      this.#write({ jsonrpc: '2.0', method: 'notifications/initialized' })
      const list = await this.#rpc('tools/list', {}, 20_000)
      this.tools = new Set((list?.tools ?? []).map(tool => tool.name))
      const missing = REQUIRED_TOOLS.filter(name => !this.tools.has(name))
      if (missing.length) throw new Error(`ChatCut 版本不支持这些工具：${missing.join(', ')}`)
      return this
    })()
    try {
      return await this.connecting
    } catch (err) {
      this.close()
      throw err
    }
  }

  /**
   * 调一个工具，返回解析后的结果。
   * @param {string} name - 工具名。
   * @param {object} args - 参数。
   * @param {{timeout?: number}} [options] - 超时毫秒。
   * @returns {Promise<object>} 工具结果。
   */
  async call(name, args = {}, { timeout = 120_000 } = {}) {
    await this.connect()
    const result = await this.#rpc('tools/call', { name, arguments: args }, timeout)
    if (result?.isError) {
      throw new Error(chatcutFailureMessage(result, name))
    }
    return payloadOf(result)
  }

  /** 关掉子进程。 */
  close() {
    if (this.proc) {
      try { this.proc.stdin.end() } catch {}
      try { this.proc.kill() } catch {}
    }
    this.proc = null
    this.tools = new Set()
    this.connecting = null
  }

  #write(message) {
    if (!this.proc?.stdin.writable) throw new Error('ChatCut 没连上')
    this.proc.stdin.write(`${JSON.stringify(message)}\n`)
  }

  #rpc(method, params, timeout) {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`ChatCut 超时（${method}，${Math.round(timeout / 1000)}s）`))
      }, timeout)
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value) },
        reject: error => { clearTimeout(timer); reject(error) },
      })
      try {
        this.#write({ jsonrpc: '2.0', id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err)
      }
    })
  }

  #onData(chunk) {
    this.buffer += chunk
    let index
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.id === undefined || message.id === null) continue
      const entry = this.pending.get(message.id)
      if (!entry) continue
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message || 'ChatCut 返回错误'))
      else entry.resolve(message.result)
    }
  }
}
