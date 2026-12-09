// 界面比例：拖出来的宽度要夹在允许范围里，存进设置时也要拦住脏值。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Settings, publicSettings } from '../src/settings.js'
import { LAYOUT_LIMITS, clampLayoutValue, ratioFromPointer } from '../src/layout.js'

test('clampLayoutValue：素材比例按 0.20–0.65、助手栏按 240–520 像素', () => {
  assert.equal(clampLayoutValue('clipMedia', 0.42), 0.42)
  assert.equal(clampLayoutValue('clipMedia', 0.05), 0.2)
  assert.equal(clampLayoutValue('clipMedia', 0.9), 0.65)
  assert.equal(clampLayoutValue('clipMedia', 0.4567), 0.46)
  assert.equal(clampLayoutValue('clipMedia', 'abc'), null)
  assert.equal(clampLayoutValue('chatWidth', 300), 300)
  assert.equal(clampLayoutValue('chatWidth', 120), 240)
  assert.equal(clampLayoutValue('chatWidth', 800), 520)
  assert.equal(clampLayoutValue('chatWidth', 380.6), 381)
  assert.equal(clampLayoutValue('nope', 1), null)
  assert.deepEqual(LAYOUT_LIMITS.clipMedia, { min: 0.2, max: 0.65, fallback: 0.34 })
})

test('ratioFromPointer：从左边缘算，去掉内边距，越界夹到 0–1', () => {
  const box = { left: 100, width: 800, clientX: 500, padding: 16 }
  assert.equal(ratioFromPointer(box), (500 - 100 - 16) / (800 - 32))
  assert.equal(ratioFromPointer({ ...box, clientX: 0 }), 0)
  assert.equal(ratioFromPointer({ ...box, clientX: 2000 }), 1)
  assert.equal(ratioFromPointer({ left: 0, width: 0, clientX: 10 }), 0)
})

test('Settings 存 layout：没存过给默认值，脏值拒绝，比例会被夹住', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-layout-'))
  try {
    const settings = new Settings(dir)
    assert.deepEqual((await settings.read()).layout, { clipMedia: 0.34, chatWidth: 320 })
    await settings.update({ layout: { clipMedia: 0.5, chatWidth: 380 } })
    assert.deepEqual(publicSettings(await settings.read()).layout, { clipMedia: 0.5, chatWidth: 380 })
    // 只改一条，另一条保持
    await settings.update({ layout: { clipMedia: 0.9 } })
    assert.deepEqual((await settings.read()).layout, { clipMedia: 0.65, chatWidth: 380 })
    await settings.update({ layout: { chatWidth: 100 } })
    assert.equal((await settings.read()).layout.chatWidth, 240)
    await assert.rejects(settings.update({ layout: { clipMedia: 'wide' } }), /界面比例/)
    assert.equal((await settings.read()).layout.clipMedia, 0.65)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
