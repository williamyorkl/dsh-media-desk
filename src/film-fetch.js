// 确认视频稿后的自动化物料管道：
// 1) 根据作者 Review 确认的核心视频稿 + 频道人设，生成规范剪辑执行卡 + 电影切片检索清单（filmSpecs）
// 2) 自动比对现有素材库（含 idea 池里已剪藏的电影），缺失的用 yt-dlp 检索 YouTube 电影原片并下载入库
// 3) 统一落入 footage 池并关联进 post.footageIds，为下一步「视觉镜头语义索引」准备就绪
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { channelContextBlock, footageBriefList } from './persona.js'
import { mediaEnv } from './scenes.js'

const run = promisify(execFile)

/**
 * 组装「核心视频稿 → 规范剪辑卡 + 电影搜片清单」的提示词。
 * @param {{state: object, post: object}} input
 * @returns {{system: string, user: string}}
 */
export function cardGenPrompts({ state, post }) {
  const channelCtx = channelContextBlock(state, post, { includeFootage: true, includeStyle: true })
  const existing = footageBriefList(state, post)

  const system = `你是电影哲思频道的执行导演与剪辑指导。
作者已经 Review 并确认了核心视频稿。你的任务是把这篇确认好的视频稿，拆解成：
1) 一张严格符合解析格式的「剪辑执行卡（card）」；
2) 一份可直接用于自动搜片下载的电影素材清单（filmSpecs）。

硬性规则（必须全部遵守）：
- 「- 口播：」必须一字不差地照抄 <confirmed_draft> 里的原文段落，覆盖从头到尾的每一句话，不要删改或编造口播文字！
- 每个片段的「- 画面：」必须拆成 2–4 个具体镜头（用分号「；」分隔，配合「念到“原文原词”时」作为切镜触发点），保证每 3–5 秒换一次景别/画面，绝不长时间停滞。
- 每一个镜头都必须绑定到《片名_具体名场面》形式的电影切片素材（严禁写出「航拍空镜」「热带雨林」「城市夜景」这类没有对应《电影素材名》的画面——如果库里没有，就给它指定一个极具画面隐喻的经典电影片段放进 filmSpecs 里自动下载！）。
- 优先复用 <available_footage> 里已经存在的 《alias》，名字保持一字不差。
- 全片设计 1–2 处情绪最炸裂的「电影原声气口」，在对应镜头里标上 [原声]（例如《教父_只是生意》泰西欧说“只是生意”那 1.5 秒），并标出关键转场音效（Boom / Whoosh / 鼓点）和【暖黄高亮词】。
- 全局设定里的「BGM 情绪曲线」必须按片段编号分段覆盖全片（3–4 段递进情绪），严禁只写一段。
- 只输出一个合法 JSON 对象，不要输出 Markdown 代码块之外的任何说明。`

  const user = `${channelCtx ? `${channelCtx}\n\n` : ''}<post_title>${String(post?.title || '').slice(0, 120)}</post_title>
<confirmed_draft>
${String(post?.draft || '').slice(0, 14000)}
</confirmed_draft>
${existing.length ? `<existing_aliases>${JSON.stringify(existing.map(r => r.alias || r.title))}</existing_aliases>\n` : ''}请输出 JSON：
{
  "card": "完整的剪辑执行卡文本（严格使用下方格式）",
  "filmSpecs": [
    {
      "alias": "片名_具体名场面（与 card 中《》内完全一致）",
      "movie": "电影中文名",
      "scene": "这个片段需要包含的具体视觉画面与动作",
      "queryEn": "英文 YouTube 精确搜索词，如 The Godfather Vito funeral Tessio betrayal scene 4K",
      "queryZh": "中文备选搜索词",
      "tags": ["关键词1", "关键词2", "关键词3"]
    }
  ]
}

card 的严格格式模板：
# 【剪辑卡】标题

一、全局剪辑设定
- 视频风格：电影感认知解说 / 深度口播
- 画幅设置：9:16 竖屏（电影切片居中保留宽银幕电影感，上下留电影黑边）
- 剪辑节奏：每 3-5 秒切换景别或镜头，金句处留气口
- 字幕规范：白色无衬线，【高亮词】暖黄放大强调
- BGM 情绪曲线：
  1. [片段 01-02]：低沉悬疑大提琴（压抑、冲突）
  2. [片段 03-05]：脉冲宽广氛围音（抽离、视野打开）
  3. [片段 06-07]：空灵管风琴空间感配乐（时空升维、冷静）
  4. [片段 08-09]：史诗交响高燃鼓点（借势爆发、升维收尾）

---

二、逐段口播与画面切片对应表

[片段 01｜开篇钩子]
- 口播：照抄正文第一段原文……
- 画面：使用《教父_葬礼搭肩与眼神》——葬礼上泰西欧笑着搭肩寒暄；念到“具体原词”时，硬切迈克尔眼神骤冷特写，快闪 0.5 秒。
- 字幕/音效：高亮【关键词】；切镜头处加低频撞击音效（Boom）。

……（覆盖全篇所有段落，建议 6–10 个片段，整篇用 4–8 条核心电影切片承载，不要为了每句换一部不相关的电影）`

  return { system, user }
}

/** 规范化电影搜片清单，并补齐剪辑卡里出现但 filmSpecs 漏写的《素材名》。 */
export function normalizeFilmSpecs(rawSpecs = [], cardRefs = []) {
  const byAlias = new Map()
  for (const row of Array.isArray(rawSpecs) ? rawSpecs : []) {
    if (!row || typeof row !== 'object') continue
    const alias = String(row.alias || '').trim().replace(/[《》]/g, '').slice(0, 60)
    if (!alias) continue
    const movie = String(row.movie || alias.split('_')[0] || '').trim().slice(0, 40)
    const scene = String(row.scene || alias.split('_').slice(1).join(' ') || '').trim().slice(0, 120)
    const queryEn = String(row.queryEn || '').trim().slice(0, 120)
    const queryZh = String(row.queryZh || `${movie} ${scene} 电影片段`).trim().slice(0, 120)
    const tags = (Array.isArray(row.tags) ? row.tags : []).map(t => String(t).trim()).filter(Boolean).slice(0, 8)
    byAlias.set(alias, { alias, movie, scene, queryEn, queryZh, tags })
  }
  for (const ref of cardRefs ?? []) {
    const alias = String(typeof ref === 'string' ? ref : ref?.title || '').trim().replace(/[《》]/g, '')
    if (!alias || byAlias.has(alias)) continue
    const [movie, ...rest] = alias.split('_')
    const scene = rest.join(' ')
    byAlias.set(alias, {
      alias,
      movie: movie || alias,
      scene,
      queryEn: '',
      queryZh: `${movie} ${scene} 电影片段`.trim(),
      tags: [movie, ...rest].filter(Boolean),
    })
  }
  return [...byAlias.values()]
}

/**
 * 在已有素材库里找对应的视频条目：精确 alias > 去掉下划线的同片名 > 标题包含。
 * 只返回带视频（或 kind === 'video'）的条目。
 */
export function findExistingFilmItem(items = [], spec) {
  const alias = String(typeof spec === 'string' ? spec : spec?.alias || '').trim()
  if (!alias) return null
  const videos = (items ?? []).filter(item => item && (item.clip?.video?.src || item.kind === 'video'))
  const exact = videos.find(item => String(item.alias || '').trim() === alias)
  if (exact) return exact
  const lower = alias.toLowerCase()
  const norm = s => String(s || '').toLowerCase().replace(/[\s_\-·《》]+/g, '')
  const targetNorm = norm(alias)
  const fuzzyAlias = videos.find(item => item.alias && (norm(item.alias) === targetNorm || item.alias.toLowerCase() === lower))
  if (fuzzyAlias) return fuzzyAlias
  // 用英文/中文搜词里的核心词核对已有标题（仅当至少命中电影名 + 场景词时才算，避免把同电影不同场景混在一起）
  const parts = alias.split('_').map(s => s.trim()).filter(Boolean)
  if (parts.length === 1) {
    return videos.find(item => String(item.title || '').includes(alias) || String(item.clip?.title || '').includes(alias)) ?? null
  }
  return null
}

const BAD_TITLE_RE = /\b(reaction|reacts|explained|review|breakdown|analysis|essay|podcast|ranking|top\s*\d+|full\s*movie|audiobook|soundtrack|ost|behind\s*the\s*scenes|interview|bloopers|pitch\s*meeting|honest\s*trailers|shorts?|tiktok|edit|amv|gmv|tribute)\b|解说|影评|深度解析|一口气看完|几分钟看完|幕后|采访|原声带|纯音乐/i
const GOOD_TITLE_RE = /\b(scene|clip|movieclips|4k|hdr|hd|1080p|imax|official\s*clip|moment)\b|名场面|片段|原声/i

/**
 * 给 YouTube 候选视频打分：偏好 25s–480s 的高清原片场景切片，过滤解说/混剪/反应/整部电影。
 * @param {object} entry - yt-dlp flat-playlist 条目。
 * @param {{alias?: string, movie?: string, scene?: string, queryEn?: string, queryZh?: string}} [spec]
 * @returns {number} 分数（越高越适合直接剪辑）。
 */
export function scoreYoutubeCandidate(entry, spec = {}) {
  if (!entry || !entry.id) return -999
  const title = String(entry.title || '')
  const dur = Number(entry.duration) || 0
  let score = 0

  // 时长区间：电影单场切片通常在 40 秒到 7 分钟之间
  if (dur >= 45 && dur <= 360) score += 30
  else if (dur >= 25 && dur <= 540) score += 18
  else if (dur > 540 && dur <= 900) score += 4
  else if (dur > 900) score -= 35 // 太长多半是全片/长解说
  else if (dur > 0 && dur < 20) score -= 20 // 太短多半是卡点短视频/表情包

  if (GOOD_TITLE_RE.test(title)) score += 18
  if (BAD_TITLE_RE.test(title)) score -= 40
  if (/\b4k\b|\bhdr\b|\b1080p\b|\bimax\b/i.test(title)) score += 10
  if (/movieclips|clipzone|boxoffice|flashback\s*fm|scene\s*city/i.test(String(entry.channel || entry.uploader || title))) score += 12

  // 关键词贴合度
  const lower = title.toLowerCase()
  const tokens = String(`${spec.queryEn || ''} ${spec.movie || ''} ${spec.scene || ''}`)
    .toLowerCase()
    .split(/[\s_\-·,，。/|]+/)
    .filter(w => w.length >= 2 && !['scene', 'clip', '4k', 'hd', 'movie', 'the', 'and', 'of', 'in', 'to', '片段', '电影'].includes(w))
  let hits = 0
  for (const tok of new Set(tokens)) {
    if (lower.includes(tok)) hits += 1
  }
  score += Math.min(24, hits * 6)

  // 有一定播放量更靠谱（避开冷门二次搬运/翻拍）
  const views = Number(entry.view_count) || 0
  if (views >= 100_000) score += 8
  else if (views >= 10_000) score += 4

  return score
}

/**
 * 用 yt-dlp 在 YouTube 上检索电影切片候选并按质量排序。
 * @param {string} query - 搜索词（优先英文，命中率远高于中文）。
 * @param {{cookiesFile?: string, limit?: number, spec?: object}} [options]
 * @returns {Promise<{id: string, title: string, url: string, duration: number, channel: string, score: number}[]>}
 */
export async function searchYoutubeClips(query, { cookiesFile = '', limit = 6, spec = {} } = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const args = [
    '--flat-playlist', '--dump-single-json', '--no-warnings',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    `ytsearch${Math.max(1, Math.min(10, limit))}:${q}`,
  ]
  const { stdout } = await run('yt-dlp', args, { env: mediaEnv(), timeout: 60_000, maxBuffer: 16 * 1024 * 1024 })
  const data = JSON.parse(stdout || '{}')
  const entries = Array.isArray(data?.entries) ? data.entries : []
  return entries
    .filter(e => e?.id)
    .map(e => ({
      id: String(e.id),
      title: String(e.title || ''),
      url: e.url && /^https?:/.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
      duration: Number(e.duration) || 0,
      channel: String(e.channel || e.uploader || ''),
      view_count: Number(e.view_count) || 0,
      score: scoreYoutubeCandidate(e, spec),
    }))
    .sort((a, b) => b.score - a.score)
}
