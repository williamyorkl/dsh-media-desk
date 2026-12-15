// 视频稿 review 的点击回归：成片和镜头表左右并排，点时间节点播放器真的跳过去、接着播。
// 依赖本机已开的 Chrome 调试端口（默认 9222，可用 CDP_PORT 换），和 click-test 一样。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-video.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const SHOT = fileURLToPath(new URL('./out/video-review.png', import.meta.url))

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
  await sleep(600)
}

async function js(expression) {
  const { stdout } = await run('agent-browser', ['--cdp', PORT, 'eval', `(() => { ${expression} })()`], { timeout: 30_000 })
  const text = String(stdout).trim().split('\n').filter(Boolean).at(-1) ?? ''
  // agent-browser 会把结果再 JSON 编码一层：先解外层，再解里面那层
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

/** 点完等一拍，React 重渲染和 seek 都不是同步的。 */
async function settle(ms = 250) { await sleep(ms) }

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await open(`file://${HARNESS}?t=${Date.now()}`)
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await settle(300)

// 打开「剪辑」阶段（成片 + 审片 + 镜头表）
const opened = await js(`
  const btn = [...document.querySelectorAll('.md-flow-step')].find(b => b.querySelector('b')?.textContent.trim() === '剪辑')
  if (!btn) return 'missing'
  btn.click()
  return 'ok'
`)
check('流程条有「剪辑」步骤', opened, 'ok')
await settle(500)
check('点开后有剪辑面板', await js(`return Boolean(document.querySelector('.md-video-panel'))`), true)
check('镜头表渲染出来了', await js(`return document.querySelectorAll('.md-shot-head').length`), 3)

// 布局：成片一列、镜头表一列，并排且镜头表更宽
const geo = await js(`
  const box = (sel) => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null }
  const stage = box('.md-video-stage')
  const script = box('.md-video-script')
  const panel = box('.md-post-side')
  const editor = box('.md-post-editor')
  if (!stage || !script) return JSON.stringify({ missing: true })
  return JSON.stringify({
    sideBySide: Math.round(stage.right) <= Math.round(script.left) + 1 && Math.abs(stage.top - script.top) <= 1,
    stageW: Math.round(stage.width),
    scriptW: Math.round(script.width),
    scriptWider: script.width > stage.width + 100,
    panelW: Math.round(panel.width),
    editorW: Math.round(editor.width),
  })
`)
console.log('   布局：', geo)
check('成片和镜头表左右并排', geo.sideBySide, true)
check('镜头表比成片那列宽', geo.scriptWider, true)
check('面板比原来的 460 宽', geo.panelW > 600, true)
check('草稿区还留得下字', geo.editorW >= 380, true)

// 右侧只留章节标题，细节默认收起；当前章节有单独预览
check('右侧章节细节默认收起', await js(`
  return [...document.querySelectorAll('.md-seg-details')].every(el => getComputedStyle(el).display === 'none')
`), true)
check('右侧有当前章节预览', await js(`return Boolean(document.querySelector('.md-chapter-now video'))`), true)
await js(`document.querySelector('.md-seg-toggle')?.click(); return 'ok'`)
await settle()
check('点「改这一段」才展开细节', await js(`
  const el = document.querySelector('.md-seg-details')
  return Boolean(el) && getComputedStyle(el).display !== 'none'
`), true)

// 时间节点：每段一个、每镜一个，文字和 plan 对得上
const times = await js(`
  const plan = window.__plan
  return JSON.stringify({
    segs: [...document.querySelectorAll('.md-shot-head')].map(b => b.querySelector('time')?.textContent ?? ''),
    shots: [...document.querySelectorAll('.md-shot-time')].map(b => b.textContent.trim()),
    enabled: [...document.querySelectorAll('.md-shot-time')].every(b => !b.disabled),
    planShots: plan.segments.reduce((sum, seg) => sum + seg.shots.length, 0),
  })
`)
check('段标题上的时间都在', times.segs, ['0:00', '0:03', '0:08'])
check('每个镜头一个时间节点', times.shots.length, times.planShots)
check('有片子时时间节点可点', times.enabled, true)

const plan = await js(`return JSON.stringify(window.__plan)`)

// 点片段 2 的标题：跳到这一段的起点，并且开始播
await js(`document.querySelectorAll('.md-shot-head')[1].click(); return 'ok'`)
await settle(600)
const afterSeg = await js(`
  const v = document.querySelector('.md-video-result video')
  return JSON.stringify({ t: v.currentTime, d: v.duration, paused: v.paused, ready: v.readyState })
`)
check('播放器拿到成片', afterSeg.ready >= 1, true)
check('点片段 2 跳到 0:02.5 附近', Math.abs(afterSeg.t - plan.segments[1].startMs / 1000) < 1.2, true)
check('跳完接着播', afterSeg.paused, false)

// 暂停后点某一镜：跳到这一镜的触发点
const target = plan.segments[2].shots[0].atMs / 1000
const shotIndex = plan.segments[0].shots.length + plan.segments[1].shots.length
await js(`document.querySelector('.md-video-result video').pause(); return 'ok'`)
await js(`document.querySelectorAll('.md-shot-time')[${shotIndex}].click(); return 'ok'`)
await settle(400)
const afterShot = await js(`
  const v = document.querySelector('.md-video-result video')
  return JSON.stringify({ t: v.currentTime, paused: v.paused })
`)
check('点片段 3 的镜头跳到 0:08.4 附近', Math.abs(afterShot.t - target) < 0.5, true)
check('点完自动播起来', afterShot.paused, false)

// 高亮：播放头所在的段和镜亮着
const lit = await js(`
  const rows = [...document.querySelectorAll('.md-shot-list > li.is-on')]
  return JSON.stringify({
    segs: rows.length,
    title: rows[0]?.querySelector('.md-shot-head b')?.textContent ?? '',
    shots: rows[0] ? rows[0].querySelectorAll('ul li.is-on').length : 0,
  })
`)
check('只有当前这一段亮着', lit.segs, 1)
check('亮的是片段 3', String(lit.title).includes('片段 3'), true)
check('当前这一镜也亮着', lit.shots, 1)

// 真的在播：时间往前走
const t1 = Number(await js(`return document.querySelector('.md-video-result video').currentTime`))
await sleep(800)
const t2 = Number(await js(`return document.querySelector('.md-video-result video').currentTime`))
check('播放器在走', t2 > t1 + 0.2, true)

// 截图留给人看
await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT], { timeout: 30_000 }).catch(() => {})

// 没成片时：左边是占位，时间节点不能点，点了也不炸
await js(`
  const state = window.__desk().state
  window.__seed({ state: { ...state, posts: state.posts.map(row => ({ ...row, videoRender: null })) } })
  return 'ok'
`)
await settle(400)
const empty = await js(`
  document.querySelectorAll('.md-shot-time')[0].click()
  return JSON.stringify({
    placeholder: Boolean(document.querySelector('.md-video-stage-empty')),
    player: Boolean(document.querySelector('.md-video-result video')),
    disabled: [...document.querySelectorAll('.md-shot-time')].every(b => b.disabled),
  })
`)
check('没成片：左边是占位', empty.placeholder, true)
check('没成片：不放播放器', empty.player, false)
check('没成片：时间节点点不了', empty.disabled, true)

if (failures.length) {
  console.error(`\n${failures.length} 条没过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全过。截图：test/ui/out/video-review.png')
