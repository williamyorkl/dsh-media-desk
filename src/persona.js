// 频道宪法 / 人设卡：挂在项目（频道）上，全链路注入写稿审校、口播、剪辑卡生成与镜头匹配。
// 解决「AI 不知道频道定位、不敢删偏题段落、写稿不顾视觉片源」的根因。
import { activeStyle, styleToVoice } from './style.js'

/** 电影哲思频道的一键预设，用户可以在项目页随时改写。 */
export const FILM_PHILOSOPHY_PRESET = {
  positioning: '通过经典电影片段联想日常生活与职场中的哲学思考，以电影剪辑画面驱动观点表达。',
  rules: '全片论据必须由电影名场面承载；凡是缺乏对应电影画面、纯现实地理/泛泛举例的段落（如单纯列举现实地名或抽象说教），应果断删减或替换为强视觉反差的电影意象（如《沙丘》海洋星与沙漠星的体感对照）。',
  rhythm: '前 3 秒用强冲突/痛点钩子切入；中段按「痛点 → 电影名场面拆解 → 升维洞察」推进；每篇预留 1–2 处 1–2 秒电影原声名台词气口做情绪爆点；结尾用高燃意象收束升维。',
  visual: '9:16 竖屏居中保留宽银幕电影感（横屏电影切片不暴力裁脸）；每 3–5 秒切换镜头保持呼吸感；按情绪曲线分段切换 BGM；核心金句与【高亮词】暖黄强调。',
  avoid: '不做无画面支撑的纯说教；不插入没有片源的现实风景航拍；同一电影镜头不从头重复循环播放；不堆砌空洞套话。',
}

const LIMITS = {
  positioning: 400,
  rules: 800,
  rhythm: 600,
  visual: 600,
  avoid: 500,
}

/** 规范化频道人设对象：空字段统一为 ''，超长截断；全是空时返回 null。 */
export function normalizePersona(raw) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  let any = false
  for (const [key, max] of Object.entries(LIMITS)) {
    const text = typeof raw[key] === 'string' ? raw[key].trim().slice(0, max) : ''
    out[key] = text
    if (text) any = true
  }
  return any ? out : null
}

/** 判断项目是否已经配置了有效的人设。 */
export function hasPersona(project) {
  return Boolean(normalizePersona(project?.persona) || String(project?.note ?? '').trim())
}

/** 找到帖子所属的频道（项目）。 */
export function projectOf(state, post) {
  if (!post?.projectId) return null
  return (state?.projects ?? []).find(row => row.id === post.projectId) ?? null
}

/** 把项目人设格式化成可直接拼进提示词的文本段。 */
export function personaText(project) {
  const persona = normalizePersona(project?.persona)
  const lines = []
  if (project?.name) lines.push(`频道名称：${project.name}`)
  if (persona) {
    if (persona.positioning) lines.push(`频道定位：${persona.positioning}`)
    if (persona.rules) lines.push(`选材与剪裁边界：${persona.rules}`)
    if (persona.rhythm) lines.push(`叙事与爆点节奏：${persona.rhythm}`)
    if (persona.visual) lines.push(`视听与画面规范：${persona.visual}`)
    if (persona.avoid) lines.push(`禁忌与红线：${persona.avoid}`)
  } else if (project?.note) {
    lines.push(`频道说明：${String(project.note).trim()}`)
  }
  return lines.join('\n')
}

/** 汇总这篇帖子关联的片源 + 库里带别名的电影片源，供写稿与剪辑卡参考。 */
export function footageBriefList(state, post) {
  const items = state?.items ?? []
  const byId = new Map(items.map(item => [item.id, item]))
  const picked = []
  const seen = new Set()
  for (const id of post?.footageIds ?? []) {
    const item = byId.get(id)
    if (item && !seen.has(item.id)) {
      seen.add(item.id)
      picked.push(item)
    }
  }
  // 把库里已经起过别名（如 沙丘_岳医生背叛）的视频也带上，避免 AI 重复搜已经下载过的素材
  for (const item of items) {
    if (seen.has(item.id)) continue
    if (!item?.clip?.video?.src && item?.kind !== 'video') continue
    if (!item.alias && !(item.pools ?? []).includes('footage')) continue
    seen.add(item.id)
    picked.push(item)
  }
  return picked.slice(0, 24).map(item => ({
    id: item.id,
    alias: item.alias || '',
    title: String(item.title || item.clip?.title || '').slice(0, 60),
    durSec: item.clip?.video?.dur ? Math.round(item.clip.video.dur / 1000) : null,
    indexedScenes: item.visualIndex?.scenes?.length ?? 0,
  }))
}

/**
 * 组装「频道宪法 + 全局规则 + 文风 + 可用片源」上下文块。
 * 所有写稿、润色、口播、剪辑卡提示词都统一调用它，保证人设全链路一致。
 * @param {object} state - 工作台完整状态。
 * @param {object|null} post - 当前帖子。
 * @param {{includeFootage?: boolean, includeStyle?: boolean}} [options]
 * @returns {string} 提示词上下文块（空串表示未配置任何频道设定）。
 */
export function channelContextBlock(state, post, { includeFootage = true, includeStyle = true } = {}) {
  const sections = []
  const project = projectOf(state, post)
  const pText = personaText(project)
  if (pText) sections.push(`<channel_persona>\n${pText}\n</channel_persona>`)

  const rules = (state?.skills ?? [])
    .filter(s => s && (s.status === 'active' || s.status === 'exported') && s.rule)
    .map(s => `- ${s.name}：${s.rule}`)
    .join('\n')
  if (rules) sections.push(`<channel_rules>\n${rules}\n</channel_rules>`)

  // 当项目本身已经配置了强人设时，只在未冲突的前提下把全局文风作为辅助语感参考
  if (includeStyle) {
    const style = activeStyle(state)
    const voice = styleToVoice(style)
    if (voice) {
      const hint = pText ? '（以下全局文风仅作口语节奏参考，若与 <channel_persona> 冲突，一律以 <channel_persona> 为准）\n' : ''
      sections.push(`<style_reference>\n${hint}${voice}\n</style_reference>`)
    }
  }

  if (includeFootage) {
    const footage = footageBriefList(state, post)
    if (footage.length) {
      const rows = footage.map(row => `- ${row.alias ? `《${row.alias}》` : row.title}${row.alias ? `（${row.title}）` : ''}${row.durSec ? ` · ${row.durSec}s` : ''}${row.indexedScenes ? ` · 已视觉索引 ${row.indexedScenes} 镜` : ''}`)
      sections.push(`<available_footage>\n${rows.join('\n')}\n</available_footage>`)
    }
  }

  return sections.join('\n\n')
}
