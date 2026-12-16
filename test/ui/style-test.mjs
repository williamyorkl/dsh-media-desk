// 风格库页面回归：博主卡 → 博主详情 → 视频拆解弹窗；再检查添加视频弹窗和窄屏不溢出。
// 依赖本机已开的 Chrome 调试端口（browser-cdp skill 的 9222，或 CDP_PORT 指定的端口）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const PAGE = fileURLToPath(new URL('./harness-style.html', import.meta.url))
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

async function open(query = '') {
  await run('agent-browser', ['--cdp', PORT, 'open', `file://${PAGE}${query}`], { timeout: 30_000 })
  await sleep(500)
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
await open()
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1100'], { timeout: 30_000 }).catch(() => {})

check('首页：两位博主、三条视频、无横向溢出', await js(`JSON.stringify({
  h1: document.querySelector('.md-slib-hero h1')?.innerText.replace(/\\n/g, ''),
  creators: document.querySelectorAll('.md-slib-creator').length,
  heroStats: [...document.querySelectorAll('.md-slib-hero-stats span')].map(e => e.innerText),
  overflow: document.documentElement.scrollWidth > window.innerWidth
})`), {
  h1: '收藏博主，拆解他们怎么拍出爆款。',
  creators: 2,
  heroStats: ['2 位博主', '3 条视频', '1 条已拆解'],
  overflow: false,
})

await js(`document.querySelectorAll('.md-slib-creator')[0].click(); 'ok'`)
await sleep(250)
check('博主详情：两条视频，状态各一，主页与添加按钮都在', await js(`JSON.stringify({
  name: document.querySelector('.md-slib-profile h1')?.innerText,
  videos: [...document.querySelectorAll('.md-slib-video-card')].map(e => e.querySelector('strong')?.innerText),
  statuses: [...document.querySelectorAll('.md-slib-status')].map(e => e.innerText),
  actions: [...document.querySelectorAll('.md-slib-profile-actions .md-btn')].map(e => e.innerText.trim()),
})`), {
  name: '阿哲不加班',
  videos: ['为什么你越努力越焦虑', '今天只做三件事'],
  statuses: ['已拆解', '待拆解'],
  actions: ['打开主页', '添加视频'],
})

check('博主详情：导入时匹配到的已有灵感会列在博主名下', await js(`JSON.stringify({
  count: document.querySelectorAll('.md-slib-insp').length,
  title: document.querySelector('.md-slib-insp-copy strong')?.innerText,
  stats: [...document.querySelectorAll('.md-slib-profile-stats span')].map(e => e.innerText),
  button: [...document.querySelectorAll('.md-slib-inspirations .md-pill')].map(e => e.innerText.trim()),
})`), {
  count: 1,
  title: '马年快过去了，放自己一马',
  stats: ['2 条视频', '1 条已拆解', '1 条关联灵感', '834.1万 粉丝'],
  button: ['重新匹配'],
})

await js(`document.querySelectorAll('.md-slib-video-card')[0].click(); 'ok'`)
await sleep(300)
check('视频拆解：四块内容、爆点/共鸣/结构/表达都有数据', await js(`JSON.stringify({
  title: document.querySelector('.md-slib-dialog-title')?.innerText,
  sections: [...document.querySelectorAll('.md-slib-section-head h3')].map(e => e.innerText),
  viral: document.querySelectorAll('.md-slib-burst').length,
  resonance: document.querySelectorAll('.md-slib-resonance').length,
  structure: document.querySelectorAll('.md-slib-structure-list li').length,
  expression: document.querySelectorAll('.md-slib-expression article').length,
  foot: document.querySelector('.md-slib-analysis-foot')?.innerText.includes('AI 归纳'),
  overflow: document.documentElement.scrollWidth > window.innerWidth,
})`), {
  title: '为什么你越努力越焦虑',
  sections: ['哪一段爆', '哪一段引起共鸣', '视频结构', '表达方式'],
  viral: 2,
  resonance: 1,
  structure: 3,
  expression: 4,
  foot: true,
  overflow: false,
})

await js(`document.querySelectorAll('.md-slib-time')[1].click(); 'ok'`)
await sleep(150)
const at = await js(`document.querySelector('.md-slib-player video')?.currentTime ?? -1`)
check('点段落的起止时间，播放器跳到这一段', Number(at) >= 8 && Number(at) < 9, true)

await js(`document.querySelector('.md-dialog-head .md-icon-btn')?.click(); 'ok'`)
await sleep(200)
await js(`document.querySelector('.md-slib-profile-actions .is-primary')?.click(); 'ok'`)
await sleep(250)
check('添加视频：默认是单条 Post，当前博主已被选中', await js(`JSON.stringify({
  tabs: [...document.querySelectorAll('.md-capture-tabs button')].map(e => e.innerText),
  active: document.querySelector('.md-capture-tabs button.is-on')?.innerText,
  labels: [...document.querySelectorAll('.md-dialog .md-field > span')].map(e => e.innerText),
  owner: document.querySelector('.md-dialog select')?.value,
})`), {
  tabs: ['博主主页', '单条 Post'],
  active: '单条 Post',
  labels: ['视频链接', '挂到哪个博主', '视频标题（可选）'],
  owner: 'cr_1',
})

// 复制来的整段分享文案可以填进主页输入框；不会被浏览器 type=url 的「请输入网址」拦住
await js(`document.querySelectorAll('.md-capture-tabs button')[0].click(); 'ok'`)
await sleep(150)
await js(`(() => {
  const input = document.querySelector('.md-dialog .md-field input')
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  set.call(input, '点击链接或复制口令查看Ta的主页>> https://xhslink.com/o/6dmbVQP6NDL')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return 'ok'
})()`)
await sleep(150)
check('主页输入框是文本输入，整段分享文案不会触发网址校验', await js(`JSON.stringify((() => {
  const input = document.querySelector('.md-dialog .md-field input')
  return { type: input?.type, valid: input?.validity.valid, value: input?.value.includes('xhslink.com') }
})())`), { type: 'text', valid: true, value: true })
await js(`document.querySelector('.md-dialog-head .md-icon-btn')?.click(); 'ok'`)
await sleep(150)

// 窄屏：详情页和拆解弹窗不能横向溢出
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '430', '900'], { timeout: 30_000 }).catch(() => {})
await open()
await sleep(250)
check('窄屏首页不横向溢出', await js(`document.documentElement.scrollWidth > window.innerWidth`), false)
await js(`document.querySelectorAll('.md-slib-creator')[0].click(); 'ok'`)
await sleep(200)
await js(`document.querySelectorAll('.md-slib-video-card')[0].click(); 'ok'`)
await sleep(250)
check('窄屏视频拆解弹窗不横向溢出，弹窗在视口内', await js(`JSON.stringify({
  overflow: document.documentElement.scrollWidth > window.innerWidth,
  dialog: (()=>{const r=document.querySelector('.md-dialog')?.getBoundingClientRect(); return r ? r.right <= window.innerWidth + 1 && r.left >= -1 : false})(),
})`), { overflow: false, dialog: true })

await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1100'], { timeout: 30_000 }).catch(() => {})
if (failures.length) {
  console.error(`\n${failures.length} 项失败：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n风格库页面回归全部通过')
