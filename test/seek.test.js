// 点稿子上的时间 → 成片跳到对应位置：跳的规则和「播放头现在在哪一段」都单独测。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jumpStuck, locate, seekVideo } from '../client/seek.js'

/** 假播放器：只需要 readyState / duration / currentTime / play / addEventListener。 */
function fakeVideo({ readyState = 1, duration = 10, fail = false } = {}) {
  const listeners = new Map()
  const calls = { play: 0, seeks: [] }
  const video = {
    readyState,
    duration,
    _time: 0,
    get currentTime() { return this._time },
    set currentTime(value) {
      if (fail) throw new Error('InvalidStateError')
      this._time = value
      calls.seeks.push(value)
    },
    play() { calls.play += 1; return Promise.resolve() },
    addEventListener(type, fn) { listeners.set(type, fn) },
    fire(type) { listeners.get(type)?.() },
  }
  return { video, calls, listeners }
}

test('seekVideo：元数据到了就直接跳，并接着播', () => {
  const { video, calls } = fakeVideo()
  assert.equal(seekVideo(video, 3000), true)
  assert.equal(video.currentTime, 3)
  assert.equal(calls.play, 1)
})

test('seekVideo：元数据还没到就先等，等下再跳', () => {
  const { video, calls, listeners } = fakeVideo({ readyState: 0 })
  assert.equal(seekVideo(video, 2500), false)
  assert.equal(video.currentTime, 0)
  assert.equal(listeners.has('loadedmetadata'), true)
  video.fire('loadedmetadata')
  assert.equal(video.currentTime, 2.5)
  assert.equal(calls.play, 1)
})

test('seekVideo：超过时长贴到结尾前，负数当 0', () => {
  const over = fakeVideo({ duration: 5 })
  seekVideo(over.video, 60_000)
  assert.equal(over.video.currentTime, 4.95)
  const under = fakeVideo()
  seekVideo(under.video, -1200)
  assert.equal(under.video.currentTime, 0)
})

test('seekVideo：时长还没读出来时不裁，播放器报错也不冒泡', () => {
  const unknown = fakeVideo({ duration: Number.NaN })
  seekVideo(unknown.video, 4000)
  assert.equal(unknown.video.currentTime, 4)
  const broken = fakeVideo({ fail: true })
  assert.doesNotThrow(() => seekVideo(broken.video, 4000))
  assert.equal(broken.calls.play, 0)
})

test('seekVideo：没有播放器、时间不是数字时什么都不做', () => {
  assert.equal(seekVideo(null, 1000), false)
  assert.equal(seekVideo(undefined, 1000), false)
  assert.equal(seekVideo(fakeVideo().video, Number.NaN), false)
})

test('locate：播放头落在哪一段、哪一镜', () => {
  const segments = [
    { startMs: 0, endMs: 8000, shots: [{ atMs: 0 }, { atMs: 4000 }] },
    { startMs: 8000, endMs: 20_000, shots: [{ atMs: 8000 }, { atMs: 12_000 }] },
    { startMs: 20_000, endMs: 26_000, shots: [{ atMs: 20_000 }] },
  ]
  assert.deepEqual(locate(segments, 0), { seg: 0, shot: 0 })
  assert.deepEqual(locate(segments, 3999), { seg: 0, shot: 0 })
  assert.deepEqual(locate(segments, 4000), { seg: 0, shot: 1 })
  assert.deepEqual(locate(segments, 7999), { seg: 0, shot: 1 })
  assert.deepEqual(locate(segments, 8000), { seg: 1, shot: 0 })
  assert.deepEqual(locate(segments, 15_500), { seg: 1, shot: 1 })
  // 成片比稿子长：最后一段一直接着
  assert.deepEqual(locate(segments, 99_000), { seg: 2, shot: 0 })
  // 还没到第一段
  assert.deepEqual(locate(segments, -1), { seg: -1, shot: -1 })
})

test('locate：空表、坏时间都返回 -1', () => {
  assert.deepEqual(locate([], 1000), { seg: -1, shot: -1 })
  assert.deepEqual(locate(null, 1000), { seg: -1, shot: -1 })
  assert.deepEqual(locate([{ startMs: 0, shots: [] }], Number.NaN), { seg: -1, shot: -1 })
  assert.deepEqual(locate([{ startMs: 0 }], 10), { seg: 0, shot: -1 })
})

test('jumpStuck：跳过去了不算，被夹回去才算', () => {
  const base = { target: 60, duration: 326.8, seekableEnd: 326.8 }
  assert.equal(jumpStuck({ ...base, current: 60.4 }), false)
  assert.equal(jumpStuck({ ...base, current: 61.8 }), false)
  // 桌面端旧链路：seekable 只有 [0,0]，currentTime 被夹回 0
  assert.equal(jumpStuck({ current: 0.3, target: 60, seekableEnd: 0, duration: 326.8 }), true)
  assert.equal(jumpStuck({ current: 1.4, target: 154, seekableEnd: 0, duration: 326.8 }), true)
  // 目标贴着结尾（成片比稿子短）不怪播放器
  assert.equal(jumpStuck({ current: 320, target: 400, seekableEnd: 326.8, duration: 326.8 }), false)
  // 时长还没读出来时不乱报
  assert.equal(jumpStuck({ current: 0, target: 60, seekableEnd: 326.8, duration: Number.NaN }), false)
  assert.equal(jumpStuck({ current: Number.NaN, target: 60, seekableEnd: 0, duration: 326.8 }), false)
})
