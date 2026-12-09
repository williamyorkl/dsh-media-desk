// 口播时长估算：3–5 分钟算合适，短了/长了要能算出差多少字。
import assert from 'node:assert/strict'
import test from 'node:test'
import { DURATION_TARGET, SPEAK_RATE, durationReport, formatClock, spokenLength } from '../src/duration.js'

const zh = n => '字'.repeat(n)

test('spokenLength 只数能读出来的字：标点、空白不算，英文按词折算', () => {
  assert.equal(spokenLength('大家好，今天想聊 3 个点。'), 10.5)
  assert.equal(spokenLength('   \n\n  ，。！？  '), 0)
  assert.equal(spokenLength(''), 0)
  assert.equal(spokenLength(null), 0)
  // 连续的英文/数字算一个词，按 1.5 个字估
  assert.equal(spokenLength('Hello world'), 3)
  // 连字符、撇号算同一个词：GPT-4 是一个词
  assert.equal(spokenLength('GPT-4 很强'), 3.5)
})

test('formatClock 是 m:ss', () => {
  assert.equal(formatClock(0), '0:00')
  assert.equal(formatClock(7), '0:07')
  assert.equal(formatClock(252), '4:12')
  assert.equal(formatClock(600), '10:00')
  assert.equal(formatClock(-5), '0:00')
})

test('3–5 分钟的边界：正好 3 分钟和正好 5 分钟都算合适', () => {
  assert.equal(SPEAK_RATE, 260)
  assert.deepEqual(DURATION_TARGET, { min: 3, max: 5 })
  const at3 = durationReport(zh(780))
  assert.equal(at3.seconds, 180)
  assert.equal(at3.inRange, true)
  const at5 = durationReport(zh(1300))
  assert.equal(at5.seconds, 300)
  assert.equal(at5.inRange, true)
  assert.equal(at5.fill, 1)
})

test('偏短：说清楚还差多少字才够 3 分钟', () => {
  const report = durationReport(zh(520))
  assert.equal(report.seconds, 120)
  assert.equal(report.short, true)
  assert.equal(report.inRange, false)
  assert.equal(report.shortChars, 260)
  assert.equal(report.overChars, 0)
  assert.equal(report.targetChars[0], 780)
  assert.equal(report.targetChars[1], 1300)
})

test('偏长：说清楚超出 5 分钟多少字', () => {
  const report = durationReport(zh(1400))
  assert.equal(report.seconds, 323)
  assert.equal(report.long, true)
  assert.equal(report.overChars, 100)
  assert.equal(report.shortChars, 0)
  // 进度条钉在 100%，不会越界
  assert.equal(report.fill, 1)
})

test('空稿不报错：提示 3–5 分钟要多少字，不算「合适」', () => {
  const report = durationReport('')
  assert.equal(report.empty, true)
  assert.equal(report.inRange, false)
  assert.equal(report.fill, 0)
  assert.deepEqual(report.targetChars, [780, 1300])
})

test('可以换语速估：同样的字，语速快就短', () => {
  const slow = durationReport(zh(1000), { rate: 200 })
  const fast = durationReport(zh(1000), { rate: 320 })
  assert.equal(slow.seconds, 300)
  assert.equal(fast.seconds, 188)
  assert.equal(slow.inRange, true)
  assert.equal(fast.inRange, true)
  assert.ok(fast.seconds < slow.seconds)
  // 字数不变，语速够快就掉出 3 分钟
  assert.equal(durationReport(zh(700), { rate: 320 }).short, true)
})
