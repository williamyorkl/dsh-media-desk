// 界面比例：素材区和助手栏的宽窄，拖一下就记住，存进全局设置（所有素材共用）。

/** 助手栏宽度（像素）的允许范围。 */
export const LAYOUT_LIMITS = {
  chatWidth: { min: 240, max: 520, fallback: 320 },
  // 口播稿对照的字号（像素）
  voiceSize: { min: 12, max: 26, fallback: 15 },
}

/** 素材详情的四个模块，网格里按 id 对位。 */
export const CLIP_MODULES = ['media', 'meta', 'transcript', 'insight']

/** 横屏素材（16:9 之类）的默认网格：原素材在左，标题正文和逐字稿在右，拆解整行在下面。 */
export const DEFAULT_CLIP_GRID = [
  { i: 'media', x: 0, y: 0, w: 8, h: 12 },
  { i: 'meta', x: 8, y: 0, w: 16, h: 6 },
  { i: 'transcript', x: 8, y: 6, w: 16, h: 6 },
  { i: 'insight', x: 0, y: 12, w: 24, h: 10 },
]

/**
 * 横版视频（16:9、4:3）的默认网格：原素材、逐字稿、标题正文三栏并排，拆解整行在下面。
 * 不分平台：YouTube、B站、小红书的横视频都用这一套。
 */
export const DEFAULT_CLIP_GRID_WIDE_VIDEO = [
  { i: 'media', x: 0, y: 0, w: 8, h: 12 },
  { i: 'meta', x: 16, y: 0, w: 8, h: 12 },
  { i: 'transcript', x: 8, y: 0, w: 8, h: 12 },
  { i: 'insight', x: 0, y: 12, w: 24, h: 10 },
]

/**
 * 竖屏素材（9:16 之类）的默认网格：原素材和标题正文在左窄栏，逐字稿、拆解并排铺满右边。
 * 竖屏画面本来就窄，给它一条长条反而浪费；把宽度留给文字。
 */
export const DEFAULT_CLIP_GRID_PORTRAIT = [
  { i: 'media', x: 0, y: 0, w: 5, h: 13 },
  { i: 'meta', x: 0, y: 13, w: 5, h: 9 },
  { i: 'transcript', x: 5, y: 0, w: 5, h: 22 },
  { i: 'insight', x: 10, y: 0, w: 14, h: 22 },
]

/** 小红书图文的默认网格：素材区铺图更宽，拆解整行放下面。 */
export const DEFAULT_GRID_XHS_IMAGE = [
  { i: 'media', x: 0, y: 0, w: 10, h: 16 },
  { i: 'meta', x: 10, y: 0, w: 14, h: 7 },
  { i: 'transcript', x: 10, y: 7, w: 14, h: 5 },
  { i: 'insight', x: 0, y: 16, w: 24, h: 10 },
]

/** 公众号文章的默认网格：正文在左栏铺长，标题正文、拆解依次在右。 */
export const DEFAULT_GRID_WECHAT = [
  { i: 'media', x: 0, y: 0, w: 10, h: 22 },
  { i: 'meta', x: 10, y: 0, w: 14, h: 7 },
  { i: 'transcript', x: 10, y: 7, w: 14, h: 5 },
  { i: 'insight', x: 10, y: 12, w: 14, h: 15 },
]

/**
 * 排版档案：前台拖完写回对应档案，设置里也能直接改数字。
 * 一份内容按「它是哪种媒体」选档案，所以小红书视频、图文、公众号各有一套。
 */
export const LAYOUT_META = [
  { id: 'xhsVideo', label: '小红书视频', hint: '竖屏 9:16：素材和标题在左，逐字稿、拆解并排铺右边' },
  { id: 'xhsImage', label: '小红书图文', hint: '多图笔记：素材区铺成图片网格，拆解整行放下面' },
  { id: 'wechat', label: '公众号文章', hint: '正文在素材区铺长，标题正文只放摘要，拆解在右下' },
  { id: 'landscapeVideo', label: '横版视频', hint: '16:9、4:3 等横视频，各平台共用：素材、逐字稿、标题正文三栏并排，拆解整行在下面' },
  { id: 'landscape', label: '其他 · 横屏', hint: '网页、图片等非视频横屏素材' },
  { id: 'portrait', label: '其他 · 竖屏', hint: '竖屏素材，但不是小红书' },
]

export const LAYOUT_IDS = LAYOUT_META.map(row => row.id)

/** 每套档案的默认网格。 */
export const LAYOUT_DEFAULTS = {
  xhsVideo: DEFAULT_CLIP_GRID_PORTRAIT,
  xhsImage: DEFAULT_GRID_XHS_IMAGE,
  wechat: DEFAULT_GRID_WECHAT,
  landscapeVideo: DEFAULT_CLIP_GRID_WIDE_VIDEO,
  landscape: DEFAULT_CLIP_GRID,
  portrait: DEFAULT_CLIP_GRID_PORTRAIT,
}

/**
 * 一份素材该用哪套排版。
 * @param {{platform?: string, video?: object, images?: object[], article?: object, portrait?: boolean}} media - 剪藏结果。
 * @returns {string} 档案 id。
 */
export function layoutProfileOf(media) {
  const platform = String(media?.platform || '')
  if (media?.article || platform === 'wechat') return 'wechat'
  const video = media?.video
  const width = Number(video?.w) || 0
  const height = Number(video?.h) || 0
  if (video && width > 0 && height > 0 && width > height) return 'landscapeVideo'
  if (platform === 'xiaohongshu') {
    if (video) return 'xhsVideo'
    if ((media?.images?.length ?? 0) > 0) return 'xhsImage'
  }
  const portrait = width > 0 && height > 0 ? width < height : Boolean(media?.portrait)
  return portrait ? 'portrait' : 'landscape'
}

/**
 * 把库里存的整套排版夹回可用范围：缺的补默认，多出来的丢掉。
 * @param {unknown} value - state.layouts。
 * @returns {Record<string, object[]>} 每个档案都齐全的排版表。
 */
export function normalizeLayouts(value) {
  const source = value && typeof value === 'object' ? value : {}
  const next = {}
  for (const id of LAYOUT_IDS) next[id] = normalizeClipGrid(source[id], LAYOUT_DEFAULTS[id])
  return next
}

/** 宽度 / 高度小于 1 就算竖屏（9:16、3:4 都算）。 */
export const PORTRAIT_RATIO = 1

const GRID_BOUNDS = { x: [0, 23], y: [0, 999], w: [1, 24], h: [1, 60] }

function clampInt(value, [min, max], fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

/**
 * 把存下来的网格夹回可用范围：未知模块丢掉、缺的补默认、重复的只留第一个。
 * @param {unknown} value - 设置里存的数组。
 * @param {{i: string, x: number, y: number, w: number, h: number}[]} [defaults] - 用哪套默认（横屏 / 竖屏）。
 * @returns {{i: string, x: number, y: number, w: number, h: number}[]} 四个模块的完整布局。
 */
export function normalizeClipGrid(value, defaults = DEFAULT_CLIP_GRID) {
  const saved = new Map()
  for (const row of Array.isArray(value) ? value : []) {
    if (!row || typeof row !== 'object') continue
    const id = CLIP_MODULES.includes(row.i) ? row.i : null
    if (!id || saved.has(id)) continue
    const fallback = defaults.find(def => def.i === id) ?? DEFAULT_CLIP_GRID.find(def => def.i === id)
    saved.set(id, {
      i: id,
      x: clampInt(row.x, GRID_BOUNDS.x, fallback.x),
      y: clampInt(row.y, GRID_BOUNDS.y, fallback.y),
      w: clampInt(row.w, GRID_BOUNDS.w, fallback.w),
      h: clampInt(row.h, GRID_BOUNDS.h, fallback.h),
    })
  }
  return defaults.map(def => saved.get(def.i) ?? { ...def })
}

/**
 * 把一个设置值夹到允许范围；不是数字就返回 null（调用方保留旧值）。
 * @param {'clipMedia'|'chatWidth'} key - 哪条边。
 * @param {unknown} value - 想存的值。
 * @returns {number|null} 夹好的值。
 */
export function clampLayoutValue(key, value) {
  const limit = LAYOUT_LIMITS[key]
  if (!limit) return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.round(Math.min(limit.max, Math.max(limit.min, number)))
}
