// Google Gemini API 直连（AI Studio Key）。初稿优先走这里：
// 模型按「越强越靠前」试，Pro 档没配额就退到下一档，并把这次真正用上的模型记下来。
// 思考档直接发 thinkingLevel: max（实测 Gemini 3.x/4 都收这个值，不支持的会退 high）。
import { tr } from './i18n.js'

export const DEFAULT_GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'

// 初稿模型的尝试顺序：Pro 档 > 最新 Flash > Gemini 4 的便宜档。
// 免费额度里 Pro 是 limit 0，Hydrogen 又经常过载（一次两三分钟），所以 Flash 排在它前面。
export const GEMINI_DRAFT_MODELS = [
  'gemini-4-neon',
  'gemini-3.1-pro-preview',
  'gemini-pro-latest',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
]

// 某个模型这次不行（没配额/已下线/过载）就先记 10 分钟，别每次生成都白试一遍
const MODEL_TTL = 10 * 60_000
const modelHealth = new Map()

/** 测试用：清掉模型可用性缓存。 */
export function resetGeminiHealth() {
  modelHealth.clear()
}

function healthy(model) {
  const row = modelHealth.get(model)
  if (!row) return true
  if (Date.now() - row.at > MODEL_TTL) {
    modelHealth.delete(model)
    return true
  }
  return row.ok
}

/**
 * 按偏好顺序挑出这一轮要试的模型：设置里点名的只试它，否则把健康的按顺序排。
 * @param {string} pinned - 设置里点名的模型 id；空表示自动。
 * @returns {string[]} 依次要试的模型。
 */
export function geminiModelOrder(pinned = '') {
  if (pinned) return [pinned]
  const healthyOnes = GEMINI_DRAFT_MODELS.filter(healthy)
  const rest = GEMINI_DRAFT_MODELS.filter(model => !healthyOnes.includes(model))
  return [...healthyOnes, ...rest]
}

/** 拼 generateContent 地址。 */
export function geminiUrl(baseUrl, model) {
  const base = String(baseUrl || DEFAULT_GEMINI_BASE).replace(/\/+$/, '')
  return `${base}/models/${encodeURIComponent(model)}:generateContent`
}

/** 初稿请求体：system + user 一段话，要求 JSON，思考开到 max。 */
export function geminiBody({ system = '', user, thinking = 'max', maxTokens = 16_384 }) {
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      maxOutputTokens: maxTokens,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: thinking || 'max' },
    },
  }
}

/** 从 Gemini 响应里取正文（thoughtSignature 之类的块不算）。 */
export function geminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts ?? []
  return parts.map(part => (typeof part?.text === 'string' ? part.text : '')).join('')
}

/** 把 Gemini 的错误翻成人话：没配额、模型下线、过载、Key 无效。 */
export function geminiErrorMessage(status, message) {
  const text = String(message || '')
  if (status === 429) return tr('这个 Gemini Key 没有这一档模型的配额（免费额度里 Pro 是 0）：{detail}', { detail: text.slice(0, 160) })
  if (status === 404) return tr('Gemini 模型不可用：{detail}', { detail: text.slice(0, 160) })
  if (status === 503) return tr('Gemini 这一档现在过载，稍后再试：{detail}', { detail: text.slice(0, 160) })
  if (status === 401 || status === 403) return tr('Gemini Key 无效或没有权限：{detail}', { detail: text.slice(0, 160) })
  return tr('Gemini 调用失败（{status}）：{detail}', { status, detail: text.slice(0, 200) })
}

/**
 * 调一次 Gemini，按可用性自动换档。
 * @param {{apiKey: string, baseUrl?: string, pinned?: string, system?: string, user: string, thinking?: string, maxTokens?: number, signal?: AbortSignal, fetchImpl?: typeof fetch}} request - 请求。
 * @returns {Promise<{text: string, model: string, usage: object|null}>} 正文和真正生效的模型。
 */
export async function geminiDraft({ apiKey, baseUrl = DEFAULT_GEMINI_BASE, pinned = '', system = '', user, thinking = 'max', maxTokens = 16_384, signal, fetchImpl, perModelTimeoutMs = 150_000 }) {
  const key = String(apiKey || '').trim()
  if (!key) throw Object.assign(new Error(tr('还没填 Gemini API Key')), { status: 400 })
  const doFetch = fetchImpl ?? fetch
  let lastError = null
  for (const model of geminiModelOrder(pinned)) {
    let payload = geminiBody({ system, user, thinking, maxTokens })
    // 单个模型最多等 perModelTimeoutMs：过载的模型不能把整次生成的预算吃掉
    const gate = AbortSignal.timeout(perModelTimeoutMs)
    const attemptSignal = signal ? AbortSignal.any([signal, gate]) : gate
    let response
    try {
      response = await doFetch(geminiUrl(baseUrl, model), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload),
        signal: attemptSignal,
      })
    } catch (err) {
      if (gate.aborted) {
        modelHealth.set(model, { ok: false, at: Date.now() })
        lastError = tr('Gemini 这一档 {n} 秒没回话，换下一档', { n: Math.round(perModelTimeoutMs / 1000) })
        continue
      }
      throw Object.assign(new Error(tr('连不上 Gemini：{detail}', { detail: err.message })), { status: 502 })
    }
    let data = null
    try {
      data = await response.json()
    } catch {}
    if (response.ok) {
      const text = geminiText(data)
      if (!text.trim()) {
        modelHealth.set(model, { ok: false, at: Date.now() })
        lastError = tr('Gemini 没有返回正文')
        continue
      }
      modelHealth.set(model, { ok: true, at: Date.now() })
      return { text, model: data?.modelVersion || model, usage: data?.usageMetadata ?? null }
    }
    const status = response.status
    const message = data?.error?.message || response.statusText || ''
    // 思考档这档不认：退回 high 再试同一个模型一次
    if (status === 400 && /thinking level/i.test(message) && thinking !== 'high') {
      payload = geminiBody({ system, user, thinking: 'high', maxTokens })
      try {
        const retry = await doFetch(geminiUrl(baseUrl, model), {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(perModelTimeoutMs),
        })
        const retryData = await retry.json().catch(() => null)
        if (retry.ok) {
          const text = geminiText(retryData)
          if (text.trim()) {
            modelHealth.set(model, { ok: true, at: Date.now() })
            return { text, model: retryData?.modelVersion || model, usage: retryData?.usageMetadata ?? null }
          }
        }
      } catch {}
    }
    // 没配额 / 已下线 / 过载：换下一档
    if ([404, 429, 503].includes(status)) {
      modelHealth.set(model, { ok: false, at: Date.now() })
      lastError = geminiErrorMessage(status, message)
      continue
    }
    throw Object.assign(new Error(geminiErrorMessage(status, message)), { status: 502 })
  }
  throw Object.assign(new Error(lastError || tr('Gemini 这一轮没有可用的模型')), { status: 502 })
}
