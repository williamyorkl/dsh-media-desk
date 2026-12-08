// 参考素材：稿子提取、候选粗排、模型选择回填。
import assert from 'node:assert/strict'
import test from 'node:test'
import { draftOf, normalizeQuotes, pickCandidates, referencePrompts, splitSentences } from '../src/reference.js'

test('稿子优先取成稿正文', () => {
  assert.equal(draftOf({ production: { article: '这是成稿正文，长度足够做匹配测试。' }, clip: { text: '短' } }), '这是成稿正文，长度足够做匹配测试。')
  assert.equal(draftOf({ clip: { text: '这是剪藏正文，长度也足够做匹配。' } }), '这是剪藏正文，长度也足够做匹配。')
  assert.equal(draftOf({ body: '' }), '')
})

test('分句：去掉过短碎片', () => {
  const rows = splitSentences('第一句话在这里。好。第二句话在这里，也够长。')
  assert.deepEqual(rows, ['第一句话在这里。', '第二句话在这里，也够长。'])
})

test('候选粗排：只留有重合的片段，编号从 1 开始', () => {
  const materials = [
    { id: 'm1', title: '视频一', clip: { transcript: { segments: [
      { start: 0, end: 5, text: '完全不相关的内容在这里出现' },
      { start: 5, end: 10, text: '中世纪骑士的册封仪式是怎样的' },
    ] } } },
    { id: 'm2', title: '笔记二', body: '中世纪城堡和骑士的故事很多。' },
  ]
  const picked = pickCandidates('中世纪骑士的册封仪式', materials)
  assert.ok(picked.length >= 1)
  assert.equal(picked[0].n, 1)
  assert.equal(picked[0].start, 5)
  assert.equal(picked[0].itemId, 'm1')
  assert.ok(picked.every(row => row.score > 0))
})

test('模型回填：未知编号丢弃，按素材分组', () => {
  const candidates = [
    { n: 1, itemId: 'm1', title: '视频一', start: 5, end: 10, text: '第一句' },
    { n: 2, itemId: 'm1', title: '视频一', start: 20, end: 25, text: '第二句' },
    { n: 3, itemId: 'm2', title: '笔记二', start: null, end: null, text: '第三句' },
  ]
  const groups = normalizeQuotes({ quotes: [{ n: 2, why: '当例子' }, { n: 3, why: '反例' }, { n: 99, why: '不存在' }] }, candidates)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].itemId, 'm1')
  assert.equal(groups[0].quotes.length, 1)
  assert.equal(groups[0].quotes[0].start, 20)
  assert.equal(groups[0].quotes[0].why, '当例子')
  assert.equal(groups[1].itemId, 'm2')
})

test('提示词：带上稿子与候选编号，要求只返回 JSON', () => {
  const { system, user } = referencePrompts('稿子内容'.repeat(10), [{ n: 1, title: 't', start: 65, end: 70, text: '句子' }])
  assert.match(system, /JSON/)
  assert.match(user, /candidates/)
  assert.match(user, /"n":1/)
  assert.match(user, /1:0[0-9]/)
})
