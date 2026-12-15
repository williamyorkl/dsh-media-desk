// 审片反馈、成片样张、Antigravity 的字幕规范回执。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agAssetsDir, applyAgPatches, buildHandoffPayload, readPendingAgManifests } from '../src/ag-bridge.js'
import { captionLayoutArgs, captionSpecPending, captionStyleArgs, normalizeCaptionSpec } from '../src/caption-spec.js'
import { reviewFramePlan } from '../src/review-frames.js'
import { buildVideoPlan, sameVideoPlan } from '../src/video-card.js'
import { voiceHash } from '../src/voice.js'

test('captionSpec：Antigravity 回传的字幕样式/位置/安全区会被规范化并落到 ChatCut 参数', () => {
  const spec = normalizeCaptionSpec({
    style: { fontFamily: 'Noto Sans SC', fontSize: 42, fontWeight: 500, color: '#FCFCF6', strokeColor: '#0A0A0D', strokeWidth: 2, align: 'center', lineHeight: 1.35, backgroundColor: '#000000', backgroundOpacity: 0.4, padding: 10 },
    layout: { left: 70, top: 1450, width: 940, height: 110 },
    safeArea: { top: 1360, bottom: 1660 },
    reason: '字幕压在下三分之一，素材避开 1360-1660',
  })
  assert.equal(spec.style.fontFamily, 'Noto Sans SC')
  assert.equal(spec.style.fontSize, 42)
  assert.equal(spec.style.align, 'center')
  assert.deepEqual(spec.layout, { left: 70, top: 1450, width: 940, height: 110 })
  assert.deepEqual(spec.safeArea, { top: 1360, bottom: 1660 })
  assert.deepEqual(captionStyleArgs(spec), {
    fontSize: '42px',
    color: '#FCFCF6',
    strokeColor: '#0A0A0D',
    strokeWidth: 2,
    fontFamily: 'Noto Sans SC',
    fontWeight: 500,
    align: 'center',
    lineHeight: 1.35,
    backgroundColor: '#000000',
    backgroundOpacity: 0.4,
    padding: 10,
  })
  assert.deepEqual(captionLayoutArgs(spec), { left: 70, top: 1450, width: 940, height: 110 })
  // 越界的颜色/对齐要丢掉，字号限制在可用范围内，别把坏参数送进 ChatCut
  const bad = normalizeCaptionSpec({ style: { color: 'red', align: 'justify' } })
  assert.equal(bad, null)
  assert.equal(normalizeCaptionSpec({ style: { fontSize: 999, color: '#fff' } }).style.fontSize, 140)
})

test('审片样张：动效段取 4 个时间点，生图/电影段取中点', () => {
  const plan = {
    segments: [
      { no: 1, visualKey: 's1-a', title: '动效段', startMs: 0, endMs: 20000, shots: [{ kind: 'motion' }] },
      { no: 2, visualKey: 's2-b', title: '生图段', startMs: 20000, endMs: 30000, shots: [{ kind: 'image' }] },
      { no: 3, visualKey: 's3-c', title: '电影段', startMs: 30000, endMs: 40000, shots: [{ kind: 'clip' }] },
    ],
  }
  const points = reviewFramePlan(plan)
  assert.equal(points.length, 6)
  assert.deepEqual(points.map(p => p.index), [0, 1, 2, 3, 4, 5])
  assert.deepEqual(points.slice(0, 4).map(p => p.atMs), [1600, 6600, 13200, 18000])
  assert.equal(points[4].atMs, 25000)
  assert.equal(points[5].atMs, 35000)
  assert.ok(points.every(p => p.atMs <= 40000))
})

test('重复解析：计划内容没变时不算新改稿，只有时间戳不同不算变化', () => {
  const raw = '[片段 01｜开场]\n- 口播：别再信带娃轻松这种鬼话了。\n- 画面：[动画：测试]'
  const a = buildVideoPlan({ raw, draft: '别再信带娃轻松这种鬼话了。', items: [] })
  assert.equal(sameVideoPlan({ ...a, at: '2026-12-15T21:00:00.000Z' }, a), true)
  assert.equal(sameVideoPlan(a, { ...a, totalMs: a.totalMs + 1 }), false)
  assert.equal(sameVideoPlan(null, a), false)
})

test('字幕规范未回传：审片反馈已发出但 captionSpec 还是旧的，出片前会被挡住', () => {
  const review = { notes: '字幕挡素材', sentAt: '2026-12-15T20:50:00.000Z' }
  assert.equal(captionSpecPending(review, null), true)
  assert.equal(captionSpecPending(review, { at: '2026-12-15T20:40:00.000Z' }), true)
  assert.equal(captionSpecPending(review, { at: '2026-12-15T20:55:00.000Z' }), false)
  assert.equal(captionSpecPending({ notes: '还没发' }, null), false)
  assert.equal(captionSpecPending(review, {}), true)
})

test('handoff：审片意见和成片样张进入任务包，字幕规范成为全局任务必交项', () => {
  const raw = `[片段 01｜开场]\n- 口播：别再信带娃轻松这种鬼话了。\n- 画面：[动画：一屏只讲一个观点]\n`
  const draft = '别再信带娃轻松这种鬼话了。'
  const plan = buildVideoPlan({ raw, draft, items: [] })
  const post = {
    id: 'po_review', title: '审片测试', draft, videoCard: { raw }, visualAssets: {}, videoPicks: {},
    videoReview: {
      notes: '动效 6 秒就停；一屏塞了三个观点；字幕挡住下方素材。',
      at: '2026-12-15T20:40:00.000Z',
      renderAt: '2026-12-15T20:30:00.000Z',
    },
    captionSpec: {
      style: { fontFamily: 'Noto Sans SC', fontSize: 42, color: '#FCFCF6', strokeColor: '#0A0A0D', strokeWidth: 2 },
      layout: { left: 70, top: 1450, width: 940, height: 110 },
      safeArea: { top: 1360, bottom: 1660 },
      at: '2026-12-15T20:45:00.000Z',
    },
  }
  const state = { projects: [], items: [], posts: [post] }
  const reviewFrames = [{ segmentNo: 1, segmentKey: plan.segments[0].visualKey, atMs: 5000, file: 'media-desk/files/review_po_review_s1_0.jpg' }]
  const handoff = buildHandoffPayload({ state, post, plan, root: '/tmp/review', filesDir: '/tmp/review/files', reviewFrames })
  assert.equal(handoff.version, 4)
  assert.equal(handoff.reviewFeedback.notes, post.videoReview.notes)
  assert.equal(handoff.reviewFeedback.renderAt, '2026-12-15T20:30:00.000Z')
  assert.equal(handoff.reviewFrames.length, 1)
  assert.equal(handoff.captionSpecRequired, true)
  assert.equal(handoff.captionSpec.style.fontFamily, 'Noto Sans SC')
  assert.match(handoff.promptText, /成片审片返工/)
  assert.match(handoff.promptText, /captionSpec/)
  assert.match(handoff.promptText, /desk_bridge\.py reply/)

  // 单段重做不带整片审片反馈，也不强制重交全片字幕规范
  const scoped = buildHandoffPayload({ state, post, plan, root: '/tmp/review', filesDir: '/tmp/review/files', segKey: plan.segments[0].visualKey })
  assert.equal(scoped.reviewFeedback, null)
  assert.equal(scoped.reviewFrames.length, 0)
  assert.equal(scoped.captionSpecRequired, false)
})

test('handoff：单段审片只带这一段的样张和要求，不强制全片 captionSpec', () => {
  const raw = `[片段 01｜开场]\n- 口播：别再信带娃轻松这种鬼话了。\n- 画面：[动画：一段测试动效]\n\n[片段 02｜第二段]\n- 口播：第二段讲点别的。\n- 画面：[生图：一张空镜]\n`
  const draft = '别再信带娃轻松这种鬼话了。第二段讲点别的。'
  const plan = buildVideoPlan({ raw, draft, items: [] })
  const segKey = plan.segments[0].visualKey
  const post = { id: 'po_seg_review', title: '单段审片', draft, videoCard: { raw }, visualAssets: {}, videoPicks: {} }
  const reviewOverride = {
    notes: '这一段动效停在 6 秒；请让第三屏持续到段末。',
    at: '2026-12-15T21:30:00.000Z',
    renderAt: '2026-12-15T21:20:00.000Z',
  }
  const reviewFrames = [{ segmentNo: 1, segmentKey: segKey, atMs: 5000, file: 'media-desk/files/review_test_s1_0.jpg' }]
  const handoff = buildHandoffPayload({
    state: { projects: [], items: [], posts: [post] },
    post, plan, root: '/tmp/review', filesDir: '/tmp/review/files', segKey,
    reviewFrames, reviewOverride,
  })
  assert.equal(handoff.scope, 'segment')
  assert.equal(handoff.reviewFeedback.notes, reviewOverride.notes)
  assert.equal(handoff.reviewFeedback.scope, 'segment')
  assert.equal(handoff.reviewFeedback.segmentKey, segKey)
  assert.equal(handoff.reviewFrames.length, 1)
  assert.equal(handoff.segments.length, 1)
  assert.equal(handoff.segments[0].key, segKey)
  assert.equal(handoff.visualNeeds.every(need => need.segmentKey === segKey), true)
  assert.equal(handoff.captionSpecRequired, false)
  assert.match(handoff.promptText, /定向审片返工/)
  assert.match(handoff.promptText, /--segment-key/)
  assert.match(handoff.promptText, /不用重交 captionSpec/)
})

test('manifest：captionSpec 和首帧之后的改动都会被同步到帖子', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-caption-'))
  try {
    const state = { posts: [{ id: 'po_cap', visualAssets: {}, videoCard: null, updatedAt: '2026-12-15T20:00:00.000Z' }] }
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_cap.json'), JSON.stringify({
      postId: 'po_cap',
      updatedAt: '2026-12-15T20:50:00.000Z',
      captionSpec: {
        style: { fontFamily: 'Noto Sans SC', fontSize: 42, color: '#FCFCF6', strokeColor: '#0A0A0D', strokeWidth: 2 },
        layout: { left: 70, top: 1450, width: 940, height: 110 },
        safeArea: { top: 1360, bottom: 1660 },
        at: '2026-12-15T20:50:00.000Z',
      },
    }))
    const pending = await readPendingAgManifests(root, state)
    assert.equal(pending.changed, true)
    applyAgPatches(state, pending.patches)
    assert.equal(state.posts[0].captionSpec.style.fontSize, 42)
    assert.equal(state.posts[0].captionSpec.safeArea.top, 1360)
    assert.equal(state.posts[0].agSyncAt, '2026-12-15T20:50:00.000Z')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('manifest：Antigravity 的修改说明随审片回执一起同步，不用再手动复制客服式转述', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-reply-'))
  try {
    const raw = '[片段 01｜开场]\n- 口播：别再信带娃轻松这种鬼话了。\n- 画面：[动画：测试]'
    const plan = { version: 1, at: '2026-12-15T13:00:00.000Z', timing: 'voice', totalMs: 288600, segments: [], refs: [], visualNeeds: [], warnings: [] }
    const asset = {
      kind: 'motion', file: 'media-desk/files/ag_motion_wlpi33xg_s1-61c2ce06.html',
      source: 'motion-harness', model: 'gemini-pro-svg', prompt: '这一版动效', width: 1080, height: 1920,
      durationMs: 25500, at: '2026-12-15T13:03:46.783499Z',
    }
    const state = {
      posts: [{
        id: 'po_reply', draft: '别再信带娃轻松这种鬼话了。', videoCard: { raw }, videoPlan: plan,
        visualAssets: { '1-0': asset }, agSyncAt: '2026-12-15T20:00:00.000Z',
        videoReview: { notes: '动效 6 秒就停', at: '2026-12-15T20:40:00.000Z', sentAt: '2026-12-15T20:41:00.000Z' },
      }],
    }
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_reply.json'), JSON.stringify({
      postId: 'po_reply',
      updatedAt: '2026-12-15T21:00:00.000Z',
      // manifest 每次都带全量视觉资产：内容没变时只回执修改说明，不应该把配音时间表重排掉
      visualAssets: { '1-0': asset },
      reviewReply: {
        notes: '重做 5 段动效：整段持续运动、一屏一主体；字幕规范已另交。',
        at: '2026-12-15T20:59:00.000Z',
      },
    }))
    const pending = await readPendingAgManifests(root, state)
    assert.equal(pending.changed, true)
    applyAgPatches(state, pending.patches)
    assert.equal(state.posts[0].videoReview.notes, '动效 6 秒就停')
    assert.equal(state.posts[0].videoReview.reply.notes, '重做 5 段动效：整段持续运动、一屏一主体；字幕规范已另交。')
    assert.equal(state.posts[0].videoReview.reply.at, '2026-12-15T20:59:00.000Z')
    assert.equal(state.posts[0].videoPlan, plan, '相同资产不应触发重排')
    assert.equal(state.posts[0].agSyncAt, '2026-12-15T21:00:00.000Z')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('manifest：带 segmentKey 的修改说明落到对应单段审片，不污染全片回执', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-seg-reply-'))
  try {
    const state = {
      posts: [{
        id: 'po_seg_reply', visualAssets: {}, agSyncAt: '2026-12-15T20:00:00.000Z',
        videoReview: { notes: '全片意见', at: '2026-12-15T20:10:00.000Z' },
        segmentReviews: { 's2-abc': { notes: '这一段停住了', at: '2026-12-15T20:20:00.000Z' } },
      }],
    }
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_seg_reply.json'), JSON.stringify({
      postId: 'po_seg_reply',
      updatedAt: '2026-12-15T21:00:00.000Z',
      reviewReply: { notes: '第 2 段动效已延到段末。', segmentKey: 's2-abc', at: '2026-12-15T20:59:00.000Z' },
    }))
    const pending = await readPendingAgManifests(root, state)
    applyAgPatches(state, pending.patches)
    assert.equal(state.posts[0].segmentReviews['s2-abc'].reply.notes, '第 2 段动效已延到段末。')
    assert.equal(state.posts[0].videoReview.reply, undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('manifest：只改 captionSpec 时不重排视频计划，语音时间轴和改稿标记不会被冲掉', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-caption-plan-'))
  try {
    const plan = { version: 1, at: '2026-12-15T13:00:00.000Z', timing: 'voice', totalMs: 288600, segments: [], refs: [], visualNeeds: [], warnings: [] }
    const state = {
      posts: [{
        id: 'po_cap_plan', draft: '别再信带娃轻松这种鬼话了。', videoCard: { raw: '[片段 01｜开场]\n- 口播：别再信带娃轻松这种鬼话了。\n- 画面：[动画：测试]' },
        visualAssets: {}, videoPicks: {}, videoPlan: plan, agSyncAt: '2026-12-15T12:00:00.000Z',
      }],
    }
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_cap_plan.json'), JSON.stringify({
      postId: 'po_cap_plan',
      updatedAt: '2026-12-15T13:10:00.000Z',
      captionSpec: {
        style: { fontFamily: 'Noto Sans SC', fontSize: 44, color: '#FCFCF6', strokeColor: '#0A0C12', strokeWidth: 4 },
        layout: { left: 72, top: 1540, width: 936, height: 110 },
        safeArea: { top: 1440, bottom: 1740 },
        at: '2026-12-15T13:10:00.000Z',
      },
    }))
    const pending = await readPendingAgManifests(root, state)
    assert.equal(pending.changed, true)
    applyAgPatches(state, pending.patches)
    assert.equal(state.posts[0].videoPlan, plan, '同一个 plan 对象应保留（没有视觉变更）')
    assert.equal(state.posts[0].videoPlan.timing, 'voice')
    assert.equal(state.posts[0].captionSpec.style.fontWeight, undefined)
    assert.equal(state.posts[0].agSyncAt, '2026-12-15T13:10:00.000Z')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('manifest：视觉资产变化后重排计划仍用真实配音时间表，不退化成字数估算', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-plan-voice-'))
  try {
    const text = '别再信带娃轻松这种鬼话了。'
    const raw = `[片段 01｜开场]\n- 口播：${text}\n- 画面：[动画：测试]\n`
    const state = {
      posts: [{
        id: 'po_voice_plan', draft: text, videoCard: { raw }, visualAssets: {}, videoPicks: {},
        agSyncAt: '2026-12-15T12:00:00.000Z',
        voiceScript: { seed: 13, sections: [{ title: '开场', paragraphs: [
          { id: 'pv0_0', text, pause: 0.5, audio: { file: 'a.wav', dur: 2, hash: voiceHash(text, 13) } },
        ] }] },
      }],
    }
    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_voice_plan.json'), JSON.stringify({
      postId: 'po_voice_plan',
      updatedAt: '2026-12-15T13:20:00.000Z',
      visualAssets: { '1-0': { kind: 'image', file: 'media-desk/files/ag_img.png', source: 'antigravity' } },
    }))
    const pending = await readPendingAgManifests(root, state)
    applyAgPatches(state, pending.patches)
    assert.equal(state.posts[0].videoPlan.timing, 'voice')
    assert.equal(state.posts[0].videoPlan.segments[0].startMs, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
