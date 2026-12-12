// 灵感墙的拖动回归：相关模式下拖卡片要真的动、松手不许弹回去，Esc 能收起相关视图。
// 依赖本机已开的 Chrome 调试端口（默认 9222，可用 CDP_PORT 换）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-home.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const SHOT = fileURLToPath(new URL('./out/home-related.png', import.meta.url))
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
  const { stdout } = await run('agent-browser', ['--cdp', PORT, 'eval', `(async () => { ${expression} })()`], { timeout: 30_000 })
  const text = String(stdout).trim().split('\n').filter(Boolean).at(-1) ?? ''
  let value = text
  for (let i = 0; i < 2 && typeof value === 'string'; i += 1) {
    try {
      value = JSON.parse(value)
    } catch {
      break
    }
  }
  return value
}

const failures = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`}`)
  if (!ok) failures.push(name)
}

/** 用真的 pointer 事件拖一张卡（和真机上一样走 stage 的 pointerdown + window 的 move/up）。 */
const drag = (find, dx = 150, dy = 90) => js(`
  const node = ${find}
  if (!node) return JSON.stringify({ missing: true })
  const card = node.querySelector('.md-card') || node
  const r = card.getBoundingClientRect()
  const x = r.left + 30
  const y = r.top + 30
  const send = (type, el, cx, cy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 21, isPrimary: true }))
  const before = { left: node.style.left, top: node.style.top }
  send('pointerdown', card, x, y)
  await new Promise(done => setTimeout(done, 30))
  for (let i = 1; i <= 5; i += 1) {
    send('pointermove', window, x + ${dx} * i / 5, y + ${dy} * i / 5)
    await new Promise(done => setTimeout(done, 30))
  }
  send('pointerup', window, x + ${dx}, y + ${dy})
  await new Promise(done => setTimeout(done, 600))
  const dropped = { left: node.style.left, top: node.style.top }
  await new Promise(done => setTimeout(done, 1400))
  return JSON.stringify({ before, dropped, later: { left: node.style.left, top: node.style.top } })
`)

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await sleep(1200)

check('相关视图在', await js(`return Boolean(document.querySelector('.md-hero-related'))`), true)
check('相关卡片都在（3 条 + 新的那条）', await js(`return document.querySelectorAll('.md-node.is-related').length`), 4)

// 拖「相关」那一圈里的卡片：以前松手就被塞回原处
const related = await drag(`document.querySelector('.md-node.is-related')`)
check('相关卡片拖得动', related.before.left !== related.dropped.left || related.before.top !== related.dropped.top, true)
check('松手不弹回去', related.dropped, related.later)

// 新记下的那条（related.newId）也不能被拴住
const fresh = await drag(`[...document.querySelectorAll('.md-node')].find(node => node.textContent.includes('马基雅维利'))`)
check('新卡片拖得动', fresh.before.left !== fresh.dropped.left || fresh.before.top !== fresh.dropped.top, true)
check('新卡片松手也不弹回去', fresh.dropped, fresh.later)

// 拖过之后镜头不要把人拽走
const camera = await js(`return document.querySelector('.md-world').style.transform`)
await sleep(900)
check('镜头没被重新构图', await js(`return document.querySelector('.md-world').style.transform`), camera)

// Esc 收起相关视图
await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'ok'`)
await sleep(600)
check('Esc 收起相关视图', await js(`return Boolean(document.querySelector('.md-hero-related'))`), false)

await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT], { timeout: 30_000 }).catch(() => {})

if (failures.length) {
  console.error(`\n${failures.length} 条没过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全过。截图：test/ui/out/home-related.png')
