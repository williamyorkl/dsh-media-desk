// 工作台字号缩放（⌘+ / ⌘0）的数字逻辑。
// 和浏览器缩放同一套手感：整棵界面一起放大，宽度按缩放后的 CSS 像素重排。
// DOM 那半边只做一件事：把 --md-zoom 写到 .md-root 上（见 index.jsx 与 styles.css）。
// 封顶 200%：再往上时，稿子页 330px 的右侧栏会把正文挤到一行一两个字，原布局没有更窄的断点。
export const ZOOM_STEPS = [1, 1.1, 1.25, 1.5, 1.75, 2]
const STORAGE_KEY = 'dsh-media-desk:zoom'

/** 只认预设档位；坏值、旧值（可能来自手改的 localStorage）夹到最近的档位。 */
export function normalizeZoom(value) {
  const next = Number(value)
  if (!Number.isFinite(next) || next <= 1) return 1
  let best = ZOOM_STEPS[0]
  for (const step of ZOOM_STEPS) {
    if (Math.abs(step - next) < Math.abs(best - next)) best = step
  }
  return best
}

/** ⌘+：升到下一档；已经是最大档就停在原地。 */
export function zoomIn(zoom) {
  const current = normalizeZoom(zoom)
  return ZOOM_STEPS.find(step => step > current + 1e-6) ?? current
}

/** ⌘−：退回上一档；最低默认 100%。 */
export function zoomOut(zoom) {
  const current = normalizeZoom(zoom)
  let next = ZOOM_STEPS[0]
  for (const step of ZOOM_STEPS) if (step < current - 1e-6) next = step
  return next
}

/**
 * 从键盘事件认出缩放动作。
 * macOS 的 ⌘+ 实际按的是 ⌘= （+ 要按 Shift），中文输入法还会换 event.key，所以 key 和 code 都看。
 * @returns {'in'|'out'|'reset'|null}
 */
export function zoomAction(event) {
  if (!event || !(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return null
  const key = event.key
  const code = event.code
  if (!event.shiftKey && (key === '0' || code === 'Digit0' || code === 'Numpad0')) return 'reset'
  if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') return 'in'
  if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') return 'out'
  return null
}

export function zoomPercent(zoom) {
  return `${Math.round(normalizeZoom(zoom) * 100)}%`
}

export function readZoom(storage) {
  try {
    const store = storage ?? globalThis.localStorage
    return normalizeZoom(store?.getItem(STORAGE_KEY))
  } catch {
    return 1
  }
}

export function writeZoom(zoom, storage) {
  try {
    const store = storage ?? globalThis.localStorage
    store?.setItem(STORAGE_KEY, String(normalizeZoom(zoom)))
  } catch {
    // 隐私模式 / 禁用了存储：这一次照样能缩放，只是不跨刷新保留
  }
}

/**
 * 当前缩放。CSS zoom 只作用在 .md-root 上，后代元素的 computed zoom 还是 1，
 * 所以要回到包住它的那个 .md-root 去读 --md-zoom（index.jsx 写入）。
 */
export function zoomOf(el) {
  if (!el || typeof getComputedStyle !== 'function') return 1
  const root = el.closest?.('.md-root') ?? el
  const raw = parseFloat(getComputedStyle(root).getPropertyValue('--md-zoom'))
  return Number.isFinite(raw) && raw > 0 ? raw : 1
}
