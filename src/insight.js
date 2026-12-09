// 灵感分析：把收集到的原帖变成「能写什么」，并按自定义标签归类。
// 标签分两类：社交平台自带的（话题/hashtag）和用户自建的大类（customTags）。
import { newId } from './ops.js'
import { sourcesForPrompt } from './research.js'

/** 首次使用时写入的默认自定义标签；用户可以再加。 */
export const SEED_TAGS = [
  { name: '中世纪/龙', hint: '龙、中世纪、神话、骑士、哥特、奇幻' },
  { name: '产品体验', hint: '手机、数码、工业设计、苹果、交互细节、开箱' },
  { name: '哲学思考', hint: '劳动、意义、意识、存在、社会观察、观念' },
  { name: '内容方法', hint: '写作、分镜、剪辑、叙事结构、选题方法' },
  { name: '7号密室', hint: '与「7号密室」小红书账号的选题方向相关' },
]

export function ensureCustomTags(draft) {
  if (Array.isArray(draft.customTags) && draft.customTags.length) return false
  draft.customTags = SEED_TAGS.map(row => ({ id: newId('ct'), name: row.name, hint: row.hint, createdAt: new Date().toISOString() }))
  return true
}

/** 社交标签：剪藏时抓到的优先，没有就从正文里捞 #话题。 */
export function socialTagsOf(item) {
  const clip = item?.clip ?? {}
  if (Array.isArray(clip.socialTags) && clip.socialTags.length) return clip.socialTags.slice(0, 10)
  const text = String(clip.text || item?.body || '')
  const tags = []
  for (const match of text.matchAll(/#([^#\s\[\]]+)(?:\[话题\])?/g)) {
    const name = match[1].trim()
    if (name && !tags.includes(name)) tags.push(name)
    if (tags.length >= 10) break
  }
  return tags
}

const byName = (tags, name) => tags.find(tag => tag.name === name || tag.name.toLowerCase() === String(name).toLowerCase())

/** 模型返回的标签名映射成 id；只认用户已经建好的标签，不擅自新增。 */
export function normalizeInsight(parsed, state, item) {
  const tags = state.customTags ?? []
  const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const ids = []
  for (const name of Array.isArray(parsed?.tags) ? parsed.tags : []) {
    const tag = byName(tags, name)
    if (tag && !ids.includes(tag.id)) ids.push(tag.id)
  }
  const ideas = (Array.isArray(parsed?.ideas) ? parsed.ideas : [])
    .map(row => ({ title: text(row?.title, 60), hook: text(row?.hook, 120) }))
    .filter(row => row.title)
    .slice(0, 4)
  const viewpoints = (Array.isArray(parsed?.viewpoints) ? parsed.viewpoints : [])
    .map(row => ({ point: text(row?.point, 90), why: text(row?.why, 240) }))
    .filter(row => row.point)
    .slice(0, 3)
  const knowledge = (Array.isArray(parsed?.knowledge) ? parsed.knowledge : [])
    .map(row => ({ title: text(row?.title, 90), detail: text(row?.detail, 320), source: Number(row?.source) || null }))
    .filter(row => row.title)
    .slice(0, 20)
  return { core: text(parsed?.core, 300), viewpoints, knowledge, tagIds: ids, ideas }
}

/** 模型不可用时的兜底：拿标签提示词做关键词匹配。 */
export function fallbackInsight(state, item) {
  const text = `${item.title ?? ''} ${item.clip?.text ?? ''} ${item.body ?? ''} ${socialTagsOf(item).join(' ')}`.toLowerCase()
  const ids = []
  for (const tag of state.customTags ?? []) {
    const words = String(tag.hint ?? '').split(/[、,，\s]+/).filter(Boolean)
    if (words.some(word => text.includes(word.toLowerCase()))) ids.push(tag.id)
  }
  return { core: '', viewpoints: [], knowledge: [], tagIds: ids, ideas: [] }
}

export function analyzePrompts(item, state, limit = 5, sources = []) {
  const tags = (state.customTags ?? []).map(tag => ({ name: tag.name, hint: tag.hint }))
  const others = state.items
    .filter(row => row.id !== item.id)
    .slice(-40)
    .map(row => ({ id: row.id, title: row.title, tags: (row.tags ?? []).slice(0, 4) }))
  const system = `你是选题助手。用户收集了一条原始素材（帖子/视频），要把它拆成可复用的灵感。
先找这条素材最吸引人的观点，再从观点扩散成一组相关知识面——用户拿它来查漏补缺。
只输出一个 JSON 对象：
{"core":"这条内容的核心价值，一到两句","viewpoints":[{"point":"最吸引人的观点（原文观点，不要改写成立场）","why":"为什么这个观点吸引人（人性/文化/认知上的钩子）"}],"knowledge":[{"title":"相关知识点的标题","detail":"两三句说清这个点是什么、和观点的关系","source":<webSources 里的编号，没有可引用的就不填>}],"tags":["从给定自定义标签里选 1-3 个，名字必须完全一致"],"ideas":[{"title":"据此可以做的新选题","hook":"具体切入角度，40 字内"}]}
规则：
- viewpoints 1-3 条，必须是素材里真实出现的观点或论断
- knowledge 恰好 ${limit} 条：从一个点扩散成面，优先同题材的具体故事/人物/事件/概念，
  每条都能让人顺着去查证或延伸；不要空话，不要重复 viewpoints
- knowledge 的 source 只能填 <webSources> 里真实存在的编号；宁可留空也不要编造来源
- 如果 <webSources> 里有论坛、百科、媒体的具体说法，优先把它们吸收进 knowledge，
  并在 detail 里点出该说法的出处性质（论坛讨论/百科条目/媒体报道）
- tags 只能从给定标签名里选，选不出就返回空数组
- ideas 最多 4 条，要具体、和这条素材强相关
- core 不要复述标题，说清楚「这条素材的价值在哪」`
  const transcript = item.clip?.transcript?.text || item.clip?.ocr?.text || ''
  const user = `<material>${JSON.stringify({
    title: item.title,
    text: (transcript || item.clip?.text || item.body || '').slice(0, 6000),
    ...(transcript ? { textSource: '视频逐字稿', duration: item.clip?.transcript?.segments?.at(-1)?.end ?? null } : {}),
    socialTags: socialTagsOf(item),
  })}</material>
<customTags>${JSON.stringify(tags)}</customTags>
<knowledgeLimit>${limit}</knowledgeLimit>
<webSources>${JSON.stringify(sourcesForPrompt(sources))}</webSources>
<candidates>${JSON.stringify(others)}</candidates>`
  return { system, user }
}
