// 界面比例：素材区和助手栏的宽窄，拖一下就记住，存进全局设置（所有素材共用）。

/** 两条可拖的边：素材区宽度按比例（占素材区+文字区），助手栏按像素。 */
export const LAYOUT_LIMITS = {
  clipMedia: { min: 0.2, max: 0.65, fallback: 0.34 },
  chatWidth: { min: 240, max: 520, fallback: 320 },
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
  const clamped = Math.min(limit.max, Math.max(limit.min, number))
  return key === 'chatWidth' ? Math.round(clamped) : Math.round(clamped * 100) / 100
}

/**
 * 指针位置换成比例：从左边缘到指针的距离，除以可用的内容宽度。
 * @param {{left: number, width: number, clientX: number, padding?: number}} box - 容器位置和内边距。
 * @returns {number} 0–1 的比例（没算夹取，调用方要 clamp）。
 */
export function ratioFromPointer({ left, width, clientX, padding = 0 }) {
  const size = Number(width)
  if (!Number.isFinite(size) || size <= 0) return 0
  const usable = Math.max(1, size - padding * 2)
  const ratio = (Number(clientX) - Number(left) - padding) / usable
  if (!Number.isFinite(ratio)) return 0
  return Math.min(1, Math.max(0, ratio))
}
