// 灵感详情分享回归：顶栏分享按钮 → 生成分享弹窗 → 链接自动复制 / 手动复制 / 本地临时文件路径。
// 依赖本机已开的 Chrome 调试端口（默认 9222，可用 CDP_PORT 换）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-studio.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const SHOT = fileURLToPath(new URL('./out/share-dialog.png', import.meta.url))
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
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    实际 ${JSON.stringify(actual)}`}`)
  if (!ok) failures.push(name)
}

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await sleep(1000)

// 顶部按钮存在，点击后自动把短链写进剪贴板并弹出结果
check('顶栏有分享按钮', await js(`return JSON.stringify({ text: document.querySelector('.md-share-btn')?.textContent.trim(), icon: Boolean(document.querySelector('.md-share-btn svg')) })`), { text: '分享', icon: true })
await js(`Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { (window.__copied ||= []).push(text) } }, configurable: true }); return 'ok'`)
await js(`document.querySelector('.md-share-btn').click(); return 'ok'`)
await sleep(400)

const snap = () => js(`return JSON.stringify((() => {
  const dialog = document.querySelector('.md-dialog')
  if (!dialog) return null
  const inputs = [...dialog.querySelectorAll('.md-share-row input')].map(input => input.value)
  return {
    title: dialog.querySelector('.md-dialog-head h2')?.textContent.trim(),
    lead: dialog.querySelector('.md-share-lead')?.textContent.trim(),
    inputs,
    facts: dialog.querySelector('.md-share-facts')?.textContent.replace(/\\s+/g, ' ').trim(),
    note: dialog.querySelector('.md-field small')?.textContent.trim(),
    buttons: [...dialog.querySelectorAll('button')].map(button => button.textContent.trim()).filter(Boolean),
    toast: document.querySelector('.md-toast')?.textContent.trim() ?? '',
  }
})())`)

let dialog = await snap()
check('点击后打开分享弹窗', dialog?.title, '分享给 Agent')
check('弹窗里的短链正确', dialog?.inputs?.[0], 'http://127.0.0.1:63087/media-desk/share/AbCdEf12345')
check('生成后自动复制短链', await js(`return JSON.stringify(window.__copied || [])`), ['http://127.0.0.1:63087/media-desk/share/AbCdEf12345'])
check('展示包含的内容与有效期', dialog?.facts, text => text.includes('包含视频 1 · 图片 1 · 逐字稿 4 段') && text.includes('有效期至'))
check('展示本地临时文件路径', dialog?.inputs?.[1], '/tmp/dsh-media-desk-shares/AbCdEf12345/content.md')
check('提示默认 Markdown 与 JSON 入口', dialog?.note, '默认返回 Markdown 全文；结构化 JSON 用链接加 ?format=json。')
check('弹窗有复制链接 / 复制路径 / 关闭按钮', dialog?.buttons?.includes('复制链接') && dialog?.buttons?.includes('复制路径') && dialog?.buttons?.includes('关闭'), true)
await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT], { timeout: 30_000 }).catch(() => {})

// 手动再点一次复制路径
await js(`[...document.querySelectorAll('.md-dialog button')].find(button => button.textContent.trim() === '复制路径').click(); return 'ok'`)
await sleep(200)
check('复制路径写入剪贴板', await js(`return JSON.stringify(window.__copied || [])`), ['http://127.0.0.1:63087/media-desk/share/AbCdEf12345', '/tmp/dsh-media-desk-shares/AbCdEf12345/content.md'])

// 关闭弹窗
await js(`[...document.querySelectorAll('.md-dialog button')].find(button => button.textContent.trim() === '关闭').click(); return 'ok'`)
await sleep(250)
check('关闭后弹窗消失', await js(`return document.querySelector('.md-dialog') === null`), true)

if (failures.length) {
  console.error(`\n${failures.length} 条没过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全过。截图：test/ui/out/share-dialog.png')
