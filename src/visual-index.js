// 视觉镜头语义索引与智能匹配：
// 1) 对每条电影片源：切镜头 → 抽区间中点关键帧 → 调多模态视觉模型（默认自动复用智谱 glm-4v-flash，或自定义 settings.vision）
//    给每个镜头段打上「景别 / 人物主体 / 动作 / 情绪 / 一句话画面描述 + 重叠台词」结构化标签，缓存到 item.visualIndex（跨帖复用）。
// 2) 镜头语义匹配：把剪辑卡里的每个镜头需求，与素材的视觉索引表精准匹配，给出每一镜的 [start, end] 与是否保留电影原声，
//    并强制避免相邻镜头反复从 0.0s 重播同一画面。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { detectSceneCuts, extractFrame } from './scenes.js'
import { extractJson } from './ai.js'

/** 智谱开放平台自带免费的 glm-4v-flash 视觉模型，可直接复用 settings.image 里的密钥。 */
export const DEFAULT_ZHIPU_VISION_MODEL = 'glm-4v-flash'

/**
 * 解析当前可用的多模态视觉模型配置。
 * 优先级：显式 settings.vision > 自动复用 settings.image（智谱大模或 OpenAI 兼容接口）。
 * @param {object} settings - 工作台设置。
 * @returns {{ok: boolean, baseUrl: string, apiKey: string, model: string, reason?: string}}
 */
export function visionConfig(settings = {}) {
  const explicit = settings?.vision ?? {}
  if (explicit.baseUrl && explicit.apiKey && explicit.model) {
    return {
      ok: true,
      baseUrl: String(explicit.baseUrl).replace(/\/+$/, ''),
      apiKey: String(explicit.apiKey).trim(),
      model: String(explicit.model).trim(),
    }
  }
  const image = settings?.image ?? {}
  const baseUrl = String(image.baseUrl || '').trim().replace(/\/+$/, '')
  const apiKey = String(image.apiKey || '').trim()
  if (baseUrl && apiKey && /bigmodel\.cn/i.test(baseUrl)) {
    return {
      ok: true,
      baseUrl,
      apiKey,
      model: String(explicit.model || '').trim() || DEFAULT_ZHIPU_VISION_MODEL,
    }
  }
  if (baseUrl && apiKey && explicit.model) {
    return { ok: true, baseUrl, apiKey, model: String(explicit.model).trim() }
  }
  return { ok: false, baseUrl: '', apiKey: '', model: '', reason: '未配置多模态视觉模型（智谱生图密钥会自动启用 glm-4v-flash，或可在设置里配置 vision）' }
}

/** 找出和某段场景 [start, end] 重叠的逐字稿台词，帮助识别电影原声金句位。 */
export function overlappingDialogue(item, start, end) {
  const segs = item?.clip?.transcript?.segments ?? []
  if (!segs.length) return ''
  const hits = []
  for (const seg of segs) {
    const s = Number(seg?.start)
    const e = Number(seg?.end ?? s + 2)
    if (!Number.isFinite(s)) continue
    if (e > start - 0.5 && s < end + 0.5 && seg.text) {
      hits.push(String(seg.text).trim())
    }
  }
  return hits.join(' ').slice(0, 140)
}

/** 解析视觉模型返回的单帧描述（优先 JSON，纯中文文本也能稳妥接住）。 */
export function parseFrameDescription(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return { shotType: '', subjects: '', action: '', mood: '', desc: '' }
  try {
    const parsed = extractJson(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const shotType = String(parsed.shotType ?? parsed.shot ?? '').trim().slice(0, 16)
      const subjects = String(parsed.subjects ?? parsed.subject ?? '').trim().slice(0, 30)
      const action = String(parsed.action ?? '').trim().slice(0, 60)
      const mood = String(parsed.mood ?? '').trim().slice(0, 30)
      const desc = String(parsed.desc ?? parsed.description ?? '').trim().slice(0, 100)
        || [shotType, subjects, action, mood].filter(Boolean).join('，').slice(0, 100)
      return { shotType, subjects, action, mood, desc }
    }
  } catch {}
  const clean = raw.replace(/^```[a-z]*\s*/i, '').replace(/```$/i, '').replace(/\s+/g, ' ').trim().slice(0, 100)
  return { shotType: '', subjects: '', action: '', mood: '', desc: clean }
}

/**
 * 调多模态视觉模型给单张电影关键帧打语义标签。
 * @param {string} imagePath - 本地 jpg 文件路径。
 * @param {{config: object, movieHint?: string, timestamp?: number, fetchImpl?: typeof fetch}} options
 * @returns {Promise<{shotType: string, subjects: string, action: string, mood: string, desc: string}>}
 */
export async function describeFrame(imagePath, { config, movieHint = '', timestamp = 0, fetchImpl = fetch } = {}) {
  if (!config?.ok) return { shotType: '', subjects: '', action: '', mood: '', desc: '' }
  const buffer = await readFile(imagePath)
  const b64 = buffer.toString('base64')
  const hint = movieHint ? `这段素材来自《${movieHint}》（约 ${timestamp.toFixed(1)}s 处）。` : ''
  const prompt = `${hint}请分析这帧电影画面，只输出一个 JSON 对象，不要解释：
{"shotType":"景别（特写/近景/中景/远景/俯拍/空镜之一）","subjects":"画面核心人物或主体（10字内）","action":"正在发生的动作、表情或构图（20字内）","mood":"氛围情绪与色调（12字内）","desc":"一句话客观描述画面内容，方便剪辑师按口播配画面（35字内）"}`

  const body = {
    model: config.model,
    messages: [{
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        { type: 'text', text: prompt },
      ],
    }],
    max_tokens: 180,
    temperature: 0.2,
  }

  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      })
      if (!res.ok) {
        const errText = await res.text().catch(() => '')
        if (res.status === 429 && attempt === 0) {
          await new Promise(r => setTimeout(r, 1200))
          continue
        }
        throw new Error(`视觉模型请求失败（${res.status}）：${errText.slice(0, 120)}`)
      }
      const data = await res.json()
      const content = data?.choices?.[0]?.message?.content ?? ''
      return parseFrameDescription(content)
    } catch (err) {
      lastErr = err
      if (attempt === 0) await new Promise(r => setTimeout(r, 600))
    }
  }
  throw lastErr ?? new Error('视觉模型调用失败')
}

/**
 * 给一条视频素材建立完整的视觉镜头语义索引。
 * @param {{item: object, localFile: string, filesDir: string, settings?: object, onProgress?: (info: object) => void, describeImpl?: Function}} input
 * @returns {Promise<{version: number, at: string, model: string, duration: number, scenes: object[]}>}
 */
export async function indexVideoScenes({ item, localFile, filesDir, settings = {}, onProgress = () => {}, describeImpl = describeFrame }) {
  const { ranges, duration } = await detectSceneCuts(localFile, { threshold: 0.25, limit: 18, minGap: 2.2, maxScene: 14 })
  const short = String(item?.id || 'clip').replace(/[^\w-]/g, '').slice(-8)
  const movieHint = String(item?.alias || item?.title || '').slice(0, 40)
  const config = visionConfig(settings)

  // 先抽完所有区间中点关键帧
  const extracted = []
  for (const range of ranges) {
    const name = `vscene_${short}_${range.index}.jpg`
    const outPath = join(filesDir, name)
    const ok = await extractFrame(localFile, range.mid, outPath, { width: 420, quality: 4 })
    extracted.push({
      ...range,
      filePath: ok ? outPath : '',
      thumb: ok ? `media-desk/files/${name}` : '',
      dialogue: overlappingDialogue(item, range.start, range.end),
    })
  }

  // 2 路并发调多模态视觉模型打语义标签（限流友好，单帧失败不拖垮整条素材）
  const scenes = new Array(extracted.length)
  let done = 0
  let cursor = 0
  const workers = Array.from({ length: config.ok ? 2 : 1 }, async () => {
    while (cursor < extracted.length) {
      const idx = cursor++
      const row = extracted[idx]
      let meta = { shotType: '', subjects: '', action: '', mood: '', desc: '' }
      if (config.ok && row.filePath) {
        try {
          meta = await describeImpl(row.filePath, { config, movieHint, timestamp: row.mid })
        } catch {
          meta = { shotType: '', subjects: '', action: '', mood: '', desc: '' }
        }
      }
      scenes[idx] = {
        index: row.index,
        start: row.start,
        end: row.end,
        mid: row.mid,
        t: row.start, // 兼容旧 scenes 格式
        thumb: row.thumb,
        ...meta,
        ...(row.dialogue ? { dialogue: row.dialogue } : {}),
        at: new Date().toISOString(),
      }
      done += 1
      onProgress({ done, total: extracted.length, movie: movieHint })
    }
  })
  await Promise.all(workers)

  return {
    version: 1,
    at: new Date().toISOString(),
    model: config.ok ? config.model : 'cuts-only',
    duration,
    scenes,
  }
}

/** 判断一条素材的视觉索引是否已经可用（含语义描述且未过期）。 */
export function hasVisualIndex(item, { maxAgeMs = 30 * 24 * 3600 * 1000 } = {}) {
  const idx = item?.visualIndex
  if (!idx?.scenes?.length) return false
  if (idx.at && Date.now() - Date.parse(idx.at) > maxAgeMs) return false
  return idx.scenes.some(s => Boolean(s.desc || s.action || s.thumb))
}

/** 把中文字符串切成二元组集合，用于确定性兜底语义打分。 */
function bigrams(text) {
  const clean = String(text ?? '').toLowerCase().replace(/[^\p{Script=Han}a-z0-9]+/gu, '')
  const set = new Set()
  for (const run of clean.match(/[\p{Script=Han}]+|[a-z0-9]{2,}/gu) ?? []) {
    if (/^[a-z0-9]+$/.test(run)) {
      set.add(run)
    } else {
      for (let i = 0; i < run.length - 1; i += 1) set.add(run.slice(i, i + 2))
    }
  }
  return set
}

/**
 * 确定性兜底匹配：当模型不可用或漏配某个镜头时，用画面描述二元组匹配 + 强制轮换未用场景，
 * 绝不让所有镜头都退回 0.0s 原地鬼畜循环。
 * @param {object} plan - buildVideoPlan 的结果。
 * @param {object[]} items - 全部素材（带 visualIndex）。
 * @returns {Record<string, {start: number, end: number, sceneIndex: number, keepAudio: boolean, reason: string}>}
 */
export function fallbackMatchShots(plan, items = []) {
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const usedByItem = new Map()
  const picks = {}
  for (const segment of plan?.segments ?? []) {
    for (const shot of segment.shots ?? []) {
      const key = `${segment.no}-${shot.index}`
      const item = shot.materialItemId ? byId.get(shot.materialItemId) : null
      const scenes = item?.visualIndex?.scenes ?? []
      if (!scenes.length) continue
      const used = usedByItem.get(item.id) ?? new Set()
      const query = bigrams(`${shot.text ?? ''} ${shot.trigger ?? ''} ${segment.voice ?? ''}`)
      let best = null
      for (const scene of scenes) {
        const hay = bigrams(`${scene.shotType ?? ''} ${scene.subjects ?? ''} ${scene.action ?? ''} ${scene.mood ?? ''} ${scene.desc ?? ''} ${scene.dialogue ?? ''}`)
        let overlap = 0
        for (const g of query) if (hay.has(g)) overlap += 1
        // 未用过的镜头加分，避免连续镜头重复播同一个片段
        const freshBonus = used.has(scene.index) ? -1.5 : 0.8
        const score = overlap / Math.sqrt(Math.max(1, hay.size)) + freshBonus
        if (!best || score > best.score) best = { scene, score }
      }
      if (best) {
        used.add(best.scene.index)
        usedByItem.set(item.id, used)
        picks[key] = {
          start: best.scene.start,
          end: best.scene.end,
          sceneIndex: best.scene.index,
          keepAudio: Boolean(shot.keepAudio),
          reason: best.scene.desc || `场景 #${best.scene.index + 1}`,
        }
      }
    }
  }
  return picks
}

/**
 * 组装「镜头表 ↔ 视觉语义索引」精准匹配提示词：
 * 模型只选 sceneIndex，不手算毫秒，且被明确禁止相邻镜头重复选同一画面。
 * @param {{plan: object, items: object[], channelContext?: string}} input
 * @returns {{system: string, user: string}}
 */
export function matchShotsPrompts({ plan, items = [], channelContext = '' }) {
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const usedIds = new Set()
  const shotList = []
  for (const segment of plan?.segments ?? []) {
    for (const shot of segment.shots ?? []) {
      if (!shot.materialItemId) continue
      const item = byId.get(shot.materialItemId)
      if (!item?.visualIndex?.scenes?.length) continue
      usedIds.add(item.id)
      shotList.push({
        key: `${segment.no}-${shot.index}`,
        segmentTitle: segment.title,
        voice: String(segment.voice || '').slice(0, 140),
        trigger: shot.trigger || '',
        wantVisual: shot.text,
        wantEffect: shot.effect || '',
        wantAudio: Boolean(shot.keepAudio),
        itemId: item.id,
        material: item.alias || item.title,
      })
    }
  }

  const catalog = [...usedIds].map(id => {
    const item = byId.get(id)
    return {
      itemId: id,
      material: item.alias || item.title,
      duration: item.visualIndex.duration,
      scenes: item.visualIndex.scenes.map(s => ({
        sceneIndex: s.index,
        range: `${s.start}s-${s.end}s`,
        shotType: s.shotType,
        subjects: s.subjects,
        action: s.action,
        mood: s.mood,
        desc: s.desc,
        ...(s.dialogue ? { dialogue: s.dialogue } : {}),
      })),
    }
  })

  const system = `你是电影剪辑指导。你的任务是为剪辑卡里的每一个镜头，从对应电影素材的「视觉镜头语义索引」中挑出画面动作、情绪和景别最契合的那一幕（sceneIndex）。
核心原则：
1. 必须选真正演到目标动作/表情/景别的 sceneIndex，绝不要偷懒全选 sceneIndex: 0！
2. 同一条素材在相邻或连续镜头中，严禁重复挑选相同的 sceneIndex（除非该素材总共只有 1 个场景），应顺着情绪和叙事递进选不同景别或演进镜头。
3. 当镜头标注 wantAudio=true，或该场景恰好包含极具冲击力的电影原声名台词（dialogue 非空）且适合制造爆点时，设 keepAudio: true。
4. 只输出一个合法 JSON 对象，不要解释。`

  const user = `${channelContext ? `${channelContext}\n\n` : ''}<visual_catalog>
${JSON.stringify(catalog)}
</visual_catalog>
<shots_to_match>
${JSON.stringify(shotList)}
</shots_to_match>
请输出 JSON：
{
  "matches": [
    {
      "key": "1-0",
      "sceneIndex": 3,
      "keepAudio": false,
      "reason": "15字内说明为什么这幕最贴合口播和画面描述"
    }
  ]
}
必须覆盖 <shots_to_match> 里的每一条 key，sceneIndex 必须是该镜头对应 itemId 的 scenes 里真实存在的编号。`

  return { system, user, shotCount: shotList.length }
}

/**
 * 校验并归一化 LLM 返回的镜头匹配结果：补齐漏网镜头、防止越界、强制打散相邻重复。
 * @param {object} parsed - 模型返回的 JSON。
 * @param {object} plan - buildVideoPlan 的结果。
 * @param {object[]} items - 全部素材。
 * @returns {Record<string, {start: number, end: number, sceneIndex: number, keepAudio: boolean, reason: string}>}
 */
export function normalizeShotMatches(parsed, plan, items = []) {
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const rawMap = new Map()
  for (const row of Array.isArray(parsed?.matches) ? parsed.matches : []) {
    if (row && typeof row.key === 'string') rawMap.set(row.key.trim(), row)
  }

  const fallback = fallbackMatchShots(plan, items)
  const picks = {}
  const lastSceneByItem = new Map()

  for (const segment of plan?.segments ?? []) {
    for (const shot of segment.shots ?? []) {
      const key = `${segment.no}-${shot.index}`
      const item = shot.materialItemId ? byId.get(shot.materialItemId) : null
      const scenes = item?.visualIndex?.scenes ?? []
      if (!scenes.length) continue

      const row = rawMap.get(key)
      let picked = row ? scenes.find(s => s.index === Number(row.sceneIndex)) : null
      if (!picked && fallback[key]) {
        picked = scenes.find(s => s.index === fallback[key].sceneIndex) ?? scenes[0]
      }
      if (!picked) picked = scenes[0]

      // 防呆：若相邻镜头撞上同一 sceneIndex 且素材还有别的镜头，顺延切到下一幕
      const prevIdx = lastSceneByItem.get(item.id)
      if (prevIdx !== undefined && picked.index === prevIdx && scenes.length > 1) {
        const pos = scenes.findIndex(s => s.index === picked.index)
        picked = scenes[(pos + 1) % scenes.length]
      }
      lastSceneByItem.set(item.id, picked.index)

      picks[key] = {
        start: picked.start,
        end: picked.end,
        sceneIndex: picked.index,
        keepAudio: row ? Boolean(row.keepAudio) || Boolean(shot.keepAudio) : Boolean(shot.keepAudio),
        reason: String(row?.reason || picked.desc || `场景 #${picked.index + 1}`).trim().slice(0, 80),
      }
    }
  }
  return picks
}
