// 自动关联：候选片段、提示词（哲学视角）、模型编号回填。
import assert from 'node:assert/strict'
import test from 'node:test'
import { autolinkPrompt, candidateSegments, normalizeMatch } from '../src/autolink.js'

const item = {
  title: '意识与空间',
  id: 'm1',
  clip: { transcript: { segments: [
    { start: 10, end: 20, text: '空间是你的意志投射出来的。' },
    { start: 20, end: 30, text: '你只能体验当下。' },
  ] } },
}

test('候选片段：带编号和时间，最多 40 条', () => {
  const rows = candidateSegments(item)
  assert.equal(rows.length, 2)
  assert.deepEqual({ n: rows[0].n, start: rows[0].start }, { n: 1, start: 10 })
})

test('提示词：包含选中句、素材和哲学判断标准', () => {
  const { system, user } = autolinkPrompt('我们迷恋的是想象', item, candidateSegments(item))
  assert.match(system, /JSON/)
  assert.match(user, /selected/)
  assert.match(user, /亚里士多德|卢梭|柏拉图|尼采/)
  assert.match(user, /宁缺毋滥/)
})

test('编号回填：未知编号返回 null', () => {
  const rows = candidateSegments(item)
  const hit = normalizeMatch({ match: { n: 2, why: '同为对当下的讨论' } }, rows)
  assert.equal(hit.segmentStart, 20)
  assert.equal(hit.why, '同为对当下的讨论')
  assert.equal(normalizeMatch({ match: { n: 9 } }, rows), null)
  assert.equal(normalizeMatch({}, rows), null)
})
