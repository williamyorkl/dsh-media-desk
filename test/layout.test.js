// 界面布局：素材详情的格子（react-grid-layout）和助手栏宽度，拖出来的值要夹住、脏值要拦住。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Settings, publicSettings } from '../src/settings.js'
import { DEFAULT_CLIP_GRID, DEFAULT_CLIP_GRID_PORTRAIT, DEFAULT_CLIP_GRID_WIDE_VIDEO, LAYOUT_DEFAULTS, LAYOUT_IDS, LAYOUT_LIMITS, clampLayoutValue, layoutProfileOf, normalizeClipGrid, normalizeLayouts } from '../src/layout.js'

test('normalizeClipGrid：补齐四个模块，坐标夹回范围，未知/重复的丢掉', () => {
  const empty = normalizeClipGrid(null)
  assert.deepEqual(empty, DEFAULT_CLIP_GRID)
  assert.notEqual(normalizeClipGrid(null), DEFAULT_CLIP_GRID, '每次返回新数组，别让设置对象被改到')
  // 竖屏那套默认：原素材窄栏 + 逐字稿/拆解并排
  const portrait = normalizeClipGrid(null, DEFAULT_CLIP_GRID_PORTRAIT)
  assert.deepEqual(portrait, DEFAULT_CLIP_GRID_PORTRAIT)
  assert.deepEqual(portrait.map(row => row.i), ['media', 'meta', 'transcript', 'insight'])
  assert.ok(portrait[0].w < DEFAULT_CLIP_GRID[0].w, '竖屏的原素材列更窄')
  assert.ok(portrait[3].h > DEFAULT_CLIP_GRID[3].h, '竖屏的拆解更高')

  const cleaned = normalizeClipGrid([
    { i: 'media', x: -3, y: -1, w: 99, h: 999 },
    { i: 'meta', x: 2.6, y: 1.2, w: 10.4, h: 4.5 },
    { i: 'nope', x: 0, y: 0, w: 4, h: 4 },
    { i: 'meta', x: 1, y: 1, w: 1, h: 1 },
    null,
    'x',
  ])
  assert.deepEqual(cleaned.map(row => row.i), ['media', 'meta', 'transcript', 'insight'])
  assert.deepEqual(cleaned[0], { i: 'media', x: 0, y: 0, w: 24, h: 60 })
  assert.deepEqual(cleaned[1], { i: 'meta', x: 3, y: 1, w: 10, h: 5 })
  // 缺的模块用默认值补上
  assert.deepEqual(cleaned[2], DEFAULT_CLIP_GRID[2])
  assert.deepEqual(cleaned[3], DEFAULT_CLIP_GRID[3])
})

test('clampLayoutValue：助手栏 240–520 像素', () => {
  assert.equal(clampLayoutValue('chatWidth', 300), 300)
  assert.equal(clampLayoutValue('chatWidth', 120), 240)
  assert.equal(clampLayoutValue('chatWidth', 800), 520)
  assert.equal(clampLayoutValue('chatWidth', 380.6), 381)
  assert.equal(clampLayoutValue('chatWidth', 'abc'), null)
  assert.equal(clampLayoutValue('nope', 1), null)
  assert.equal(LAYOUT_LIMITS.chatWidth.fallback, 320)
})

test('排版按媒体分档：小红书视频/图文/公众号各走各的，其余按横竖屏', () => {
  assert.equal(layoutProfileOf({ platform: 'xiaohongshu', video: { src: 'v' } }), 'xhsVideo')
  assert.equal(layoutProfileOf({ platform: 'xiaohongshu', images: [{ src: 'a' }] }), 'xhsImage')
  assert.equal(layoutProfileOf({ platform: 'wechat', article: { blocks: [] } }), 'wechat')
  // 公众号没解析出正文时也算公众号
  assert.equal(layoutProfileOf({ platform: 'wechat' }), 'wechat')
  assert.equal(layoutProfileOf({ platform: 'youtube', video: {}, portrait: false }), 'landscape')
  assert.equal(layoutProfileOf({ platform: 'douyin', video: {}, portrait: true }), 'portrait')
  assert.equal(layoutProfileOf({}), 'landscape')
})

test('横版视频：16:9 和 4:3 同档，跨平台；竖视频仍回自己的竖版档案', () => {
  assert.equal(layoutProfileOf({ platform: 'youtube', video: { w: 1920, h: 1080 } }), 'landscapeVideo')
  assert.equal(layoutProfileOf({ platform: 'youtube', video: { w: 1440, h: 1080 } }), 'landscapeVideo')
  assert.equal(layoutProfileOf({ platform: 'xiaohongshu', video: { w: 1920, h: 1080 } }), 'landscapeVideo')
  assert.equal(layoutProfileOf({ platform: 'bilibili', video: { w: 1440, h: 1080 } }), 'landscapeVideo')
  assert.equal(layoutProfileOf({ platform: 'xiaohongshu', video: { w: 720, h: 1280 } }), 'xhsVideo')
  assert.equal(layoutProfileOf({ platform: 'youtube', video: { w: 360, h: 640 } }), 'portrait')
  assert.equal(layoutProfileOf({ platform: 'bilibili', video: { w: 1080, h: 1920 } }), 'portrait')

  const rows = Object.fromEntries(DEFAULT_CLIP_GRID_WIDE_VIDEO.map(row => [row.i, row]))
  assert.deepEqual(rows.media, { i: 'media', x: 0, y: 0, w: 8, h: 12 })
  assert.deepEqual(rows.transcript, { i: 'transcript', x: 8, y: 0, w: 8, h: 12 })
  assert.deepEqual(rows.meta, { i: 'meta', x: 16, y: 0, w: 8, h: 12 })
  assert.deepEqual(rows.insight, { i: 'insight', x: 0, y: 12, w: 24, h: 10 })
})

test('整套排版：六个档案都在，缺的补默认，脏值丢掉', () => {
  const layouts = normalizeLayouts(null)
  assert.deepEqual(Object.keys(layouts).sort(), [...LAYOUT_IDS].sort())
  for (const id of LAYOUT_IDS) {
    assert.deepEqual(layouts[id], LAYOUT_DEFAULTS[id], `${id} 应该是默认值`)
    assert.deepEqual(layouts[id].map(row => row.i), ['media', 'meta', 'transcript', 'insight'])
    assert.notEqual(layouts[id], LAYOUT_DEFAULTS[id], '返回新数组，别改到默认值')
  }
  const partial = normalizeLayouts({ wechat: [{ i: 'media', x: 99, y: -5, w: 99, h: 0 }, { i: 'nope', x: 0, y: 0, w: 1, h: 1 }] })
  assert.equal(partial.wechat[0].x, 23, 'x 夹到 0–23')
  assert.equal(partial.wechat[0].w, 24, 'w 最多 24')
  assert.equal(partial.wechat[0].h, 1, 'h 至少 1')
  assert.deepEqual(partial.wechat.map(row => row.i), ['media', 'meta', 'transcript', 'insight'])
  assert.deepEqual(partial.xhsVideo, LAYOUT_DEFAULTS.xhsVideo)
})

test('老剪藏补上排版档案：小红书视频/图文、公众号三类能确定', async () => {
  const { buildSeed, migrateState } = await import('../src/seed.js')
  const state = buildSeed(new Date('2026-10-31T15:00:00+08:00'))
  state.items[0].clip = { platform: 'xiaohongshu', video: { src: 'v' } }
  state.items[1].clip = { platform: 'xiaohongshu', images: [{ src: 'a' }] }
  state.items[2].clip = { platform: 'wechat', article: { blocks: [] } }
  state.items[3].clip = { platform: 'youtube', video: { src: 'v' } }
  migrateState(state)
  assert.equal(state.items[0].clip.profile, 'xhsVideo')
  assert.equal(state.items[1].clip.profile, 'xhsImage')
  assert.equal(state.items[2].clip.profile, 'wechat')
  // 其他平台不写死，留给前端按画幅判断
  assert.equal(state.items[3].clip.profile, undefined)
  // 已经有的不覆盖
  state.items[0].clip.profile = 'xhsImage'
  migrateState(state)
  assert.equal(state.items[0].clip.profile, 'xhsImage')
})

test('migrateState：已有宽高的旧视频按画幅重算 profile，横视频跨平台统一', async () => {
  const { buildSeed, migrateState } = await import('../src/seed.js')
  const state = buildSeed(new Date('2026-10-31T15:00:00+08:00'))
  const put = (index, platform, w, h, profile) => {
    state.items[index].clip = { platform, video: { src: 'v', w, h }, profile }
  }
  put(0, 'xiaohongshu', 1920, 1080, 'xhsVideo')
  put(1, 'youtube', 1280, 720, 'landscape')
  put(2, 'bilibili', 1440, 1080, 'landscape')
  put(3, 'youtube', 360, 640, 'landscape')
  put(4, 'xiaohongshu', 720, 1280, 'xhsVideo')
  migrateState(state)
  assert.deepEqual(state.items.slice(0, 5).map(item => item.clip.profile), [
    'landscapeVideo', 'landscapeVideo', 'landscapeVideo', 'portrait', 'xhsVideo',
  ])
})

test('示例数据里带着整套排版（migrateState 补上）', async () => {
  const { buildSeed, migrateState } = await import('../src/seed.js')
  const state = buildSeed(new Date('2026-10-31T15:00:00+08:00'))
  delete state.layouts
  migrateState(state)
  assert.deepEqual(Object.keys(state.layouts).sort(), [...LAYOUT_IDS].sort())
})

test('Settings 存 layout：默认给整套格子，脏值拒绝，越界夹住', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-layout-'))
  try {
    const settings = new Settings(dir)
    assert.deepEqual((await settings.read()).layout, { voiceSize: 15, railCollapsed: false, editorRailCollapsed: true, chatWidth: 320, clipGrid: DEFAULT_CLIP_GRID, clipGridPortrait: DEFAULT_CLIP_GRID_PORTRAIT })

    const tweaked = [
      { i: 'media', x: 0, y: 0, w: 12, h: 14 },
      { i: 'meta', x: 12, y: 0, w: 12, h: 7 },
      { i: 'transcript', x: 12, y: 7, w: 12, h: 7 },
      { i: 'insight', x: 0, y: 14, w: 24, h: 12 },
    ]
    await settings.update({ layout: { clipGrid: tweaked, chatWidth: 380 } })
    assert.deepEqual(publicSettings(await settings.read()).layout, { voiceSize: 15, railCollapsed: false, editorRailCollapsed: true, chatWidth: 380, clipGrid: tweaked, clipGridPortrait: DEFAULT_CLIP_GRID_PORTRAIT })

    // 只改一条，另一条保持
    await settings.update({ layout: { chatWidth: 100 } })
    assert.equal((await settings.read()).layout.chatWidth, 240)
    assert.deepEqual((await settings.read()).layout.clipGrid, tweaked)

    await assert.rejects(settings.update({ layout: { clipGrid: 'wide' } }), /界面布局/)
    await assert.rejects(settings.update({ layout: { chatWidth: 'wide' } }), /界面比例/)
    assert.deepEqual((await settings.read()).layout.clipGrid, tweaked)

    // 竖屏那套独立保存，互不影响
    const portrait = [
      { i: 'media', x: 0, y: 0, w: 6, h: 12 },
      { i: 'meta', x: 0, y: 12, w: 6, h: 8 },
      { i: 'transcript', x: 6, y: 0, w: 6, h: 20 },
      { i: 'insight', x: 12, y: 0, w: 12, h: 20 },
    ]
    await settings.update({ layout: { clipGridPortrait: portrait } })
    assert.deepEqual((await settings.read()).layout.clipGridPortrait, portrait)
    assert.deepEqual((await settings.read()).layout.clipGrid, tweaked)
    await assert.rejects(settings.update({ layout: { clipGridPortrait: null } }), /界面布局/)

    // 侧栏收起是个布尔，存得住、脏值拒绝
    await settings.update({ layout: { railCollapsed: true } })
    assert.equal((await settings.read()).layout.railCollapsed, true)
    await assert.rejects(settings.update({ layout: { railCollapsed: 'yes' } }), /界面布局/)
    assert.equal((await settings.read()).layout.railCollapsed, true)
    // 编辑器那套默认收起，可以单独改
    assert.equal((await settings.read()).layout.editorRailCollapsed, true)
    await settings.update({ layout: { editorRailCollapsed: false } })
    assert.equal((await settings.read()).layout.editorRailCollapsed, false)
    // 口播稿字号：12–26 之间，越界夹住
    await settings.update({ layout: { voiceSize: 40 } })
    assert.equal((await settings.read()).layout.voiceSize, 26)
    await settings.update({ layout: { voiceSize: 14 } })
    assert.equal((await settings.read()).layout.voiceSize, 14)
    assert.equal((await settings.read()).layout.railCollapsed, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
