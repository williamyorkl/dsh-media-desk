import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewBox } from '../client/preview-layout.js'

const chrome = { head: 50, foot: 66 }
const desktop = { width: 1512, height: 1134 }

test('previewBox：竖屏 9:16 得到竖屏卡片，不再撑成 900×900 大黑框', () => {
  const box = previewBox(desktop, 9 / 16, chrome)
  assert.equal(box.height, 900)
  assert.equal(box.width, 460)
  assert.equal(box.mediaHeight, 756)
  assert.ok(Math.abs(box.mediaWidth / box.mediaHeight - 9 / 16) < 0.005)
})

test('previewBox：横屏 16:9 横向展开，媒体铺满可用高度', () => {
  const box = previewBox(desktop, 16 / 9, chrome)
  assert.equal(box.width, 1200)
  assert.equal(box.height, 803)
  assert.ok(box.mediaWidth > box.mediaHeight)
  assert.ok(box.mediaWidth <= box.width - 28)
  assert.ok(box.mediaHeight <= box.height - 116 - 28)
})

test('previewBox：方形素材得到接近方形的卡片', () => {
  const box = previewBox(desktop, 1, chrome)
  assert.equal(box.width, 784)
  assert.equal(box.height, 900)
  assert.equal(box.mediaHeight, 756)
})

test('previewBox：小窗口不超出可用宽高，保留上下栏最小宽度', () => {
  const box = previewBox({ width: 800, height: 600 }, 9 / 16, chrome)
  assert.ok(box.width <= Math.floor(800 * 0.94))
  assert.ok(box.height <= Math.floor(600 * 0.88))
  assert.equal(box.width, 460)
  assert.ok(box.mediaWidth <= box.width - 28)
  assert.ok(box.mediaHeight <= box.height - 116 - 28 + 1)
})

test('previewBox：没有比例的素材按 9:16 兜底', () => {
  const box = previewBox(desktop, 0, chrome)
  assert.equal(box.width, 460)
  assert.equal(box.height, 900)
})
