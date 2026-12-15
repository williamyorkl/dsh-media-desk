// 确认视频稿后的自动化物料管道：
// 1) 根据作者 Review 确认的核心视频稿 + 频道人设，生成规范剪辑执行卡 + 电影切片检索清单（filmSpecs）
// 2) 自动比对现有素材库（含 idea 池里已剪藏的电影），缺失的用 yt-dlp 检索 YouTube 的「名场面切片」并入库
//    ——只下切片，不下整片：搜索侧先按「4 分钟以内」过滤，代码侧再把整片/长片挡掉；
//    万一只剩长片源，必须读到章节能定位到那一场，才用 --download-sections 截一小段
// 3) 统一落入 footage 池并关联进 post.footageIds，为下一步「视觉镜头语义索引」准备就绪
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { channelContextBlock, footageBriefList } from './persona.js'
import { mediaEnv } from './scenes.js'

const run = promisify(execFile)

/** 这个时长以内的源就当切片整条下（名场面切片普遍 1–6 分钟）。 */
export const CLIP_MAX_SECONDS = 600
/** 整片判定线：超过这个时长一律不下，宁可换片源，也不把整部电影拖回来。 */
export const FULL_SOURCE_SECONDS = 1200
/** 只剩长片源时，按章节截出来的目标长度（秒）。 */
export const EXCERPT_SECONDS = 100

/** 整片/压制版特征：DVD 原盘、中英字幕电影、完整版这类标题基本都是整部电影或整片分段。 */
const FULL_SOURCE_RE = /完整版|全集|全片|整片|未删减|加长版|导演剪辑版|中英双字|中英字幕|中文字幕|国语版?|粤语版?|电影天堂|迅雷|蓝光|原盘|\bDVD(?:Rip)?\b|\bBDRip\b|\bBDrip\b|\bHDTV\b|\bWEB-?DL\b|\bMKV\b|\bAVI\b|\bMP4\b|full\s*movie|full\s*film|entire\s*movie|complete\s*movie|whole\s*movie|movie\s*in\s*\d+\s*(?:min|minutes)|pel[ií]cula\s*completa/i

/**
 * 这条候选是不是「整片 / 整片分段」，不适合整条下载。
 * 判据：超过 20 分钟，或者标题带整片压制特征且时长已经不像是单个名场面。
 * @param {{title?: string, duration?: number}} entry
 * @returns {boolean}
 */
export function looksLikeFullSource(entry) {
  if (!entry) return false
  const dur = Number(entry.duration) || 0
  if (dur > FULL_SOURCE_SECONDS) return true
  return FULL_SOURCE_RE.test(String(entry.title || '')) && dur > CLIP_MAX_SECONDS
}

/**
 * 候选标题和这条需求的词面重合度。0 表示完全对不上——中文检索经常回一堆
 * 「洗礼」相关的新闻/杂谈，光看时长和分数会把它们当名场面下回来。
 * @param {{title?: string}} entry
 * @param {object} spec
 * @returns {number} 命中的需求词数（没有可判定的词时给 1，不设门槛）
 */
export function titleRelevance(entry, spec = {}) {
  const title = String(entry?.title || '').toLowerCase()
  const tokens = sceneTokens(spec)
  if (!tokens.length) return 1
  if (!title) return 0
  let hits = 0
  for (const tok of tokens) if (title.includes(tok)) hits += 1
  return hits
}

/** 只留对「定位是哪一场」有区分度的词，别让 scene/clip 这种词把每一章都算命中。 */
const STOP_WORDS = new Set(['scene', 'scenes', 'clip', 'clips', 'movie', 'film', 'the', 'and', 'for', 'with', 'from', 'this', 'that', '4k', 'hdr', 'hd', '1080p', 'imax', 'official', '片段', '电影', '电影片段', '名场面', '高清'])

/** 拆词：空白和常见分隔符都算断点，两个字符以上、且不是「片段/场景」这类废话词。 */
function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[\s_\-·,，。/|:：()（）"“”]+/)
    .filter(word => word.length >= 2 && !STOP_WORDS.has(word))
}

function sceneTokens(spec = {}) {
  const raw = [
    spec?.scene, spec?.movie, spec?.queryEn, spec?.queryZh,
    ...String(spec?.alias || '').replace(/^[^_]*_?/, '').split(/[\s_\-·,，。/|]+/),
  ].filter(Boolean).join(' ')
  return [...new Set(tokenize(raw))].slice(0, 24)
}

/**
 * 标题是否真的在说这一场：光命中片名不够。
 * 「教父」这种词会出现在访谈、影评、纪录片标题里，必须再命中一个场景词才算数；
 * 场景词一个都没给时退回只看整体相关度。
 * @param {{title?: string}} entry
 * @param {object} spec
 * @returns {boolean}
 */
export function isRelevantTitle(entry, spec = {}) {
  if (titleRelevance(entry, spec) === 0) return false
  const movieTokens = new Set(tokenize(spec?.movie))
  const sceneOnly = sceneTokens(spec).filter(tok => !movieTokens.has(tok))
  if (!sceneOnly.length) return true
  const title = String(entry?.title || '').toLowerCase()
  return sceneOnly.some(tok => title.includes(tok))
}

/**
 * 从视频简介里读时间戳章节（整片上传常见「00:12:30 教堂洗礼」这种一行一条）。
 * 返回升序章节表，end 是下一章的起点（最后一章 end = 0，表示到片尾）。
 * @param {string} description
 * @returns {{start: number, end: number, title: string}[]}
 */
export function parseTimestampChapters(description = '') {
  const rows = []
  const lineRe = /^\s*[[(（【]?\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*[\])）】]?\s*[-–—:：、.·|]?\s*(.{0,120})$/
  for (const line of String(description || '').split(/\r?\n/)) {
    const m = line.match(lineRe)
    if (!m) continue
    const start = Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
    rows.push({ start, title: String(m[4] || '').replace(/^[-–—:：、.·|]+/, '').trim() })
  }
  const clean = rows.filter((row, i) => i === 0 || row.start > rows[i - 1].start)
  return clean.map((row, i) => ({ ...row, end: clean[i + 1]?.start ?? 0 }))
}

/**
 * 给长片源规划一段「只下这一小段」的区间：按章节标题贴合度挑，挑不到就不下。
 * 宁可不出片，也不要随便截一段不相干的画面当素材。
 * @param {{duration?: number, chapters?: object[], description?: string, spec?: object, maxSeconds?: number}} input
 * @returns {{start: number, end: number, chapter: string}|null}
 */
export function planClipSection({ duration = 0, chapters = [], description = '', spec = {}, maxSeconds = EXCERPT_SECONDS } = {}) {
  const total = Number(duration) || 0
  const listed = (Array.isArray(chapters) ? chapters : [])
    .filter(row => row && Number.isFinite(Number(row.start)))
    .map(row => ({ start: Number(row.start) || 0, end: Number(row.end) || 0, title: String(row.title || '') }))
  const pool = listed.length ? listed : parseTimestampChapters(description)
  if (!pool.length) return null

  const tokens = sceneTokens(spec)
  let best = null
  let bestScore = 0
  for (const row of pool) {
    const title = row.title.toLowerCase()
    const score = tokens.reduce((sum, tok) => sum + (title.includes(tok) ? 1 : 0), 0)
    if (score > bestScore) {
      bestScore = score
      best = row
    }
  }
  if (!best) return null

  // 章节起点往前留 2 秒接戏，终点不超过 maxSeconds；最后一章没有下一章就按 maxSeconds 截
  const start = Math.max(0, Math.round((best.start - 2) * 10) / 10)
  const cap = start + maxSeconds + 2
  let end = best.end > 0 ? Math.min(best.end, cap) : cap
  if (total > 0) end = Math.min(end, total)
  if (end - start < Math.min(20, total || 20)) end = Math.min(total > 0 ? total : cap, start + maxSeconds)
  if (end - start < 8) return null
  return { start, end: Math.round(end * 10) / 10, chapter: best.title.slice(0, 40) }
}

/** 直接把秒说成人话，进度里能看懂「下的是哪一段」。 */
export function formatSection({ start = 0, end = 0 } = {}) {
  const clock = sec => {
    const whole = Math.max(0, Math.round(Number(sec) || 0))
    return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
  }
  return `${clock(start)}–${clock(end)}`
}

/**
 * 从候选里挑一条能整条下的切片（12s–10min，且不是整片）。
 * 这条是硬闸：整片永远进不了下载队列。
 * @param {object[]} candidates
 * @param {object} [spec]
 * @returns {object|null}
 */
export function pickClipSource(candidates = [], spec = {}) {
  const usable = (Array.isArray(candidates) ? candidates : [])
    .filter(row => row && row.id && !looksLikeFullSource(row))
    .filter(row => {
      const dur = Number(row.duration) || 0
      return dur >= 12 && dur <= CLIP_MAX_SECONDS
    })
    .filter(row => isRelevantTitle(row, spec))
    .map(row => ({ ...row, score: Number.isFinite(Number(row.score)) ? Number(row.score) : scoreYoutubeCandidate(row, spec) }))
    .sort((a, b) => b.score - a.score)
  const best = usable[0]
  return best ? { ...best, section: null } : null
}

/** YouTube 搜索的时长过滤（sp 参数，实测 YT 自己认）：clip=4 分钟以内，mid=4–20 分钟。 */
export const SEARCH_FILTERS = { clip: 'EgIYAQ%253D%253D', mid: 'EgIYAg%253D%253D' }

/**
 * 拼 YouTube 搜索地址：让 YouTube 自己在搜索阶段就把整片滤掉，比事后看时长靠谱。
 * @param {string} query
 * @param {'clip'|'mid'|'any'} [filter]
 * @returns {string}
 */
export function youtubeSearchUrl(query, filter = 'clip') {
  const q = encodeURIComponent(String(query || '').trim())
  const sp = SEARCH_FILTERS[filter]
  return `https://www.youtube.com/results?search_query=${q}${sp ? `&sp=${sp}` : ''}`
}

/**
 * 检索词阶梯：模型给的英文词最准，其次「片名 + 场景 + scene clip」，再退到中文词。
 * @param {{alias?: string, movie?: string, scene?: string, queryEn?: string, queryZh?: string}} spec
 * @returns {string[]}
 */
export function buildSearchQueries(spec = {}) {
  const movie = String(spec?.movie || '').trim()
  const scene = String(spec?.scene || '').trim()
  const alias = String(spec?.alias || '').trim()
  const aliasScene = alias.includes('_') ? alias.split('_').slice(1).join(' ').trim() : ''
  const latin = text => /[\x20-\x7e]/.test(String(text || '')) && !/[\u4e00-\u9fa5]/.test(String(text || ''))
  const out = []
  const push = row => {
    const q = String(row || '').replace(/\s+/g, ' ').trim()
    if (q && !out.includes(q)) out.push(q)
  }
  push(spec?.queryEn)
  if (movie && latin(movie)) push(`${movie} ${scene} scene clip`)
  push(spec?.queryZh)
  // 中文检索词太长会跑偏（「教父 教堂洗礼 片段」搜回来一堆不相干新闻），
  // 中文片名再补一条「片名 + 场景首段」的短词；英文场景词交给上面那条
  if (movie && !latin(movie)) {
    const head = scene.split(/[\s,，。、；;（(]/).filter(Boolean)[0] || ''
    if (head) push(`${movie} ${head.slice(0, 10)}`)
  }
  // 「The Godfather 婚礼」这种中英混拼的检索词没意义，只在同一语种时补
  if (movie && aliasScene && latin(movie) === latin(aliasScene)) push(`${movie} ${aliasScene}`)
  return out.slice(0, 5)
}

/**
 * 组装「核心视频稿 → 规范剪辑卡 + 电影搜片清单」的提示词。
 * @param {{state: object, post: object}} input
 * @returns {{system: string, user: string}}
 */
export function cardGenPrompts({ state, post }) {
  const channelCtx = channelContextBlock(state, post, { includeFootage: true, includeStyle: true })
  const existing = footageBriefList(state, post)
  const thesis = String(post?.thesis ?? '').trim().slice(0, 2000)

  const system = `你是电影哲思频道的执行导演与剪辑指导。
作者已经 Review 并确认了核心视频稿。你的任务是把这篇确认好的视频稿，拆解成：
1) 一张严格符合解析格式的「剪辑执行卡（card）」；
2) 一份可直接用于自动搜片下载的电影素材清单（filmSpecs）。

硬性规则（必须全部遵守）：
- 「- 口播：」必须一字不差地照抄 <confirmed_draft> 里的原文段落，覆盖从头到尾的每一句话，不要删改或编造口播文字！
- 每个片段的「- 画面：」必须拆成 2–4 个具体镜头（用分号「；」分隔，配合「念到“原文原词”时」作为切镜触发点），保证每 3–5 秒换一次景别/画面，绝不长时间停滞。
- 画面采用「黄金三角」三种载体，严禁出现无载体的空白黑屏镜头：
  1) **电影切片（占 65%–75%，主力）**：写《片名_具体名场面》（如《教父_葬礼搭肩与眼神》），并同步放进 filmSpecs；优先复用 <available_footage> 里已有的 《alias》。
  2) **SVG 概念过渡动画（占 15%–20%，适合抽象哲思/结构拆解/场景过渡）**：写 [动画：暗黑电影风极简矢量动效描述]（例如：[动画：三条发光坐标轴展开成「地理×时间」立体坐标系，从低维平面拉升为螺旋轨迹]）。只用于几何、坐标系、空间隐喻和思维结构，绝不用 SVG 画人物或写实风景。
  3) **AI 氛围空镜图（占 10%–15%，适合情绪留白/隐喻静帧）**：写 [生图：电影级胶片质感空镜画面描述]（例如：[生图：深夜空旷写字楼孤灯窗景，冷青电影色调，胶片颗粒，构图克制]），后续交给 Gemini / Nano Banana 3 生成并加缓慢推镜。
- **电影/影视作品硬规则（最高优先级）**：只要 <confirmed_draft> 里出现任何具体的电影、电视剧、纪录片、动画电影或其他影视作品（片名、角色、桥段、改编作品都算），对应镜头必须作为电影切片，写作《片名_具体桥段》并列入 filmSpecs；**严禁**把它写成 [生图]/[动画]，也**严禁**使用「电影感静帧」「电影素材 或 AI 静帧」这类 AI 替代。版本/年份/具体桥段未定的，由你选定一个明确的影视版本（片名 + 年份）写进 filmSpecs 的 film 字段和 queryEn/queryZh，不能留给下游猜。优先写真正的正片具体桥段，不要用预告片、花絮、解说或混剪冒充；若暂时没有搜到可下载的切片段落，仍保留电影切片并说明/重试，不得降级成生图。电影之外的抽象概念、情绪留白才可以使用 AI 空镜或动效。
- **围绕核心命题，不让镜头乱跳**：如果给了 <author_thesis>，全片必须围绕它展开；每个片段都要承担一个明确的论证角色（钩子 / 共情 / 反转 / 论据 / 收束）。电影镜头是论据和隐喻，不是过场装饰：不同影片之间要有对照、递进或呼应，不能为了换画面而换一部不相关的电影，也不能在同一段里堆三部互不相干的片子。
- **过渡与补位**：逻辑转折、抽象结构和概念对照优先用 [动画：…] 承接；电影画面表达不到的情绪留白或隐喻，用 [生图：…] 补位。全片电影切片仍然占主力（65%–75%），动效和静帧只是接力，不是替代。
- 全片设计 1–2 处情绪最炸裂的「电影原声气口」，在对应镜头里标上 [原声]（例如《教父_只是生意》泰西欧说“只是生意”那 1.5 秒），并标出关键转场音效（Boom / Whoosh / 鼓点）和【暖黄高亮词】。
- 全局设定里的「BGM 情绪曲线」必须按片段编号分段覆盖全片（3–4 段递进情绪），严禁只写一段。
- 只输出一个合法 JSON 对象，不要输出 Markdown 代码块之外的任何说明。`

  const user = `${channelCtx ? `${channelCtx}\n\n` : ''}<post_title>${String(post?.title || '').slice(0, 120)}</post_title>
${thesis ? `<author_thesis>${thesis}</author_thesis>\n` : ''}<confirmed_draft>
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
      "film": "具体影视版本（片名 + 年份，如 The Return (2024)）",
      "year": 2024,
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
    // Antigravity 选片时还会给出具体版本/年份、对应段落和选择理由。
    // 这些字段不参与 YouTube 检索，但要原样带到视频稿里，避免同步一次就被洗掉。
    const film = String(row.film || row.filmTitle || row.version || '').trim().slice(0, 120)
    const year = Number.isFinite(Number(row.year)) ? Math.round(Number(row.year)) : 0
    const segmentKey = String(row.segmentKey || '').trim().slice(0, 80)
    const reason = String(row.reason || '').trim().slice(0, 500)
    const source = String(row.source || '').trim().slice(0, 40)
    byAlias.set(alias, {
      alias, movie, scene, queryEn, queryZh, tags,
      ...(film ? { film } : {}),
      ...(year ? { year } : {}),
      ...(segmentKey ? { segmentKey } : {}),
      ...(reason ? { reason } : {}),
      ...(source ? { source } : {}),
    })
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

  // 时长区间：电影单场切片通常在 40 秒到 6 分钟之间；超过 10 分钟就要截，超过 20 分钟直接是整片
  if (dur >= 45 && dur <= 360) score += 30
  else if (dur >= 25 && dur <= 540) score += 18
  else if (dur > 540 && dur <= CLIP_MAX_SECONDS) score += 2
  else if (dur > CLIP_MAX_SECONDS && dur <= FULL_SOURCE_SECONDS) score -= 25 // 长片源：得读章节才能截
  else if (dur > FULL_SOURCE_SECONDS) score -= 60 // 整部电影，不下
  else if (dur > 0 && dur < 20) score -= 20 // 太短多半是卡点短视频/表情包

  if (GOOD_TITLE_RE.test(title)) score += 18
  if (BAD_TITLE_RE.test(title)) score -= 40
  if (FULL_SOURCE_RE.test(title)) score -= 26 // DVD 压制 / 中英字幕整片这类标题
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
 * 默认走带时长过滤的搜索页（clip = 4 分钟以内），整片根本不会出现在候选里。
 * @param {string} query - 搜索词（优先英文，命中率远高于中文）。
 * @param {{cookiesFile?: string, limit?: number, spec?: object, filter?: 'clip'|'mid'|'any'}} [options]
 * @returns {Promise<{id: string, title: string, url: string, duration: number, channel: string, score: number}[]>}
 */
export async function searchYoutubeClips(query, { cookiesFile = '', limit = 6, spec = {}, filter = 'clip' } = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const target = filter === 'any' || !SEARCH_FILTERS[filter]
    ? `ytsearch${Math.max(1, Math.min(10, limit))}:${q}`
    : youtubeSearchUrl(q, filter)
  const args = [
    '--flat-playlist', '--dump-single-json', '--no-warnings',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    target,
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
    .slice(0, Math.max(1, Math.min(20, limit)))
}

/**
 * 多轮检索：先「4 分钟以内」，够了就停；不够再补 4–20 分钟的长切片，最后才不过滤。
 * 每轮按检索词阶梯走，结果按 id 去重。
 * @param {object} spec
 * @param {{cookiesFile?: string, perQuery?: number, search?: Function}} [options]
 * @returns {Promise<object[]>} 按分数降序的候选
 */
export async function searchClipCandidates(spec = {}, { cookiesFile = '', perQuery = 6, search = searchYoutubeClips } = {}) {
  const queries = buildSearchQueries(spec)
  if (!queries.length) return []
  const pool = new Map()
  const add = rows => {
    for (const row of rows ?? []) if (row?.id && !pool.has(row.id)) pool.set(row.id, row)
  }
  const usable = () => [...pool.values()].filter(row => !looksLikeFullSource(row) && (Number(row.duration) || 0) >= 12 && (Number(row.duration) || 0) <= CLIP_MAX_SECONDS && isRelevantTitle(row, spec)).length

  for (const filter of ['clip', 'mid']) {
    for (const query of queries) {
      if (filter === 'mid' && usable() >= 1) break
      add(await search(query, { cookiesFile, limit: perQuery, spec, filter }).catch(() => []))
      if (usable() >= 3) break
    }
    if (usable() >= 3) break
  }
  if (!pool.size) {
    for (const query of queries.slice(0, 2)) {
      add(await search(query, { cookiesFile, limit: perQuery, spec, filter: 'any' }).catch(() => []))
    }
  }
  return [...pool.values()].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
}

/**
 * 读一条 YouTube 视频的时长、章节和简介（只有剩长片源时才值得多花这一次请求）。
 * @param {string} url
 * @param {{cookiesFile?: string}} [options]
 * @returns {Promise<{duration: number, chapters: {start: number, end: number, title: string}[], description: string}>}
 */
export async function probeYoutubeSource(url, { cookiesFile = '' } = {}) {
  const { stdout } = await run('yt-dlp', [
    '-J', '--no-warnings', '--no-playlist',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    String(url),
  ], { env: mediaEnv(), timeout: 120_000, maxBuffer: 32 * 1024 * 1024 })
  const data = JSON.parse(stdout || '{}')
  return {
    duration: Number(data.duration) || 0,
    chapters: (Array.isArray(data.chapters) ? data.chapters : []).map(row => ({
      start: Number(row.start_time) || 0,
      end: Number(row.end_time) || 0,
      title: String(row.title || ''),
    })),
    description: String(data.description || ''),
  }
}

/**
 * 为一条 filmSpec 找到「能下的那一小段」：
 * 1) 有 10 分钟以内的名场面切片 → 整条下（它本身就是切片）；
 * 2) 只剩长片源 → 读章节，能定位到这一场就只下这一段；
 * 3) 定位不了 → 返回 null，让上层如实报「没找到合适切片」，绝不整片下载。
 * @param {object} spec
 * @param {{cookiesFile?: string, search?: Function, probe?: Function}} [options]
 * @returns {Promise<{id: string, title: string, url: string, duration: number, section: {start: number, end: number, chapter?: string}|null, score: number}|null>}
 */
export async function resolveClipSource(spec, { cookiesFile = '', search = searchClipCandidates, probe = probeYoutubeSource } = {}) {
  const candidates = await search(spec, { cookiesFile }).catch(() => [])
  const clipped = pickClipSource(candidates, spec)
  if (clipped) return { ...clipped, candidates: candidates.length }

  const longSources = (Array.isArray(candidates) ? candidates : [])
    .filter(row => row?.id && !looksLikeFullSource(row) && (Number(row.duration) || 0) > CLIP_MAX_SECONDS)
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
  for (const row of longSources.slice(0, 2)) {
    const info = await probe(row.url, { cookiesFile }).catch(() => null)
    const duration = Number(info?.duration) || Number(row.duration) || 0
    const section = planClipSection({ duration, chapters: info?.chapters ?? [], description: info?.description ?? '', spec })
    if (section) return { ...row, duration, section, candidates: candidates.length }
  }
  return null
}
