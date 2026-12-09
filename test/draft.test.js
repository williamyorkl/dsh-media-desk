// 初稿生成：素材摘要、提示词、块拼接与引用换算、编辑后的区间重定位。
import assert from 'node:assert/strict'
import test from 'node:test'
import { composeDraft, digestOf, draftPrompt, rebaseRanges } from '../src/draft.js'

const material = {
  id: 'm1',
  title: '视频一',
  clip: { transcript: { segments: [
    { start: 10, end: 20, text: '第一句。' },
    { start: 20, end: 30, text: '第二句。' },
  ] } },
}

test('素材摘要：带时间的逐字稿优先，最多 30 段', () => {
  const digest = digestOf(material)
  assert.equal(digest.id, 'm1')
  assert.equal(digest.segments.length, 2)
  assert.equal(digest.segments[0].start, 10)
})

test('提示词：编号素材、要求 JSON 与出处', () => {
  const { system, user } = draftPrompt({ title: '中世纪' }, [digestOf(material)])
  assert.match(system, /JSON/)
  assert.match(user, /"m":1/)
  assert.match(user, /source/)
})

test('块拼接：按段落累加偏移，出处换算成字符区间', () => {
  const materials = [digestOf(material)]
  const out = composeDraft({
    title: '标题',
    blocks: [
      { text: '第一段正文。', source: { m: 1, from: 10, to: 20 } },
      { text: '第二段没有出处。', source: null },
      { text: '第三段正文。', source: { m: 1, from: 20, to: 30 } },
    ],
  }, materials)
  assert.equal(out.text, '第一段正文。\n\n第二段没有出处。\n\n第三段正文。')
  assert.equal(out.citations.length, 2)
  assert.deepEqual(out.citations[0].start, 0)
  assert.equal(out.citations[0].end, 6)
  assert.equal(out.citations[0].segmentText, '第一句。')
  assert.equal(out.citations[1].start, 6 + 2 + 8 + 2)
  assert.equal(out.title, '标题')
})

test('无效出处被丢弃', () => {
  const out = composeDraft({ blocks: [{ text: '段落。', source: { m: 9, from: 0, to: 5 } }] }, [digestOf(material)])
  assert.equal(out.citations.length, 0)
})

test('编辑后区间重定位：尾部插入整体位移', () => {
  const ranges = [{ start: 0, end: 5 }]
  assert.deepEqual(rebaseRanges('abcdef', 'abcdefXYZ', ranges), [{ start: 0, end: 5 }])
})

test('编辑后区间重定位：区间后的插入不影响前面', () => {
  const ranges = [{ start: 0, end: 3 }, { start: 6, end: 9 }]
  const moved = rebaseRanges('abcdefghij', 'abcXdefghij', ranges)
  assert.equal(moved[0].end, 3)
  assert.equal(moved[1].start, 7)
})
