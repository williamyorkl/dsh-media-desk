// 页面点击回归：起一个静态页面挂真组件 + 假 desk，用 CDP 真的点，断言 DOM 和计数。
// 依赖本机已开的 Chrome 调试端口（browser-cdp skill 的 9222）。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PORT = process.env.CDP_PORT || '9222'
const HARNESS = fileURLToPath(new URL('./harness.html', import.meta.url))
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

const clickTab = index => js(`(() => { document.querySelectorAll('.md-post-tabs button')[${index}].click(); return 'ok' })()`)
const clickStage = label => js(`(() => {
  const b = [...document.querySelectorAll('.md-flow-step')].find(x => x.querySelector('b')?.textContent.trim() === ${JSON.stringify(label)})
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
const state = () => js(`JSON.stringify({
  tabs: [...document.querySelectorAll('.md-post-tabs button')].map(b => b.textContent.trim()),
  rows: [...document.querySelectorAll('.md-post-ref-head span')].map(e => e.textContent),
  picker: [...document.querySelectorAll('.md-post-add-list button')].map(b => b.textContent.trim()),
})`)
const clickPicker = keyword => js(`(() => {
  const el = [...document.querySelectorAll('.md-post-add-list button')].find(b => b.textContent.includes(${JSON.stringify(keyword)}))
  if (!el) return 'missing'
  el.click()
  return 'ok'
})()`)
const clickRemove = keyword => js(`(() => {
  const row = [...document.querySelectorAll('.md-post-ref')].find(r => r.textContent.includes(${JSON.stringify(keyword)}))
  if (!row) return 'missing'
  row.querySelector('.md-post-ref-del').click()
  return 'ok'
})()`)

const failures = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`}`)
  if (!ok) failures.push(name)
}

/** 点完等一拍，React 重渲染不是同步的。 */
async function settle() { await sleep(250) }

if (!(await cdpAlive())) {
  console.error(`没有检测到 CDP（127.0.0.1:${PORT}）。先按 browser-cdp skill 起一个带调试端口的 Chrome，再跑。`)
  process.exit(2)
}

await run(process.execPath, [BUILD], { timeout: 120_000 })
await open(`file://${HARNESS}?t=${Date.now()}`)
await run('agent-browser', ['--cdp', PORT, 'set', 'viewport', '1512', '1134'], { timeout: 30_000 }).catch(() => {})

let s = await state()
check('初始：参考 2 / 片源 0', s.tabs, ['参考 2', '片源 0', '标注 0'])
check('初始：参考里两条', s.rows, ['一篇文章', '一条电影切片'])

await clickTab(1) // 片源
await settle()
s = await state()
check('片源页：空的', s.rows, [])
check('片源页：有视频的都能挑（含参考里那条）', s.picker, ['一条电影切片youtube', '另一条片源youtube'])

await clickPicker('一条电影切片')
await settle()
s = await state()
check('加进片源：片源 1，参考不动', s.tabs, ['参考 2', '片源 1', '标注 0'])
check('加进片源：列表里出现了', s.rows, ['一条电影切片'])

// 这就是之前的 bug：从片源删，参考也跟着没了
await clickRemove('一条电影切片')
await settle()
s = await state()
check('从片源删：片源 0，参考还是 2', s.tabs, ['参考 2', '片源 0', '标注 0'])

await clickTab(0) // 参考
await settle()
s = await state()
check('回参考：那条还在', s.rows, ['一篇文章', '一条电影切片'])

// 反过来：加进参考，再从参考删，片源不受影响
await clickTab(1)
await settle()
await clickPicker('一条电影切片')
await settle()
await clickTab(0)
await settle()
s = await state()
check('前置：参考 2 / 片源 1', s.tabs, ['参考 2', '片源 1', '标注 0'])
check('参考页的候选里不该再有它', s.picker.includes('一条电影切片youtube'), false)

await clickRemove('一条电影切片')
await settle()
s = await state()
check('从参考删：参考 1，片源还是 1', s.tabs, ['参考 1', '片源 1', '标注 0'])
check('从参考删：参考列表少一条', s.rows, ['一篇文章'])

await clickTab(1)
await settle()
s = await state()
check('片源页：那条还在', s.rows, ['一条电影切片'])

// 视频稿：把剪辑卡贴进去、保存，落到帖子上
const CARD = `# 【剪辑卡】测试

[片段 01｜开篇]
- 口播：第一段。
- 画面：使用《一条电影切片》素材——抬头看；念到“第一段”时，快闪 0.5 秒。
- 字幕/音效：高亮【测试】。

[片段 02｜收尾]
- 口播：第二段。
- 画面：切《一条电影切片》的远景。
`
check('六步流程条存在', await js(`document.querySelectorAll('.md-flow-step').length`), 6)
check('点「视频稿」进入视频稿面板', await clickStage('视频稿'), 'ok')
await settle()
check('视频稿面板打开', await js(`document.querySelectorAll('.md-video-panel').length`), 1)

await run('agent-browser', ['--cdp', PORT, 'fill', '.md-video-input', CARD], { timeout: 30_000 })
await settle()
await js(`(() => {
  const b = [...document.querySelectorAll('.md-video-head button')].find(x => x.textContent.includes('保存'))
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
await settle()
const card = await js(`window.__desk().state.posts[0].videoCard?.raw ?? ''`)
check('卡片原文存进帖子', card.includes('片段 01｜开篇'), true)
check('片段计数', String(await js(`document.querySelector('.md-video-head small')?.textContent ?? ''`)).startsWith('2 个片段'), true)

// 解析：本地拆卡 → 两段两镜 + 素材绑上
await js(`(() => {
  const b = [...document.querySelectorAll('.md-video-head button')].find(x => x.textContent.trim() === '拆成分镜')
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
await settle()
await sleep(300)
const plan = await js(`JSON.stringify(window.__desk().state.posts[0].videoPlan ?? null)`)
check('解析结果落库：两段', plan?.segments?.length, 2)
check('解析：素材《一条电影切片》绑上了', plan?.refs?.[0]?.itemId, 'it_mov')
check('解析：镜头数 2', await js(`document.querySelectorAll('.md-shot-list > li').length`), 2)
check('解析：素材绑定行是已绑定状态', await js(`document.querySelectorAll('.md-ref-row.is-ok').length`), 1)
check('分镜页签已选中', await js(`document.querySelector('.md-video-tabs button.is-on')?.textContent ?? ''`), '分镜2')

// 场景：点「场景」展开缩略图
await js(`(() => {
  const b = document.querySelector('.md-shot-scene')
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
await settle()
await sleep(300)
check('场景条展开', await js(`document.querySelectorAll('.md-scene-strip').length`), 1)
check('场景条有缩略图位', await js(`document.querySelectorAll('.md-scene-strip > button').length`), 2)

// 成片区：能打开/重新导出
check('点「剪辑」进入成片与审片', await clickStage('剪辑'), 'ok')
await settle()
check('成片播放器在', await js(`document.querySelectorAll('.md-video-result video').length`), 1)
check('成片按钮两个', await js(`document.querySelectorAll('.md-video-result-bar button').length`), 2)
await js(`(() => {
  const b = [...document.querySelectorAll('.md-video-result-bar button')].find(x => x.textContent.includes('重新导出'))
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
await settle()
await sleep(300)
check('重新导出后没报错', await js(`document.querySelectorAll('.md-video-build.is-error').length`), 0)

// Antigravity 成果自动导入：点一下按导出目录的指引识别，不用选文件
check('点「收集」回到收集面板', await clickStage('收集'), 'ok')
await settle()
await clickTab(0)
await settle()
await js(`(() => { document.querySelector('.md-collect-advanced > summary')?.click(); return 'ok' })()`)
await settle()
await js(`(() => {
  const b = [...document.querySelectorAll('.md-post-suggest button')].find(x => x.textContent.includes('导入 AntiGravity 成果'))
  if (!b) return 'missing'
  b.click()
  return 'ok'
})()`)
await settle()
await sleep(300)
check('自动导入：标题和正文更新', await js(`JSON.stringify((() => { const p = window.__desk().state.posts[0]; return [p.title, p.draft] })())`), ['导入标题', '导入的第一段。\n\n导入的第二段。'])
check('自动导入：视频稿原文存进去', String(await js(`window.__desk().state.posts[0].videoCard?.raw ?? ''`)).includes('第 1 段 · 开场'), true)
check('自动导入：两段解析落库', await js(`window.__desk().state.posts[0].videoPlan?.segments?.length ?? 0`), 2)
check('自动导入：没有弹出选择文件面板', await js(`document.querySelectorAll('.md-ag-import').length`), 0)
check('自动导入：自动打开视频稿面板', await js(`document.querySelectorAll('.md-video-panel').length`), 1)
check('自动导入：段落的视觉卡显示缩略图', await js(`document.querySelectorAll('.md-shot-vasset img').length`), 1)
check('自动导入：段落级资产标成「整段视觉」', await js(`document.querySelectorAll('.md-slot-kind.is-wide').length`), 2)
check('每段有产物的视觉卡都能点开预览', await js(`document.querySelectorAll('.md-vasset-open').length`), 2)

await js(`(() => { document.querySelectorAll('.md-vasset-open')[0]?.click(); return 'ok' })()`)
await settle()
await sleep(200)
check('预览静帧：弹窗里显示大图', await js(`document.querySelectorAll('.md-vasset-modal .md-vasset-stage img').length`), 1)
check('预览静帧：图片真的加载出来', await js(`document.querySelector('.md-vasset-modal .md-vasset-stage img')?.naturalWidth ?? 0`), 756)
check('预览弹窗能前后翻这段素材', await js(`document.querySelector('.md-vasset-count')?.textContent ?? ''`), '1 / 2')
const stillGeo = await js(`JSON.stringify((() => {
  const card = document.querySelector('.md-vasset-card')?.getBoundingClientRect()
  return card ? { width: Math.round(card.width), height: Math.round(card.height) } : null
})())`)
check('静帧预览：弹窗跟着竖屏素材收窄，不是 900 大方框', stillGeo && stillGeo.width === 460 && stillGeo.height === 900, true)
await js(`(() => { document.querySelector('.md-vasset-head .md-icon-btn')?.click(); return 'ok' })()`)
await settle()
check('关闭预览弹窗', await js(`document.querySelectorAll('.md-vasset-modal').length`), 0)

await js(`(() => { document.querySelectorAll('.md-vasset-open')[1]?.click(); return 'ok' })()`)
await settle()
check('预览动效：弹窗里是 HTML iframe', await js(`document.querySelectorAll('.md-vasset-modal iframe.md-vasset-frame').length`), 1)
check('动效 iframe 带 sandbox', await js(`document.querySelector('.md-vasset-modal iframe.md-vasset-frame')?.getAttribute('sandbox') ?? ''`), 'allow-scripts')
const motionGeo = await js(`JSON.stringify((() => {
  const card = document.querySelector('.md-vasset-card')?.getBoundingClientRect()
  const stage = document.querySelector('.md-vasset-stage')?.getBoundingClientRect()
  const frame = document.querySelector('.md-vasset-modal iframe.md-vasset-frame')
  const box = frame?.getBoundingClientRect()
  if (!card || !stage || !frame || !box) return null
  return {
    card: [Math.round(card.width), Math.round(card.height)],
    frame: [Math.round(box.width), Math.round(box.height)],
    ratio: Math.round((box.width / box.height) * 1000) / 1000,
    design: [parseFloat(frame.style.width), parseFloat(frame.style.height)],
    scaled: frame.style.transform.startsWith('scale('),
    fits: box.left >= stage.left - 1 && box.right <= stage.right + 1 && box.top >= stage.top - 1 && box.bottom <= stage.bottom + 1,
    src: frame.getAttribute('src') ?? '',
  }
})())`)
check('动效预览：弹窗按 9:16 收窄', motionGeo && motionGeo.card[0] === 460 && motionGeo.card[1] === 900, true)
check('动效预览：iframe 以 1080×1920 设计尺寸加载后再缩放', motionGeo && JSON.stringify(motionGeo.design) === JSON.stringify([1080, 1920]) && motionGeo.scaled, true)
check('动效预览：缩放后的完整画面落在舞台内', Boolean(motionGeo?.fits), true)
check('动效预览：画面保持竖屏比例', Boolean(motionGeo) && Math.abs(motionGeo.ratio - 0.5625) < 0.02, true)
check('动效预览：iframe 走同源相对地址', Boolean(motionGeo) && motionGeo.src.startsWith('media-desk/files/') && !motionGeo.src.startsWith('http'), true)
await run('agent-browser', ['--cdp', PORT, 'screenshot', fileURLToPath(new URL('./out/vasset-motion.png', import.meta.url))], { timeout: 30_000 }).catch(() => {})
await js(`(() => { document.querySelector('.md-vasset-head .md-icon-btn')?.click(); return 'ok' })()`)

// 六步流程：拆解与立意 / 情绪节拍 / 按片段修改
check('点「拆解」进入拆解与立意', await clickStage('拆解'), 'ok')
await settle()
check('拆解面板有核心命题输入框', await js(`document.querySelectorAll('#md-thesis').length`), 1)
check('拆解面板列出了参考拆出的观点', await js(`document.querySelectorAll('.md-decompose-add').length`), 1)
await js(`(() => { document.querySelector('.md-decompose-add')?.click(); return 'ok' })()`)
await settle()
check('点「加入我的观点」写进核心命题', await js(`document.querySelector('#md-thesis')?.value ?? ''`), '· 一条可用的观点')
check('点「修改」进入审稿与情绪节拍', await clickStage('修改'), 'ok')
await settle()
check('情绪节拍渲染出钩子和共情', await js(`document.querySelectorAll('.md-beat-row').length`), 2)
check('缺的节拍单独列出', await js(`document.querySelector('.md-beat-missing')?.textContent ?? ''`), '缺的 / 偏弱的节拍：爽点释放')
check('按片段修改列出草稿片段', await js(`document.querySelectorAll('.md-slice-row').length`), 2)
await js(`(() => { document.querySelector('.md-slice-row .md-btn')?.click(); return 'ok' })()`)
await settle()
check('「改这段」带着这一段打开讨论', await js(`window.__desk().chatScope?.selection?.text ?? ''`), '导入的第一段。')

if (failures.length) {
  console.error(`\n${failures.length} 项失败`)
  process.exit(1)
}
console.log('\n全部通过')
