// 段落级视觉卡：段落/镜头稳定 key、逐段改提示词重做、按段回写产物。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildVideoPlan } from '../src/video-card.js'
import { agAssetsDir, applyAgPatches, buildHandoffPayload, readPendingAgManifests, writeHandoff } from '../src/ag-bridge.js'
import {
  assetFor,
  flattenAssets,
  groupSegments,
  mergeSegmentAssets,
  patchRecord,
  recordFor,
  segmentKey,
  segmentPrompt,
  slotKey,
} from '../src/segment-visual.js'
import plugin from '../src/host.js'

const CARD = `# 【剪辑卡】段落卡测试

一、全局剪辑设定
- 画幅设置：9:16 竖屏

[片段 01｜开篇]
- 口播：第一段的口播内容。
- 画面：切《教父》葬礼搭肩；[生图：深夜写字楼孤灯]

[片段 02｜第二段]
- 口播：第二段的口播内容。
- 画面：[SVG动画：三层楼坐标轴]；切《星际穿越》冰原
`

// 第二段前面插了一个电影镜头：SVG 那一镜从第 0 镜变成第 1 镜
const CARD_SHIFTED = `# 【剪辑卡】段落卡测试

[片段 01｜开篇]
- 口播：第一段的口播内容。
- 画面：切《教父》葬礼搭肩；[生图：深夜写字楼孤灯]

[片段 02｜第二段]
- 口播：第二段的口播内容。
- 画面：切《教父》教堂洗礼特写；[SVG动画：三层楼坐标轴]；切《星际穿越》冰原
`

const DRAFT = '第一段的口播内容。第二段的口播内容。'

const ITEMS = [
  { id: 'it_godfather', alias: '教父', title: 'The Godfather' },
  { id: 'it_inter', alias: '星际穿越', title: 'Interstellar' },
]

function planOf(raw, segmentVisuals = {}) {
  return buildVideoPlan({ raw, draft: DRAFT, items: ITEMS, segmentVisuals })
}

test('段落 key 跟着口播走：改标题、换位置都不变，改内容才变', () => {
  const a = { no: 3, title: '开篇', voice: '你有没有想过这件事' }
  const b = { no: 3, title: '另一个标题', voice: '你有没有想过这件事' }
  const c = { no: 3, title: '开篇', voice: '完全换掉的一句口播' }
  assert.equal(segmentKey(a), segmentKey(b))
  assert.notEqual(segmentKey(a), segmentKey(c))
  assert.match(segmentKey(a), /^s3-[0-9a-f]{8}$/)
})

test('镜头 key 跟着这一镜自己的描述走：在前面插一个镜头不会把它顶走', () => {
  const before = planOf(CARD).segments[1].shots[0]
  const shifted = planOf(CARD_SHIFTED).segments[1].shots[1]
  assert.equal(shifted.kind, 'motion')
  assert.equal(slotKey(shifted), slotKey(before), '同一句描述，位置变了 key 不变')
  assert.notEqual(slotKey(planOf(CARD_SHIFTED).segments[1].shots[0]), slotKey(before))
})

test('plan：段内插入镜头后，已生成的图仍然挂在原来那一镜上', () => {
  const plan = planOf(CARD)
  const seg2 = plan.segments[1]
  const svgShot = seg2.shots[0]
  const record = patchRecord(
    recordFor({}, seg2),
    seg2,
    { slot: 0, kind: 'motion', asset: { kind: 'motion', file: 'media-desk/files/ag_motion_2.svg', source: 'antigravity' } },
  )
  const records = { [record.key]: record }

  const before = planOf(CARD, records)
  assert.equal(before.segments[1].shots[0].kind, 'motion')
  assert.equal(before.segments[1].shots[0].visualAsset?.file, 'media-desk/files/ag_motion_2.svg')

  // 第二段前面插一个电影镜头：SVG 变成第 1 镜，但资产不能跟着跑丢
  const after = planOf(CARD_SHIFTED, records)
  assert.equal(after.segments[1].shots.length, 3)
  assert.equal(after.segments[1].shots[0].kind, 'clip', '新插入的是电影镜头')
  assert.equal(after.segments[1].shots[1].kind, 'motion')
  assert.equal(after.segments[1].shots[1].visualAsset?.file, 'media-desk/files/ag_motion_2.svg')
  assert.equal(assetFor(recordFor(records, after.segments[1]), after.segments[1].shots[1], 1)?.file, 'media-desk/files/ag_motion_2.svg')
  assert.equal(svgShot.text, after.segments[1].shots[1].text)
})

test('plan：在界面把某一镜从电影改成生图，plan 跟着变，也不再算「缺素材」', () => {
  const base = planOf(CARD)
  assert.equal(base.segments[0].shots[1].kind, 'image')
  assert.equal(base.segments[0].shots[0].kind, 'clip')
  assert.ok(base.refs.some(ref => ref.title === '教父'))

  const seg1 = base.segments[0]
  const record = patchRecord(recordFor({}, seg1), seg1, { slot: 1, kind: 'image' })
  const withKind = patchRecord(record, seg1, { slot: 0, kind: 'image' })
  const plan = planOf(CARD, { [withKind.key]: withKind })

  assert.equal(plan.segments[0].shots[0].kind, 'image', '用户说了算')
  assert.equal(plan.segments[0].shots[0].material, '')
  assert.equal(plan.refs.some(ref => ref.title === '教父'), false, '不再是电影镜头，就不该出现在素材清单里')
  assert.equal(plan.visualNeeds.filter(need => need.segmentNo === 1).length, 2)
  assert.equal(plan.segments[0].visualKey, withKind.key)
})

test('段落提示词：没改过用画面原文，改过用改的', () => {
  const plan = planOf(CARD)
  const seg = plan.segments[1]
  assert.match(segmentPrompt(seg, null), /三层楼坐标轴/)
  assert.equal(segmentPrompt(seg, { prompt: '冷青色极简，横向地理与纵向时间的坐标轴' }), '冷青色极简，横向地理与纵向时间的坐标轴')
})

test('patchRecord 的兼容：老格式的数字槽位会被搬到新 key 上，不丢资产', () => {
  const plan = planOf(CARD)
  const seg = plan.segments[0]
  const legacy = {
    key: segmentKey(seg),
    no: 1,
    hash: '',
    title: seg.title,
    prompt: '',
    slots: { '1': { index: 1, kind: 'image', asset: { kind: 'image', file: 'old.png', source: 'antigravity' } } },
    at: '',
  }
  const next = patchRecord(legacy, seg, { slot: 1, kind: 'image' })
  const key = slotKey(seg.shots[1])
  assert.equal(next.slots[key]?.asset?.file, 'old.png', '同一位置，资产跟着搬过来')
  assert.equal(next.slots['1'], undefined)
  assert.equal(flattenAssets({ [next.key]: next })['1-1'].file, 'old.png', '扁平表仍然能给老代码用')

  const cleared = patchRecord(next, seg, { slot: 1, clearAsset: true })
  assert.equal(assetFor(cleared, seg.shots[1], 1), null)
})

test('任务包：按段落分组，带段落提示词与待生成数；只打一段时 scope=segment', () => {
  const plan = planOf(CARD)
  const state = { projects: [{ id: 'pj_1', name: '项目' }], items: ITEMS, posts: [] }
  const post = { id: 'po_seg', projectId: 'pj_1', title: '段落卡', draft: DRAFT, videoCard: { raw: CARD } }
  const handoff = buildHandoffPayload({ state, post, plan, root: '/tmp/x', filesDir: '/tmp/x/files' })

  assert.equal(handoff.version, 2)
  assert.equal(handoff.scope, 'all')
  assert.equal(handoff.segments.length, 2)
  assert.equal(handoff.segments[0].needs.length, 1)
  assert.equal(handoff.segments[0].needs[0].kind, 'image')
  assert.equal(handoff.segments[1].needs[0].kind, 'motion')
  assert.equal(handoff.segments[1].shots[0].slot, slotKey(plan.segments[1].shots[0]))
  assert.match(handoff.segments[1].prompt, /三层楼坐标轴/)
  assert.equal(handoff.counts.segments, 2)
  assert.equal(handoff.counts.pendingImages, 1)
  assert.equal(handoff.counts.pendingMotions, 1)

  const scoped = buildHandoffPayload({ state, post, plan, root: '/tmp/x', filesDir: '/tmp/x/files', segKey: handoff.segments[1].key })
  assert.equal(scoped.scope, 'segment')
  assert.equal(scoped.segments.length, 1)
  assert.equal(scoped.segments[0].no, 2)
  assert.equal(scoped.counts.pendingMotions, 1)
  assert.equal(scoped.counts.pendingImages, 0)
  assert.match(scoped.promptText, /只重做/)
  assert.match(scoped.promptText, /第 2 段/)
})

test('合并清单：认镜头哈希，也认老的数字镜号', () => {
  const plan = planOf(CARD)
  const seg = plan.segments[1]
  const record = patchRecord(recordFor({}, seg), seg, { prompt: '段落提示词' })
  const records = { [record.key]: record }
  const hashKey = slotKey(seg.shots[0])

  const merged = mergeSegmentAssets(records, {
    [record.key]: { assets: { [hashKey]: { kind: 'motion', file: 'a.svg', source: 'antigravity' } } },
  })
  assert.equal(merged[record.key].slots[hashKey].asset.file, 'a.svg')

  const legacy = mergeSegmentAssets(records, {
    [record.key]: { assets: { '0': { kind: 'motion', file: 'b.svg', source: 'antigravity' } } },
  })
  assert.equal(legacy[record.key].slots['0'].asset.file, 'b.svg')
  // 老键落在第 0 镜上，plan 仍然认
  assert.equal(planOf(CARD, legacy).segments[1].shots[0].visualAsset?.file, 'b.svg')
})

test('groupSegments：一镜一行，带 ready 与生成需求', () => {
  const plan = planOf(CARD)
  const seg = plan.segments[0]
  const record = patchRecord(recordFor({}, seg), seg, {
    slot: 1,
    kind: 'image',
    asset: { kind: 'image', file: 'x.png', source: 'antigravity' },
  })
  const groups = groupSegments(plan, { [record.key]: record })
  assert.equal(groups.length, 2)
  assert.equal(groups[0].shots.length, 2)
  assert.equal(groups[0].shots[1].ready, true)
  assert.equal(groups[0].needs.length, 1)
  assert.equal(groups[1].needs[0].ready, false)
})

test('host 路由：逐段改提示词/改去向、只打包这一段、产物按段回写', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-seg-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    let handler = null
    const ctx = {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: options => { handler = options.handler } },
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

    const pj = await call('POST', 'project', { action: 'add', name: '段落卡项目' })
    const projectId = pj.body.state.projects.find(p => p.name === '段落卡项目').id
    const po = await call('POST', 'post', { action: 'add', projectId, title: '段落卡' })
    const postId = po.body.id
    await call('POST', 'post', { action: 'update', id: postId, draft: DRAFT, videoCard: { raw: CARD } })
    const parsed = await call('POST', 'video/plan', { postId })
    const segKey2 = parsed.body.plan.segments[1].visualKey

    // 1. 改段落提示词 + 把第二段第 1 镜从动效改回电影
    const saved = await call('POST', 'video/segment', { postId, segKey: segKey2, patch: { prompt: '冷青色，横纵坐标轴' } })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.plan.segments[1].visualPrompt, '冷青色，横纵坐标轴')

    const flipped = await call('POST', 'video/segment', { postId, segKey: segKey2, patch: { slot: 0, kind: 'clip' } })
    assert.equal(flipped.body.plan.segments[1].shots[0].kind, 'clip')

    const back = await call('POST', 'video/segment', { postId, segKey: segKey2, patch: { slot: 0, kind: 'motion' } })
    assert.equal(back.body.plan.segments[1].shots[0].kind, 'motion')

    // 2. 只打包这一段
    const ho = await call('POST', 'video/handoff', { postId, segKey: segKey2 })
    assert.equal(ho.status, 200)
    assert.equal(ho.body.handoff.scope, 'segment')
    assert.equal(ho.body.handoff.segments.length, 1)
    assert.match(ho.body.handoff.promptText, /第 2 段/)
    const slot = ho.body.handoff.segments[0].shots[0].slot
    assert.match(slot, /^h[0-9a-f]{6}$/)

    // 3. Antigravity 按段落写回，刷新即挂上
    const root = join(dir, 'media-desk')
    const onDisk = JSON.parse(await readFile(join(root, 'ag-handoff.json'), 'utf8'))
    assert.equal(onDisk.segments[0].key, segKey2)
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), `${postId}.json`), JSON.stringify({
      postId,
      updatedAt: new Date(Date.now() + 2000).toISOString(),
      segmentVisuals: {
        [segKey2]: { prompt: '冷青色，横纵坐标轴', assets: { [slot]: { kind: 'motion', file: 'media-desk/files/seg2.svg', source: 'antigravity', model: 'nano-banana-3' } } },
      },
    }))
    const st = await call('GET', 'state')
    const post = st.body.state.posts.find(row => row.id === postId)
    assert.equal(post.segmentVisuals[segKey2].slots[slot].asset.file, 'media-desk/files/seg2.svg')
    assert.equal(post.videoPlan.segments[1].shots[0].visualAsset?.model, 'nano-banana-3')
    assert.equal(post.videoPlan.segments[0].shots[0].visualAsset, undefined, '别的段没被顺手改动')

    // 4. 幂等：更新时间没变就不重复写
    const again = await readPendingAgManifests(root, st.body.state)
    assert.equal(again.changed, false)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
