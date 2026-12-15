// 生图 + SVG 动画镜头轨 & Antigravity Pro 视觉导演桥接测试。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildVideoPlan, parseShots } from '../src/video-card.js'
import { assetTypeForFile } from '../src/video-build.js'
import { agAssetsDir, applyAgPatches, buildHandoffPayload, normalizeVisualAsset, readPendingAgManifests, writeHandoff } from '../src/ag-bridge.js'
import { FILM_PHILOSOPHY_PRESET } from '../src/persona.js'
import plugin from '../src/host.js'

const CARD_WITH_VISUALS = `# 【剪辑卡】三层楼与坐标系

一、全局剪辑设定
- 视频风格：电影感认知解说
- 画幅设置：9:16 竖屏（电影切片居中保留宽银幕电影感）

[片段 01｜开篇空镜与三层楼]
- 口播：深夜空旷的写字楼里，你总觉得自己卡在过去那间房里出不来。
- 画面：[生图：深夜空旷写字楼孤灯窗景，冷青电影色调]；念到“三层楼”或“过去那间房”时，[动画：暗黑电影风极简三层发光线框房间，意识光点在二楼与一楼之间拉扯]；随后切《星际穿越_五维书架》库珀拍墙特写。
- 字幕/音效：高亮【过去那间房】；切镜头加 Boom。
`

const DRAFT = '深夜空旷的写字楼里，你总觉得自己卡在过去那间房里出不来。'

test('video-card：精准识别 [生图：...] 与 [动画：...]，不串绑电影素材且产出 visualNeeds', () => {
  const shots = parseShots('[生图：深夜写字楼孤灯]；[SVG动画：横向地理×纵向时间三维坐标系]；切《教父_葬礼》泰西欧搭肩')
  assert.equal(shots.length, 3)
  assert.equal(shots[0].kind, 'image')
  assert.equal(shots[0].prompt, '深夜写字楼孤灯')
  assert.equal(shots[0].material, '')
  assert.equal(shots[1].kind, 'motion')
  assert.equal(shots[1].prompt, '横向地理×纵向时间三维坐标系')
  assert.equal(shots[1].material, '')
  assert.equal(shots[2].kind, 'clip')
  assert.equal(shots[2].material, '教父_葬礼')

  const items = [{ id: 'it_inter', alias: '星际穿越_五维书架', title: 'Interstellar Tesseract' }]
  const plan = buildVideoPlan({
    raw: CARD_WITH_VISUALS,
    draft: DRAFT,
    items,
    visualAssets: { '1-0': { kind: 'image', file: 'media-desk/files/ag_img_1_0.png', source: 'antigravity', model: 'gemini-pro-image' } },
  })
  assert.equal(plan.segments.length, 1)
  assert.equal(plan.segments[0].shots.length, 3)
  assert.equal(plan.segments[0].shots[0].kind, 'image')
  assert.equal(plan.segments[0].shots[0].visualAsset?.file, 'media-desk/files/ag_img_1_0.png')
  assert.equal(plan.segments[0].shots[1].kind, 'motion')
  assert.equal(plan.segments[0].shots[1].materialItemId, undefined)
  assert.equal(plan.segments[0].shots[2].kind, 'clip')
  assert.equal(plan.segments[0].shots[2].materialItemId, 'it_inter')
  assert.equal(plan.refs.length, 1, 'refs 只统计电影切片，不把生图和动画算缺素材')
  assert.deepEqual(plan.warnings, [])
  assert.equal(plan.visualNeeds.length, 2)
  assert.equal(plan.visualNeeds[0].ready, true)
  assert.equal(plan.visualNeeds[1].ready, false)
})

test('video-build：assetTypeForFile 正确区分 ChatCut 资产类型', () => {
  assert.equal(assetTypeForFile('media-desk/files/ag_motion_1.html'), 'motion-graphic')
  assert.equal(assetTypeForFile('/tmp/coord.jsx'), 'motion-graphic')
  assert.equal(assetTypeForFile('media-desk/files/ag_motion_1.mp4'), 'video')
  assert.equal(assetTypeForFile('media-desk/files/ag_motion_1.webm'), 'video')
  assert.equal(assetTypeForFile('media-desk/files/diagram.svg'), 'svg')
  assert.equal(assetTypeForFile('media-desk/files/ag_img_1.png'), 'image')
  assert.equal(assetTypeForFile('media-desk/files/ag_img_1.jpg'), 'image')
})

test('ag-bridge：按段落 key 同步的视觉卡落到 plan，任务包不再重复算待生成', () => {
  const base = buildVideoPlan({ raw: CARD_WITH_VISUALS, draft: DRAFT, items: [] })
  const key = base.segments[0].visualKey
  const asset = normalizeVisualAsset({ kind: 'motion', file: 'media-desk/files/seg_card.svg', source: 'motion-harness', model: 'gemini-pro-svg' })
  const plan = buildVideoPlan({ raw: CARD_WITH_VISUALS, draft: DRAFT, items: [], visualAssets: { [key]: asset } })
  assert.equal(plan.segments[0].shots.length, 1)
  assert.equal(plan.segments[0].shots[0].segmentWide, true)
  assert.equal(plan.segments[0].shots[0].visualAsset.file, asset.file)
  const post = { id: 'po_test', draft: DRAFT, videoCard: { raw: CARD_WITH_VISUALS }, visualAssets: { [key]: asset }, videoPicks: {} }
  const state = { projects: [], items: [], posts: [post] }
  const handoff = buildHandoffPayload({ state, post, plan, root: '/tmp', filesDir: '/tmp' })
  assert.equal(handoff.counts.pendingImages, 0)
  assert.equal(handoff.counts.pendingMotions, 0)
  assert.equal(handoff.segments[0].shots.length, 1)
  assert.equal(handoff.segments[0].shots[0].asset.file, asset.file)
  assert.equal(handoff.segments[0].shots[0].ready, true)
})

test('ag-bridge：打包 handoff 与无感同步 Antigravity 视觉清单（幂等零重复写）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-bridge-'))
  try {
    const items = [{ id: 'it_inter', alias: '星际穿越_五维书架', title: 'Tesseract', visualIndex: { scenes: [{ index: 0, start: 5, thumb: 'media-desk/files/vscene_inter_0.jpg', desc: '书架远景' }] } }]
    const post = { id: 'po_test', projectId: 'pj_1', title: '三层楼与坐标系', draft: DRAFT, videoCard: { raw: CARD_WITH_VISUALS }, visualAssets: {}, videoPicks: {} }
    const state = { projects: [{ id: 'pj_1', name: 'N人的哲思圣地', persona: FILM_PHILOSOPHY_PRESET }], items, posts: [post] }
    const plan = buildVideoPlan({ raw: CARD_WITH_VISUALS, draft: DRAFT, items })

    const handoff = buildHandoffPayload({ state, post, plan, root, filesDir: join(root, 'files') })
    assert.equal(handoff.counts.pendingImages, 1)
    assert.equal(handoff.counts.pendingMotions, 1)
    assert.equal(handoff.counts.movieClips, 1)
    assert.match(handoff.promptText, /media-desk-visual-director/)

    const writtenPath = await writeHandoff(root, handoff)
    const onDisk = JSON.parse(await readFile(writtenPath, 'utf8'))
    assert.equal(onDisk.postId, 'po_test')

    // 模拟 Antigravity Pro（desk_bridge.py attach）写入同步清单
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_test.json'), JSON.stringify({
      postId: 'po_test',
      updatedAt: '2026-12-14T12:30:00.000Z',
      visualAssets: {
        '1-0': { kind: 'image', file: 'media-desk/files/ag_image_test_1-0.png', source: 'antigravity', model: 'gemini-pro-image' },
        '1-1': { kind: 'motion', file: 'media-desk/files/ag_motion_test_1-1.html', source: 'motion-harness', model: 'gemini-pro-svg', durationMs: 4000 },
      },
      videoPicks: {
        '1-2': { start: 18.5, end: 26, sceneIndex: 2, keepAudio: true, reason: '库珀绝望拍墙特写' },
      },
    }))

    const first = await readPendingAgManifests(root, state)
    assert.equal(first.changed, true)
    applyAgPatches(state, first.patches)
    assert.equal(state.posts[0].visualAssets['1-0'].file, 'media-desk/files/ag_image_test_1-0.png')
    assert.equal(state.posts[0].visualAssets['1-1'].file, 'media-desk/files/ag_motion_test_1-1.html')
    assert.equal(state.posts[0].videoPicks['1-2'].start, 18.5)
    assert.equal(state.posts[0].videoPlan.visualNeeds.every(n => n.ready), true)

    // 再读一次：updatedAt 没变，应该 changed: false，不重复写入
    const second = await readPendingAgManifests(root, state)
    assert.equal(second.changed, false)
    assert.equal(normalizeVisualAsset({ file: '' }), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('host 路由集成：video/handoff 导出任务包，GET state 自动无感同步 Antigravity 产物', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-ag-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    let handler = null
    const ctx = {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: (options) => { handler = options.handler } },
    }
    plugin.apply(ctx)

    const call = (method, path, body) => new Promise((resolve) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
      const req = {
        url: `/media-desk/${path}`,
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        async *[Symbol.asyncIterator]() { if (payload) yield payload },
      }
      const res = { statusCode: 0, headersSent: false, setHeader() {}, end: raw => resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
      handler(req, res)
    })

    const pj = await call('POST', 'project', { action: 'add', name: 'N人的哲思圣地', persona: FILM_PHILOSOPHY_PRESET })
    const projectId = pj.body.state.projects.find(p => p.name === 'N人的哲思圣地').id
    const po = await call('POST', 'post', { action: 'add', projectId, title: '三层楼与坐标系' })
    const postId = po.body.id
    await call('POST', 'post', { action: 'update', id: postId, draft: DRAFT, videoCard: { raw: CARD_WITH_VISUALS } })

    // 1. 触发 handoff
    const ho = await call('POST', 'video/handoff', { postId })
    assert.equal(ho.status, 200)
    assert.equal(ho.body.handoff.counts.pendingImages, 1)
    assert.equal(ho.body.handoff.counts.pendingMotions, 1)

    // 2. 模拟 Antigravity 写入同步清单，无需重启，直接 GET state 应自动合并
    const root = join(dir, 'media-desk')
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), `${postId}.json`), JSON.stringify({
      postId,
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      visualAssets: {
        '1-0': { kind: 'image', file: 'media-desk/files/ag_img.png', source: 'antigravity', model: 'nano-banana-3' },
      },
    }))

    const st = await call('GET', 'state')
    assert.equal(st.status, 200)
    const syncedPost = st.body.state.posts.find(row => row.id === postId)
    assert.equal(syncedPost.visualAssets['1-0'].model, 'nano-banana-3')
    assert.equal(syncedPost.videoPlan.visualNeeds[0].ready, true)

    // 3. 通过接口清除该视觉资产
    const cleared = await call('POST', 'video/visual-asset', { postId, shotKey: '1-0', asset: null })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.plan.visualNeeds[0].ready, false)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
