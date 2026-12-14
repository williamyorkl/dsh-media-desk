// Gemini 直连：模型按可用性换档、思考档收敛、配额错误翻成人话。
import assert from 'node:assert/strict'
import test from 'node:test'
import { geminiBody, geminiDraft, geminiErrorMessage, geminiModelOrder, geminiText, resetGeminiHealth } from '../src/gemini.js'

function reply(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    async json() { return body },
  }
}

function okReply(model, text = '{"blocks":[{"text":"写好了。","quotes":[]}]}') {
  return reply(200, {
    modelVersion: model,
    candidates: [{ content: { parts: [{ text }, { thoughtSignature: 'xx' }] } }],
    usageMetadata: { thoughtsTokenCount: 42 },
  })
}

test('Gemini 请求体：要求 JSON、思考档默认 max', () => {
  const body = geminiBody({ system: '你是编辑', user: '写初稿' })
  assert.equal(body.generationConfig.responseMimeType, 'application/json')
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'max')
  assert.equal(body.systemInstruction.parts[0].text, '你是编辑')
})

test('Gemini 响应取正文时跳过思考块', () => {
  assert.equal(geminiText({ candidates: [{ content: { parts: [{ text: 'a' }, { thoughtSignature: 's' }, { text: 'b' }] } }] }), 'ab')
})

test('模型顺序：点名的只试它，否则按强弱排', () => {
  resetGeminiHealth()
  assert.deepEqual(geminiModelOrder('gemini-3.8-flash'), ['gemini-3.8-flash'])
  const order = geminiModelOrder('')
  assert.equal(order[0], 'gemini-4-neon')
  assert.ok(order.includes('gemini-3.8-flash'))
})

test('Pro 没配额、次档过载时自动换到可用的一档', async () => {
  resetGeminiHealth()
  const calls = []
  const fetchImpl = async (url) => {
    const model = /models\/([^:]+):/.exec(url)[1]
    calls.push(model)
    if (model === 'gemini-4-neon' || model === 'gemini-3.1-pro-preview' || model === 'gemini-pro-latest') {
      return reply(429, { error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0' } })
    }
    if (model === 'gemini-3.8-flash') return reply(503, { error: { message: 'high demand' } })
    return okReply(model)
  }
  const out = await geminiDraft({ apiKey: 'k', user: '写初稿', fetchImpl })
  assert.equal(out.text, '{"blocks":[{"text":"写好了。","quotes":[]}]}')
  assert.equal(out.model, 'gemini-4-hydrogen')
  assert.deepEqual(calls, ['gemini-4-neon', 'gemini-3.1-pro-preview', 'gemini-pro-latest', 'gemini-3.8-flash', 'gemini-4-hydrogen'])
  // 失败的几档会记住，下一轮直接跳过
  const next = geminiModelOrder('')
  assert.equal(next[0], 'gemini-4-hydrogen')
  // 失败过的排到末尾，等 10 分钟后再试
  assert.ok(next.indexOf('gemini-4-neon') > next.indexOf('gemini-4-hydrogen'))
})

test('模型不认 max 思考档时，自动退 high 再试同一个模型', async () => {
  resetGeminiHealth()
  const levels = []
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body)
    const level = body.generationConfig.thinkingConfig.thinkingLevel
    levels.push(level)
    if (level === 'max') {
      return reply(400, { error: { message: 'Thinking level MAX is not supported for this model. Please retry with other thinking level.' } })
    }
    return okReply('gemini-4-neon')
  }
  const out = await geminiDraft({ apiKey: 'k', pinned: 'gemini-4-neon', user: 'x', fetchImpl })
  assert.equal(out.model, 'gemini-4-neon')
  assert.deepEqual(levels, ['max', 'high'])
})

test('过载的模型超时后换下一档，不把整次生成拖死', async () => {
  resetGeminiHealth()
  const calls = []
  const fetchImpl = (url, options) => {
    const model = /models\/([^:]+):/.exec(url)[1]
    calls.push(model)
    if (model === 'gemini-4-neon') {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    return Promise.resolve(okReply(model))
  }
  const out = await geminiDraft({ apiKey: 'k', user: 'x', fetchImpl, perModelTimeoutMs: 40 })
  assert.equal(out.model, 'gemini-3.1-pro-preview')
  assert.deepEqual(calls, ['gemini-4-neon', 'gemini-3.1-pro-preview'])
})

test('配额/权限错误翻成人话', () => {
  assert.match(geminiErrorMessage(429, 'limit: 0'), /配额/)
  assert.match(geminiErrorMessage(401, 'bad key'), /Key 无效/)
  assert.match(geminiErrorMessage(503, 'demand'), /过载/)
})
