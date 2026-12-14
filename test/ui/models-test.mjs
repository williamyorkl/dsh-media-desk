// 模型选择器点击回归：初稿模型列表里要有 DeepSeek-V4.1-Flash 1214，点了真的写进设置。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-models.html', import.meta.url))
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

async function open(url) {
  await run('agent-browser', ['--cdp', PORT, 'open', url], { timeout: 30_000 })
  await sleep(500)
}

async function js(expression) {
  const { stdout } = await run('agent-browser', ['--cdp', PORT, 'eval', expression], { timeout: 30_000 })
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

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先按 browser-cdp skill 起一个带调试端口的 Chrome，再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 120_000 })
await open(`file://${HARNESS}?t=${Date.now()}`)
await sleep(400)

const buttons = await js(`JSON.stringify([...document.querySelectorAll('.md-presets button')].map(b => b.textContent.trim()))`)
check('初稿模型里出现 DeepSeek-V4.1-Flash 1214', buttons.filter(label => label === 'DeepSeek-V4.1-Flash 1214').length, 2)
check('模型列表里也出现 Gemini', buttons.includes('Gemini 4 Neon'), true)
const labels = await js(`JSON.stringify([...document.querySelectorAll('.md-form .md-field > span')].map(e => e.textContent.trim()))`)
check('弹窗里分清了助手模型和指定初稿模型', labels.includes('助手模型') && labels.includes('指定初稿模型（Harness）'), true)

const clicked = await js(`(() => {
  const matches = [...document.querySelectorAll('.md-presets button')].filter(b => b.textContent.trim() === 'DeepSeek-V4.1-Flash 1214')
  const target = matches.at(-1)
  if (!target) return 'missing'
  target.click()
  return 'ok'
})()`)
check('能点到初稿用的 DeepSeek 按钮', clicked, 'ok')
await sleep(300)

const draft = await js(`JSON.stringify(window.__desk().settings.draft)`)
check('点选后设置固定为 DeepSeek 初稿', [draft.backend, draft.provider, draft.model], ['harness', 'deepseek-account', 'deepseek-flash'])
check('弹窗点完收起', await js(`window.__desk().modelPickOpen`), false)

// 重新打开选择器，确认提示和选中态都跟着 DeepSeek 走
await js(`window.__setDesk({ modelPickOpen: true })`)
await sleep(400)
const state = await js(`JSON.stringify({
  hint: [...document.querySelectorAll('.md-form small')].map(e => e.textContent).join(' | '),
  on: [...document.querySelectorAll('.md-presets button.is-on')].map(b => b.textContent.trim()),
})`)
check('提示这次初稿就用 DeepSeek', state.hint.includes('这次初稿会用 DeepSeek-V4.1-Flash · 思考 max'), true)
check('DeepSeek 初稿按钮是选中态', state.on.includes('DeepSeek-V4.1-Flash 1214'), true)

if (failures.length) {
  console.error(`\n${failures.length} 项未通过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全部通过')
