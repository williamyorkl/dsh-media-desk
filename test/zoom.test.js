// 界面缩放：档位、快捷键判定、持久化。
import assert from 'node:assert/strict'
import test from 'node:test'
import { ZOOM_STEPS, normalizeZoom, readZoom, writeZoom, zoomAction, zoomIn, zoomOut, zoomPercent } from '../client/zoom.js'

test('缩放档位：从 100% 一档档放大到 200%，再按不变', () => {
  let zoom = 1
  const seen = [zoom]
  for (let i = 0; i < 12; i += 1) {
    zoom = zoomIn(zoom)
    seen.push(zoom)
  }
  assert.deepEqual(seen.slice(0, ZOOM_STEPS.length), ZOOM_STEPS)
  assert.equal(seen.at(-1), ZOOM_STEPS.at(-1))
  assert.equal(ZOOM_STEPS.at(-1), 2)
})

test('缩放档位：往回缩到 100% 就停住', () => {
  assert.equal(zoomOut(2), 1.75)
  assert.equal(zoomOut(1.25), 1.1)
  assert.equal(zoomOut(1.1), 1)
  assert.equal(zoomOut(1), 1)
})

test('坏值 / 越界值夹到最近的合法档位', () => {
  assert.equal(normalizeZoom(undefined), 1)
  assert.equal(normalizeZoom('nope'), 1)
  assert.equal(normalizeZoom(0), 1)
  assert.equal(normalizeZoom(0.5), 1)
  assert.equal(normalizeZoom(1.3), 1.25)
  assert.equal(normalizeZoom(99), 2)
  assert.equal(normalizeZoom('1.5'), 1.5)
})

test('快捷键判定：⌘= / ⌘+ / ⌘0 / ⌘−，不抢普通按键和带 Alt 的组合', () => {
  const key = (key, code, extra = {}) => ({ key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...extra })
  assert.equal(zoomAction(key('=', 'Equal')), 'in')
  assert.equal(zoomAction(key('+', 'Equal', { shiftKey: true })), 'in')
  assert.equal(zoomAction(key('+', 'NumpadAdd')), 'in')
  assert.equal(zoomAction(key('0', 'Digit0')), 'reset')
  assert.equal(zoomAction(key('-', 'Minus')), 'out')
  assert.equal(zoomAction(key('=', 'Equal', { metaKey: false, ctrlKey: true })), 'in', 'Windows / Linux 的 Ctrl 也可以')
  assert.equal(zoomAction(key('=', 'Equal', { metaKey: false })), null, '没按 ⌘ 时不管')
  assert.equal(zoomAction(key('=', 'Equal', { altKey: true })), null, 'Option 组合让给其他人')
  assert.equal(zoomAction(key('0', 'Digit0', { shiftKey: true })), null, '⌘⇧0 不是复位')
  assert.equal(zoomAction(key('a', 'KeyA')), null)
  assert.equal(zoomAction(key('=', 'Equal', { isComposing: true })), null)
})

test('缩放百分比显示四舍五入', () => {
  assert.equal(zoomPercent(1), '100%')
  assert.equal(zoomPercent(1.1), '110%')
  assert.equal(zoomPercent(1.25), '125%')
  assert.equal(zoomPercent(2), '200%')
})

test('localStorage 持久化：写入只存合法档位，坏数据读回 100%', () => {
  const map = new Map()
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }
  assert.equal(readZoom(storage), 1)
  writeZoom(1.5, storage)
  assert.equal(readZoom(storage), 1.5)
  map.set([...map.keys()][0], '3.7')
  assert.equal(readZoom(storage), 2)
  map.set([...map.keys()][0], '{oops')
  assert.equal(readZoom(storage), 1)
  // 存储抛错（隐私窗口）时不把界面弄崩
  assert.doesNotThrow(() => writeZoom(1.25, { setItem() { throw new Error('blocked') } }))
  assert.equal(readZoom({ getItem() { throw new Error('blocked') } }), 1)
})
