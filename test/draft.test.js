// 初稿生成：素材摘要、提示词、块拼接与引用换算、编辑后的区间重定位。
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyParagraphRewrite, bestParagraphFor, bestSegmentFor, bestSentenceFor, composeDraft, digestOf, draftPrompt, locateQuote, rebaseRanges } from '../src/draft.js'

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

test('块拼接：只标引用的短句，整段引用被丢弃', () => {
  const materials = [digestOf(material)]
  const out = composeDraft({
    title: '标题',
    blocks: [
      {
        text: '莱顿画下《册封仪式》的时候，中世纪已经结束了几百年。这提示我们，怀旧常常滞后于事实。',
        quotes: [{ text: '中世纪已经结束了几百年', source: { m: 1, from: 10, to: 20 } }],
      },
      { text: '第二段没有引用。' },
    ],
  }, materials)
  assert.equal(out.text, '莱顿画下《册封仪式》的时候，中世纪已经结束了几百年。这提示我们，怀旧常常滞后于事实。\n\n第二段没有引用。')
  assert.equal(out.citations.length, 1)
  assert.equal(out.citations[0].start, 14)
  assert.equal(out.citations[0].end, 14 + 11)
  assert.equal(out.citations[0].segmentText, '第一句。')

  const whole = composeDraft({
    blocks: [{ text: '很短的整段引用。', quotes: [{ text: '很短的整段引用。', source: { m: 1, from: 10, to: 20 } }] }],
  }, materials)
  assert.equal(whole.citations.length, 0)
})

test('引用片段不是原文子串时不标', () => {
  const out = composeDraft({
    blocks: [{ text: '正文里没有这句话。', quotes: [{ text: '素材里的原句', source: { m: 1, from: 10, to: 20 } }] }],
  }, [digestOf(material)])
  assert.equal(out.citations.length, 0)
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

test('引用定位：忽略标点与空格差异', () => {
  const body = '他说：「中世纪已经结束了几百年。」这句话很关键。'
  const located = locateQuote(body, '中世纪已经结束了几百年')
  assert.ok(located)
  assert.equal(body.slice(located.start, located.end), '中世纪已经结束了几百年')
  const spaced = locateQuote('中世纪 已经 结束了 几百年', '中世纪已经结束了几百年')
  assert.ok(spaced)
})

test('兜底：只给 source 时挑最像的一句', () => {
  const body = '开头一句无关的话。中世纪已经结束了几百年，可人们仍然怀念它。最后再总结一下。'
  const best = bestSentenceFor(body, '欧洲的中世纪已经结束了几百年')
  assert.ok(best)
  assert.match(best.text, /中世纪已经结束了几百年/)
})

test('兜底：完全不相关时不硬标', () => {
  const best = bestSentenceFor('完全无关的一句话在这里。', '中世纪骑士与龙')
  assert.equal(best, null)
})

test('统计：模型没给引用时记 missing', () => {
  const out = composeDraft({
    blocks: [{ text: '正文里没有这句话。', quotes: [{ text: '素材里的原句', source: { m: 1, from: 10, to: 20 } }] }],
  }, [{ id: 'm1', segments: [{ start: 10, end: 20, text: '素材里的原句。' }] }])
  assert.equal(out.stats.quotesSeen, 1)
  assert.equal(out.stats.missing, 1)
  assert.equal(out.citations.length, 0)
})

test('自动关联：在素材片段里找最匹配的一句', () => {
  const segments = [
    { start: 0, end: 5, text: '完全不相关的内容在这里出现' },
    { start: 12, end: 20, text: '空间是你的意志和信念投射出来的' },
  ]
  const hit = bestSegmentFor('空间是你生成的吗？是你的意志投射出来的吗？', segments)
  assert.ok(hit)
  assert.equal(hit.start, 12)
  assert.equal(bestSegmentFor('量子力学与股票期权定价', segments), null)
})

test('应用段落改写：替换区间并追加 AI 标记，引用随之重定位', () => {
  const draft = '第一段。\n\n第二段原文。\n\n第三段。'
  const start = draft.indexOf('第二段原文。')
  const out = applyParagraphRewrite({
    draft,
    citations: [{ start, end: start + 5, inspirationId: 'm1', segmentText: 'x' }],
    aiMarks: [],
    start,
    end: start + '第二段原文。'.length,
    paragraph: '第二段重写后的完整段落。',
    at: '2026-12-09T00:00:00.000Z',
    question: '能拓展吗',
    answer: '改写建议',
  })
  assert.equal(out.draft, '第一段。\n\n第二段重写后的完整段落。\n\n第三段。')
  assert.equal(out.aiMarks.length, 1)
  assert.equal(out.aiMarks[0].start, start)
  assert.equal(out.aiMarks[0].question, '能拓展吗')
  assert.equal(out.citations.length, 1)
})
