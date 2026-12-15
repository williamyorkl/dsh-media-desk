// Antigravity 视觉导演对成片字幕的“审美回执”：
// 字幕样式、位置和视觉安全区都由视觉导演定，插件只负责把 spec 落到 ChatCut。

const HEX = /^#[0-9a-fA-F]{3,8}$/
const ALIGN = new Set(['left', 'center', 'right'])

function text(value, max = 80) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function number(value, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  return Math.min(max, Math.max(min, n))
}

function color(value) {
  const v = text(value, 16)
  return HEX.test(v) ? v : ''
}

/** 当前插件默认的字幕样式；只有视觉导演没回传 spec 时才用它兜底。 */
export const DEFAULT_CAPTION_STYLE = {
  fontSize: 48,
  color: '#FCFCF6',
  strokeColor: '#0A0A0D',
  strokeWidth: 3,
}

/**
 * 规范化 Antigravity 的 captionSpec。支持从 manifest 直接读到的
 * { style:{...}, layout:{...}, safeArea:{...} }。
 * @param {object} raw
 * @returns {object|null}
 */
export function normalizeCaptionSpec(raw) {
  if (!raw || typeof raw !== 'object') return null
  const styleIn = raw.style && typeof raw.style === 'object' ? raw.style : {}
  const style = {}
  const family = text(styleIn.fontFamily, 80)
  if (family) style.fontFamily = family
  const size = number(styleIn.fontSize, 20, 140)
  if (size) style.fontSize = size
  const weight = number(styleIn.fontWeight, 100, 900)
  if (weight) style.fontWeight = Math.round(weight)
  const fg = color(styleIn.color)
  if (fg) style.color = fg
  const stroke = color(styleIn.strokeColor)
  if (stroke) style.strokeColor = stroke
  const strokeWidth = number(styleIn.strokeWidth, 0, 20)
  if (strokeWidth !== undefined) style.strokeWidth = strokeWidth
  const align = text(styleIn.align, 10)
  if (ALIGN.has(align)) style.align = align
  const lineHeight = number(styleIn.lineHeight, 0.8, 2.5)
  if (lineHeight !== undefined) style.lineHeight = lineHeight
  const bg = color(styleIn.backgroundColor)
  if (bg) style.backgroundColor = bg
  const bgOpacity = number(styleIn.backgroundOpacity, 0, 1)
  if (bgOpacity !== undefined) style.backgroundOpacity = bgOpacity
  const bgRadius = number(styleIn.backgroundRadius, 0, 120)
  if (bgRadius !== undefined) style.backgroundRadius = bgRadius
  const padding = number(styleIn.padding, 0, 80)
  if (padding !== undefined) style.padding = padding

  const layoutIn = raw.layout && typeof raw.layout === 'object' ? raw.layout : {}
  const layout = {}
  for (const key of ['left', 'top', 'width', 'height']) {
    const v = number(layoutIn[key], 0, key === 'width' || key === 'height' ? 5000 : 5000)
    if (v !== undefined) layout[key] = Math.round(v)
  }
  const safeIn = raw.safeArea && typeof raw.safeArea === 'object' ? raw.safeArea : {}
  const safeArea = {}
  for (const key of ['top', 'bottom', 'left', 'right']) {
    const v = number(safeIn[key], 0, 5000)
    if (v !== undefined) safeArea[key] = Math.round(v)
  }
  if (!Object.keys(style).length && !Object.keys(layout).length) return null
  return {
    style,
    ...(Object.keys(layout).length ? { layout } : {}),
    ...(Object.keys(safeArea).length ? { safeArea } : {}),
    reason: text(raw.reason, 500),
    source: text(raw.source, 40) || 'antigravity',
    at: text(raw.at, 40) || new Date().toISOString(),
  }
}

/**
 * captionSpec.style → ChatCut edit_captions set_track_style 的 style 参数。
 * 未指定的字段沿用插件默认值。
 * @param {object|null} spec
 */
export function captionStyleArgs(spec = null) {
  const style = {
    fontSize: `${DEFAULT_CAPTION_STYLE.fontSize}px`,
    color: DEFAULT_CAPTION_STYLE.color,
    strokeColor: DEFAULT_CAPTION_STYLE.strokeColor,
    strokeWidth: DEFAULT_CAPTION_STYLE.strokeWidth,
  }
  const src = spec?.style ?? {}
  if (src.fontFamily) style.fontFamily = src.fontFamily
  if (src.fontSize) style.fontSize = `${Math.round(src.fontSize)}px`
  if (src.fontWeight) style.fontWeight = src.fontWeight
  if (src.color) style.color = src.color
  if (src.strokeColor) style.strokeColor = src.strokeColor
  if (src.strokeWidth !== undefined) style.strokeWidth = src.strokeWidth
  if (src.align) style.align = src.align
  if (src.lineHeight !== undefined) style.lineHeight = src.lineHeight
  if (src.backgroundColor) style.backgroundColor = src.backgroundColor
  if (src.backgroundOpacity !== undefined) style.backgroundOpacity = src.backgroundOpacity
  if (src.backgroundRadius !== undefined) style.backgroundRadius = src.backgroundRadius
  if (src.padding !== undefined) style.padding = src.padding
  return style
}

/** captionSpec.layout → ChatCut edit_captions update_track 的 layout 参数。 */
export function captionLayoutArgs(spec = null) {
  const layout = spec?.layout
  if (!layout || typeof layout !== 'object') return null
  const out = {}
  for (const key of ['left', 'top', 'width', 'height']) {
    if (Number.isFinite(Number(layout[key]))) out[key] = Number(layout[key])
  }
  return Object.keys(out).length ? out : null
}

/**
 * 审片反馈已发给 Antigravity 后，新的 captionSpec 没回来之前不能按旧字幕规范重新出片。
 * @param {{sentAt?: string}|null} review - post.videoReview
 * @param {object|null} spec - post.captionSpec
 */
export function captionSpecPending(review, spec) {
  const sentAt = Date.parse(review?.sentAt ?? '')
  if (!Number.isFinite(sentAt)) return false
  const at = Date.parse(spec?.at ?? '')
  return !Number.isFinite(at) || at < sentAt
}
