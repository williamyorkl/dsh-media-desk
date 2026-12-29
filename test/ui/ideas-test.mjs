// 灵感墙筛选回归：素材看板里的内容（含旧「两用」数据）不能漏进灵感看板。
// 依赖本机已开的 Chrome 调试端口（默认 9222，可用 CDP_PORT 换）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-ideas.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const SHOT = fileURLToPath(new URL('./out/idea-board.png', import.meta.url))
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
    try { value = JSON.parse(value) } catch { break }
  }
  return value
}

const failures = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`}`)
  if (!ok) failures.push(name)
}

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await sleep(1200)

const titles = await js(`return JSON.stringify([...document.querySelectorAll('.md-node')].map(node => node.textContent.trim()))`)
check('灵感墙只显示真正的灵感（2 条）', titles.length, 2)
check('素材看板内容不进灵感墙', titles.some(title => title.includes('只属于素材看板') || title.includes('历史两用数据')), false)
check('只显示自己记的灵感，导入内容不进墙', titles.some(title => title.includes('从账号导入的已发内容')), false)
check('老数据无 pools 仍算灵感', titles.some(title => title.includes('老数据没有 pools')), true)
check('侧栏「全部灵感」计数不含素材', await js(`return document.querySelector('.md-rail-all b')?.textContent ?? ''`), 2)

await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT], { timeout: 30_000 }).catch(() => {})

if (failures.length) {
  console.error(`\n${failures.length} 条没过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全过。截图：test/ui/out/idea-board.png')
