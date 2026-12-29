// 灵感详情标题条回归：未成稿时 72px（原 216px 的 1/3），标题旁显示帖子标签；窄屏自动换行；
// 中等宽度自动换行不裁标签；无标签时不占位；已成稿的主视觉不受影响。
// 依赖本机已开的 Chrome 调试端口（默认 9222，可用 CDP_PORT 换）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-studio.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const SHOT = fileURLToPath(new URL('./out/banner-compact.png', import.meta.url))
const SHOT_NARROW = fileURLToPath(new URL('./out/banner-narrow.png', import.meta.url))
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

const setViewport = async (w, h) => {
  await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', String(w), String(h)], { timeout: 30_000 }).catch(() => {})
  await sleep(300)
}

const snap = () => js(`return JSON.stringify((() => {
  const hero = document.querySelector('.md-tile-hero')
  const title = document.querySelector('.md-tile-hero .md-hero-title')
  const tags = document.querySelector('.md-hero-tags')
  const chips = [...document.querySelectorAll('.md-hero-tags .md-tag')]
  const box = e => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } }
  const hr = box(hero)
  const tr = box(title)
  const gr = tags ? box(tags) : { left: 0, right: 0, top: 0, bottom: 0, w: 0, h: 0 }
  return {
    compact: hero.classList.contains('is-compact'),
    heroH: hr.h,
    heroBox: hr,
    titleTag: title.tagName,
    titleFont: parseFloat(getComputedStyle(title).fontSize),
    titleH: tr.h,
    titleText: title.textContent.trim(),
    titleTagsOverlap: gr.w > 0 && tr.right > gr.left + 1 && tr.top < gr.bottom && gr.top < tr.bottom,
    tagsVisible: gr.w > 0 && gr.h > 0,
    tagsBelowTitle: gr.top >= tr.bottom - 1,
    tagsInside: gr.right <= hr.right + 1 && gr.bottom <= hr.bottom + 1,
    tagCount: chips.length,
    customCount: document.querySelectorAll('.md-hero-tags .md-tag-custom').length,
    more: document.querySelector('.md-hero-tags .md-tag-more')?.textContent ?? null,
    overflow: hero.scrollWidth > hero.clientWidth + 1 || hero.scrollHeight > hero.clientHeight + 1,
    actions: document.querySelectorAll('.md-hero-actions .md-pill').length,
  }
})())`)

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
await setViewport(1512, 1134)
await sleep(900)

// ① 常态：72px、标题旁两行标签，自定义分类在前、平台话题在后，多余的收进 +N
let m = await snap()
check('未成稿标题条是紧凑版', m.compact, true)
check('标题条高 72px（原 216px 的 1/3）', m.heroH, 72)
check('标题由 h1 呈现，字号 21px', m.titleTag + ':' + m.titleFont, 'H1:21')
check('标题和标签不重叠', m.titleTagsOverlap, false)
check('标签在标题条内完整显示', m.tagsVisible && m.tagsInside && !m.overflow, true)
check('自定义分类 2 个，其余是平台话题', m.customCount, 2)
check('标签总数（含 +N）为 10', m.tagCount, 10)
check('超出部分用 +N 收敛', m.more, '+2')
await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT], { timeout: 30_000 }).catch(() => {})

// ② 长标题：仍为 72px，两行内截断，不挤压标签
await js(`const s = window.__desk()
  const long = '终于离开纽约之后，我在三十天里重新认识了这座城市，也重新认识了自己'
  window.__setDesk({ state: { ...s.state, items: s.state.items.map(i => i.id === 'it_ny' ? { ...i, title: long } : i) } })
  return 'ok'`)
await sleep(400)
m = await snap()
check('长标题保持两行以内', m.titleH, 50)
check('长标题下标题条仍为 72px', m.heroH, 72)
check('长标题与标签不重叠、不溢出', m.titleTagsOverlap || m.overflow, false)

// ③ 无标签：右侧不占位，只剩 72px 的标题
await js(`window.__setDesk({ focusId: 'it_other' }); return 'ok'`)
await sleep(400)
m = await snap()
check('无标签灵感仍是 72px 紧凑条', m.compact && m.heroH === 72, true)
check('没有标签时不渲染标签区', m.tagCount === 0 && m.tagsVisible === false, true)

// ④ 中等宽度：标签放不下两行时自动换到标题下方，绝不裁掉
await js(`window.__setDesk({ focusId: 'it_ny' }); return 'ok'`)
await setViewport(1080, 1000)
await sleep(500)
m = await snap()
check('中等宽度仍紧凑且标签完整可见', m.compact && m.tagsVisible && m.tagsInside && !m.overflow, true)
check('中等宽度标签换到标题下方', m.tagsBelowTitle, true)

// ⑤ 窄屏：标题和标签分两行，不横向溢出
await js(`window.__setDesk({ focusId: 'it_ny' }); return 'ok'`)
await setViewport(900, 1000)
await sleep(500)
m = await snap()
check('窄屏下标题条仍紧凑', m.compact, true)
check('窄屏标签换到标题下方', m.tagsVisible && m.tagsBelowTitle, true)
check('窄屏不横向溢出', m.overflow, false)
check('窄屏标题条随标签行数自适应高度', m.heroH, h => h > 72 && h < 160)
await run('agent-browser', ['--cdp', PORT, 'screenshot', SHOT_NARROW], { timeout: 30_000 }).catch(() => {})

// ⑥ 已成稿：主视觉（统计、操作、拼贴）保持原样
await setViewport(1512, 1134)
await js(`const s = window.__desk()
  window.__setDesk({ state: { ...s.state, items: s.state.items.map(i => i.id === 'it_ny' ? { ...i, production: { status: 'done', title: 'I Finally Left New York City', article: '## 开场\\n这是已经成稿的正文。', format: 'script', shots: [], images: [], cover: null, withImages: false } } : i) } })
  return 'ok'`)
await sleep(500)
m = await snap()
check('已成稿时恢复完整主视觉', m.compact, false)
check('已成稿主视觉保留操作区', m.actions >= 7, true)
check('已成稿主视觉高度为原来的 216px', m.heroH, 216)

if (failures.length) {
  console.error(`\n${failures.length} 条没过：${failures.join('、')}`)
  process.exit(1)
}
console.log('\n全过。截图：test/ui/out/banner-compact.png、test/ui/out/banner-narrow.png')
