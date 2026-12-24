// 字号缩放回归：⌘+ 一档档放大到 200%、⌘0 复位、⌘− 缩回、点了比例恢复 100%；
// 每档都量一次「不破版」：不横向溢出、顶栏不挤出去、稿子栏和右侧栏不重叠。
// 依赖本机已开的 Chrome 调试端口（browser-cdp skill 的 9222）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-zoom.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function cdpAlive() {
  try {
    const { stdout } = await run('curl', ['-s', '--max-time', '2', `http://127.0.0.1:${PORT}/json/version`])
    return stdout.includes('Browser')
  } catch {
    return false
  }
}

async function js(expression) {
  const { stdout } = await run('agent-browser', ['--cdp', PORT, 'eval', expression], { timeout: 30_000 })
  const text = String(stdout).trim().split('\n').filter(Boolean).at(-1) ?? ''
  let value = text
  for (let i = 0; i < 2 && typeof value === 'string'; i += 1) {
    try { value = JSON.parse(value) } catch { break }
  }
  return value
}

async function openHarness() {
  await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
  await sleep(800)
}

const snap = () => js(`JSON.stringify((() => {
  const root = document.querySelector('.md-root')
  const topbar = document.querySelector('.md-topbar')
  const editor = document.querySelector('.md-post-editor')
  const side = document.querySelector('.md-post-side')
  const rect = root.getBoundingClientRect()
  const er = editor && editor.getBoundingClientRect()
  const sr = side && side.getBoundingClientRect()
  const kids = [...topbar.children].filter(e => e.getClientRects().length)
  const ordered = kids.map(e => e.getBoundingClientRect()).sort((a, b) => a.left - b.left)
  const topbarOverlap = ordered.some((r, i) => i > 0 && r.left < ordered[i - 1].right - 1)
  return {
    zoom: root.getAttribute('data-zoom'),
    cssZoom: getComputedStyle(root).zoom,
    clientWidth: root.clientWidth,
    scrollWidth: root.scrollWidth,
    clientHeight: root.clientHeight,
    scrollHeight: root.scrollHeight,
    innerWidth: window.innerWidth,
    docWidth: document.documentElement.scrollWidth,
    topbarHeight: topbar.getBoundingClientRect().height,
    topbarInside: kids.every(e => {
      const r = e.getBoundingClientRect()
      return r.left >= rect.left - 1 && r.right <= rect.right + 1
    }),
    topbarOverlap,
    chip: document.querySelector('.md-zoom-chip')?.textContent ?? null,
    narrow: root.classList.contains('is-narrow'),
    compact: root.classList.contains('is-compact'),
    overlap: er && sr ? Math.max(0, Math.round(er.right - sr.left)) : null,
  }
})())`)

/** 从页面里派发一个真正的 KeyboardEvent：能拿到 defaultPrevented，也会走到窗口上的捕获监听。 */
const sendKey = (key, code, extra = {}) => js(`JSON.stringify((() => {
  const event = new KeyboardEvent('keydown', {
    key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, metaKey: true, bubbles: true, cancelable: true,
    shiftKey: ${Boolean(extra.shiftKey)}, altKey: ${Boolean(extra.altKey)}, ctrlKey: ${Boolean(extra.ctrlKey)}
  })
  document.body.dispatchEvent(event)
  return { defaultPrevented: event.defaultPrevented }
})())`)

const clickChip = () => js(`(() => { document.querySelector('.md-zoom-chip')?.click(); return JSON.stringify({ clicked: !!document.querySelector('.md-zoom-chip') }) })()`)

const failures = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`}`)
  if (!ok) failures.push(name)
}
function checkTrue(name, value) {
  check(name, Boolean(value), true)
}

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先按 browser-cdp skill 起一个带调试端口的 Chrome，再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 120_000 })
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await openHarness()
// 从头开始：上一位用户/上一次测试留下的缩放也清掉
await js('localStorage.removeItem("dsh-media-desk:zoom"); "cleared"')
await openHarness()

let s = await snap()
check('初始 100%', [s.zoom, s.cssZoom, s.chip], ['1', '1', null])
check('初始占满 1512 宽，无横向溢出', [s.clientWidth, s.scrollWidth <= s.clientWidth + 1, s.docWidth === s.innerWidth], [1512, true, true])
const topbarAt100 = s.topbarHeight

let k = await sendKey('=', 'Equal')
check('⌘= 被我们接管（preventDefault）', k.defaultPrevented, true)
await sleep(350)
s = await snap()
check('⌘= → 110%', s.zoom, '1.1')
checkTrue('110%：不横向溢出', s.scrollWidth <= s.clientWidth + 1 && s.docWidth === s.innerWidth)
checkTrue('110%：顶栏元素都在里面', s.topbarInside)
check('110%：顶栏元素不互相压住', s.topbarOverlap, false)
check('110%：显示缩放比例', s.chip, '110%')

for (const expected of ['1.25', '1.5', '1.75', '2']) {
  await sendKey('=', 'Equal')
  await sleep(350)
  s = await snap()
  check(`⌘= → ${expected}`, s.zoom, expected)
  checkTrue(`${expected}：不横向溢出`, s.scrollWidth <= s.clientWidth + 1 && s.docWidth === s.innerWidth)
  checkTrue(`${expected}：顶栏元素都在里面`, s.topbarInside)
  check(`${expected}：顶栏元素不互相压住`, s.topbarOverlap, false)
  if (s.overlap !== null) checkTrue(`${expected}：正文和右侧栏不重叠（overlap ${s.overlap}）`, s.overlap <= 1)
}
checkTrue('150% 起触发窄屏断点（等同于浏览器缩放后变窄）', s.narrow)
check('200%：布局被等比放大（顶栏高 ≈ 100% 的两倍）', Math.round(s.topbarHeight / topbarAt100), 2)
check('200%：比例按钮', s.chip, '200%')

await sendKey('=', 'Equal')
await sleep(250)
s = await snap()
check('已在最大档：再按 ⌘= 仍是 200%', s.zoom, '2')

await sendKey('0', 'Digit0')
await sleep(350)
s = await snap()
check('⌘0 → 回到 100%', [s.zoom, s.cssZoom, s.chip], ['1', '1', null])
check('⌘0 → 宽度复原', [s.clientWidth, s.docWidth], [1512, 1512])
check('⌘0 → 顶栏高度复原', Math.round(s.topbarHeight), Math.round(topbarAt100))

// ⌘− 退一档
await sendKey('=', 'Equal')
await sendKey('=', 'Equal')
await sendKey('=', 'Equal')
await sleep(350)
s = await snap()
check('先回到 150%', s.zoom, '1.5')
await sendKey('-', 'Minus')
await sleep(350)
s = await snap()
check('⌘− → 上一档 125%', s.zoom, '1.25')

// 点比例徽标 = 100%
await clickChip()
await sleep(350)
s = await snap()
check('点 125% 徽标 → 100%', [s.zoom, s.chip], ['1', null])

// 刷新后还留着缩放（浏览器缩放也是持久的）
await sendKey('=', 'Equal')
await sendKey('=', 'Equal')
await sendKey('=', 'Equal')
await sleep(350)
s = await snap()
check('刷新前是 150%', s.zoom, '1.5')
await openHarness()
s = await snap()
check('刷新后仍是 150%', s.zoom, '1.5')

// 真实宿主的主区只有 ~1230 宽（不是 1512）：同样 200% 下顶栏不能被挤叠，正文/右栏也不能越界
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1230', '1046'], { timeout: 30_000 }).catch(() => {})
await sleep(400)
await sendKey('=', 'Equal')
await sleep(300)
await sendKey('=', 'Equal')
await sleep(350)
s = await snap()
check('1230 宿主宽 → 200%', [s.zoom, s.clientWidth], ['2', 615])
check('1230 / 200%：顶栏不挤叠', s.topbarOverlap, false)
checkTrue('1230 / 200%：无横向溢出', s.scrollWidth <= s.clientWidth + 1 && s.docWidth === s.innerWidth)
checkTrue('1230 / 200%：顶栏元素都在里面', s.topbarInside)
if (s.overlap !== null) checkTrue('1230 / 200%：正文和右侧栏不重叠', s.overlap <= 1)

// 收尾：清掉 localStorage 和缩放，恢复默认，别影响下一项回归
await sendKey('0', 'Digit0')
await sleep(250)
await js('localStorage.removeItem("dsh-media-desk:zoom"); "cleared"')
s = await snap()
check('收尾回到 100%', s.zoom, '1')
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})

if (failures.length) {
  console.error(`\n${failures.length} 项失败：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n缩放回归全部通过')
