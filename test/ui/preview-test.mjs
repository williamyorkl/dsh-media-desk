// 视觉预览弹窗回归：真人点开弹窗，量卡片/画面尺寸并截图（动效、静帧、视频、横竖两种比例）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness-preview.html', import.meta.url))
const BUILD = fileURLToPath(new URL('./build.mjs', import.meta.url))
const OUT = name => fileURLToPath(new URL(`./out/${name}`, import.meta.url))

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

const next = () => js(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '下一张')
  if (!btn) return 'missing'
  btn.click()
  return 'ok'
})()`)

const geo = () => js(`JSON.stringify((() => {
  const card = document.querySelector('.md-vasset-card')?.getBoundingClientRect()
  const stage = document.querySelector('.md-vasset-stage')?.getBoundingClientRect()
  const viewport = document.querySelector('.md-vasset-viewport')?.getBoundingClientRect()
  const frame = document.querySelector('iframe.md-vasset-frame')
  const img = document.querySelector('.md-vasset-viewport img')
  const video = document.querySelector('.md-vasset-viewport video')
  const box = frame?.getBoundingClientRect()
  return {
    title: document.querySelector('.md-vasset-head b')?.textContent ?? '',
    card: card ? [Math.round(card.width), Math.round(card.height)] : null,
    stage: stage ? [Math.round(stage.width), Math.round(stage.height)] : null,
    viewport: viewport ? [Math.round(viewport.width), Math.round(viewport.height)] : null,
    viewportFits: card && viewport ? viewport.width <= card.width + 1 && viewport.height <= card.height + 1 : false,
    onScreen: card ? card.left >= -1 && card.top >= -1 && card.right <= innerWidth + 1 && card.bottom <= innerHeight + 1 : false,
    frame: frame ? {
      design: [parseFloat(frame.style.width), parseFloat(frame.style.height)],
      box: [Math.round(box.width), Math.round(box.height)],
      scaled: frame.style.transform.startsWith('scale('),
      fits: box.left >= stage.left - 1 && box.right <= stage.right + 1 && box.top >= stage.top - 1 && box.bottom <= stage.bottom + 1,
      src: frame.getAttribute('src') ?? '',
    } : null,
    img: img ? { natural: [img.naturalWidth, img.naturalHeight], src: img.getAttribute('src') ?? '' } : null,
    video: video ? { natural: [video.videoWidth, video.videoHeight], ready: video.readyState, src: video.getAttribute('src') ?? '' } : null,
  }
})())`)

async function shot(name) {
  await run('agent-browser', ['--cdp', PORT, 'screenshot', OUT(name)], { timeout: 30_000 }).catch(() => {})
}

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先起一个带调试端口的 Chrome（browser-cdp skill），再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 180_000 })
await run('agent-browser', ['--cdp', PORT, 'open', `file://${HARNESS}?t=${Date.now()}`], { timeout: 30_000 })
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})
await sleep(500)

let g = await geo()
check('动效预览：卡片按 9:16 收窄到 460×900', g.card, [460, 900])
check('动效预览：iframe 以 1080×1920 设计尺寸加载再缩放', g.frame && JSON.stringify(g.frame.design) === JSON.stringify([1080, 1920]) && g.frame.scaled, true)
check('动效预览：完整画面落在舞台内', Boolean(g.frame?.fits), true)
check('动效预览：画面保持 9:16', g.viewport && Math.abs(g.viewport[0] / g.viewport[1] - 9 / 16) < 0.01, true)
check('动效预览：iframe 走同源相对地址', Boolean(g.frame?.src.startsWith('media-desk/files/') && !g.frame.src.startsWith('http')), true)
check('动效预览：弹窗完整在窗口内', g.onScreen, true)
await shot('preview-motion.png')

check('切到下一张：竖屏静帧', await next(), 'ok')
await sleep(500)
g = await geo()
check('静帧预览：卡片按 9:16 收窄', g.card, [460, 900])
check('静帧预览：图片真的加载出来', g.img?.natural, [756, 1344])
check('静帧预览：图片走同源相对地址', Boolean(g.img?.src.startsWith('media-desk/files/') && !g.img.src.startsWith('http')), true)
await shot('preview-image.png')

check('切到下一张：竖屏视频', await next(), 'ok')
await sleep(1200)
g = await geo()
check('视频预览：卡片按竖屏收窄', g.card, [460, 900])
check('视频预览：元数据加载出来', g.video && g.video.ready >= 1 && JSON.stringify(g.video.natural) === JSON.stringify([240, 426]), true)
check('视频预览：走同源相对地址', Boolean(g.video?.src.startsWith('out/sample.webm') && !g.video.src.startsWith('http')), true)
await shot('preview-video.png')

check('切到下一张：横屏静帧', await next(), 'ok')
await sleep(500)
g = await geo()
check('横屏预览：卡片跟着横向展开', g.card && g.card[0] === 1200 && g.card[0] > g.card[1], true)
check('横屏预览：图片真的加载出来', g.img?.natural, [1280, 720])
check('横屏预览：画面保持 16:9', g.viewport && Math.abs(g.viewport[0] / g.viewport[1] - 16 / 9) < 0.02, true)
check('横屏预览：弹窗完整在窗口内', g.onScreen, true)
await shot('preview-wide.png')

if (failures.length) {
  console.error(`\n${failures.length} 项失败`)
  process.exit(1)
}
console.log('\n全部通过')
