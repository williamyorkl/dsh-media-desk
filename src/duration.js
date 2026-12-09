// 口播时长估算：按「能读出来的字数 ÷ 语速」算，用来判断稿子够不够 3–5 分钟。
// 纯函数，前端直接算（每敲一个字都要更新），Host 也能复用。

/** 中文口播的语速：每分钟 260 字（≈4.3 字/秒），按慢一点的旁白估，宁长勿短。 */
export const SPEAK_RATE = 260

/** 目标区间：3–5 分钟的口播。 */
export const DURATION_TARGET = { min: 3, max: 5 }

/**
 * 能读出来的字数：汉字/假名算 1 个字，连续的英文或数字算一个词（约 1.5 个汉字的时长），
 * 空白和标点不算（停顿已经包含在语速里）。
 * @param {string} text - 稿子正文。
 * @returns {number} 折算后的字数，可能带 0.5。
 */
export function spokenLength(text) {
  const body = String(text ?? '')
  let count = 0
  let index = 0
  while (index < body.length) {
    const code = body.charCodeAt(index)
    // 汉字（含扩展 A、兼容区）和日文假名：一个字
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0x3040 && code <= 0x30ff)) {
      count += 1
      index += 1
      continue
    }
    // 英文/数字：整词算一个，按 1.5 个字估
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39)) {
      while (index < body.length) {
        const next = body.charCodeAt(index)
        const word = (next >= 0x41 && next <= 0x5a) || (next >= 0x61 && next <= 0x7a) || (next >= 0x30 && next <= 0x39) || next === 0x27 || next === 0x2d
        if (!word) break
        index += 1
      }
      count += 1.5
      continue
    }
    index += 1
  }
  return count
}

/**
 * 秒数换成 m:ss，够短、中英文都能读。
 * @param {number} seconds - 秒数。
 * @returns {string} 形如 4:12 的时长。
 */
export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * 一段稿子的口播评估。
 * @param {string} text - 稿子正文。
 * @param {{rate?: number, min?: number, max?: number}} [options] - 语速（字/分钟）和目标区间（分钟）。
 * @returns {{chars: number, seconds: number, inRange: boolean, empty: boolean, short: boolean, long: boolean,
 *   targetStart: number, targetEnd: number, targetChars: [number, number], shortChars: number,
 *   overChars: number, fill: number}} 评估结果；fill 是 0–5 分钟窗口里的进度。
 */
export function durationReport(text, { rate = SPEAK_RATE, min = DURATION_TARGET.min, max = DURATION_TARGET.max } = {}) {
  const speed = rate > 0 ? rate : SPEAK_RATE
  const chars = spokenLength(text)
  const seconds = Math.round((chars / speed) * 60)
  const targetStart = Math.round(min * 60)
  const targetEnd = Math.round(max * 60)
  const short = chars > 0 && seconds < targetStart
  const long = seconds > targetEnd
  return {
    chars,
    seconds,
    inRange: chars > 0 && !short && !long,
    empty: chars === 0,
    short,
    long,
    targetStart,
    targetEnd,
    targetChars: [Math.round(min * speed), Math.round(max * speed)],
    // 差多少字才够 3 分钟 / 超了 5 分钟多少字（都是「按当前语速」的字数）
    shortChars: short ? Math.ceil(((targetStart - seconds) / 60) * speed) : 0,
    overChars: long ? Math.ceil(((seconds - targetEnd) / 60) * speed) : 0,
    fill: Math.max(0, Math.min(1, seconds / Math.max(1, targetEnd))),
  }
}
