// 界面布局：素材详情的格子（react-grid-layout）和助手栏宽度，拖出来的值要夹住、脏值要拦住。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Settings, publicSettings } from '../src/settings.js'
import { DEFAULT_CLIP_GRID, DEFAULT_CLIP_GRID_PORTRAIT, LAYOUT_LIMITS, clampLayoutValue, normalizeClipGrid } from '../src/layout.js'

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

test('Settings 存 layout：默认给整套格子，脏值拒绝，越界夹住', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-layout-'))
  try {
    const settings = new Settings(dir)
    assert.deepEqual((await settings.read()).layout, { railCollapsed: false, editorRailCollapsed: true, chatWidth: 320, clipGrid: DEFAULT_CLIP_GRID, clipGridPortrait: DEFAULT_CLIP_GRID_PORTRAIT })

    const tweaked = [
      { i: 'media', x: 0, y: 0, w: 12, h: 14 },
      { i: 'meta', x: 12, y: 0, w: 12, h: 7 },
      { i: 'transcript', x: 12, y: 7, w: 12, h: 7 },
      { i: 'insight', x: 0, y: 14, w: 24, h: 12 },
    ]
    await settings.update({ layout: { clipGrid: tweaked, chatWidth: 380 } })
    assert.deepEqual(publicSettings(await settings.read()).layout, { railCollapsed: false, editorRailCollapsed: true, chatWidth: 380, clipGrid: tweaked, clipGridPortrait: DEFAULT_CLIP_GRID_PORTRAIT })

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
    assert.equal((await settings.read()).layout.railCollapsed, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
