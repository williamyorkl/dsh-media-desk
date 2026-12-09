// 界面比例：素材区和助手栏的宽窄，拖一下就记住，存进全局设置（所有素材共用）。

/** 助手栏宽度（像素）的允许范围。 */
export const LAYOUT_LIMITS = {
  chatWidth: { min: 240, max: 520, fallback: 320 },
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
 * 竖屏素材（9:16 之类）的默认网格：原素材和标题正文在左窄栏，逐字稿、拆解并排铺满右边。
 * 竖屏画面本来就窄，给它一条长条反而浪费；把宽度留给文字。
 */
export const DEFAULT_CLIP_GRID_PORTRAIT = [
  { i: 'media', x: 0, y: 0, w: 5, h: 13 },
  { i: 'meta', x: 0, y: 13, w: 5, h: 9 },
  { i: 'transcript', x: 5, y: 0, w: 5, h: 22 },
  { i: 'insight', x: 10, y: 0, w: 14, h: 22 },
]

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
