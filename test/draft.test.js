// 初稿生成：素材摘要、提示词、块拼接与引用换算、编辑后的区间重定位。
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyParagraphRewrite, bestParagraphFor, bestSegmentFor, bestSentenceFor, candidateMaterials, composeDraft, digestOf, digestText, draftPrompt, draftSourcesOf, locateQuote, normalizeMarks, overwriteDraft, rebaseRanges, sectionForMark, tagNamesOf } from '../src/draft.js'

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

test('初稿提示词带上作者的核心命题，并要求全篇围绕它展开', () => {
  const { user } = draftPrompt({ title: '题', thesis: '世界观决定你能看见什么。' }, [digestOf(material)])
  assert.match(user, /<author_thesis>世界观决定你能看见什么。<\/author_thesis>/)
  assert.match(user, /全篇必须围绕作者自己写下的核心命题展开/)
})

test('素材摘要带上四类材料：逐字稿、原话/原帖、图片文字、拆解', () => {
  const rich = {
    id: 'm9',
    title: '标题',
    body: '作者自己写的一句原话',
    customTags: ['t1'],
    clip: {
      platform: 'xiaohongshu',
      text: '原帖正文',
      socialTags: ['话题一', '话题二'],
      ocr: { text: '图片里的字' },
      transcript: { segments: [{ start: 3, end: 5, text: '逐字稿一句。' }] },
    },
    insight: {
      core: '这条素材的核心结论',
      viewpoints: [{ point: '观点一', why: '为什么成立' }],
      knowledge: [{ title: '知识点一', detail: '讲清楚一点' }],
      ideas: [{ title: '选题一', hook: '切入角度' }],
    },
  }
  const digest = digestOf(rich, 30, tagNamesOf(rich, { customTags: [{ id: 't1', name: '自定义标签' }] }))
  assert.deepEqual(digest.tags, ['自定义标签', '话题一', '话题二'])
  assert.equal(digest.body, '作者自己写的一句原话')
  assert.equal(digest.clipText, '原帖正文')
  assert.equal(digest.ocr, '图片里的字')
  assert.equal(digest.segments[0].start, 3)
  assert.equal(digest.insight.core, '这条素材的核心结论')
  assert.equal(digest.insight.viewpoints[0].point, '观点一')
  assert.equal(digest.insight.knowledge[0].title, '知识点一')
  assert.equal(digest.insight.ideas[0].title, '选题一')

  // 摘要文字：四类材料都在，能截断
  const text = digestText(rich, { tags: ['自定义标签'], limit: 400 })
  for (const piece of ['作者自己写的一句原话', '原帖正文', '图片里的字', '逐字稿一句', '这条素材的核心结论', '观点一', '知识点一', '选题一']) {
    assert.ok(text.includes(piece), `摘要缺了：${piece}`)
  }
  assert.ok(digestText(rich, { limit: 20 }).length <= 20)

  // 没有逐字稿时用图片文字/正文兜底成可引用段落
  const imageOnly = digestOf({ id: 'm2', title: '图文', clip: { ocr: { text: '第一句。第二句。' } } })
  assert.equal(imageOnly.segments.length, 2)
  assert.equal(imageOnly.segments[0].start, null)
})

test('生成依据：记下每条素材贡献了什么，方便核对', () => {
  const video = {
    id: 'v1', title: '视频素材',
    clip: { text: '原帖', transcript: { segments: [{ start: 1, end: 2, text: '逐字稿一。' }, { start: 2, end: 3, text: '逐字稿二。' }] } },
    insight: { viewpoints: [{ point: 'p' }, { point: 'p2' }], knowledge: [{ title: 'k' }], ideas: [{ title: 'i' }] },
  }
  const image = {
    id: 'i1', title: '图文素材',
    body: '作者原话',
    clip: { ocr: { text: '图片文字一二三四五' } },
  }
  const sources = draftSourcesOf([digestOf(video), digestOf(image)], { promptChars: 1234, model: 'm', at: '2026-12-09T13:27:34.235Z' })
  assert.equal(sources.at, '2026-12-09T13:27:34.235Z')
  assert.equal(sources.model, 'm')
  assert.equal(sources.promptChars, 1234)
  assert.deepEqual(sources.refs[0], {
    id: 'v1', title: '视频素材',
    transcript: 2, textSegments: 0, ocr: 0, clipText: 2, body: 0, tags: 0,
    insight: { viewpoints: 2, knowledge: 1, ideas: 1 },
  })
  assert.equal(sources.refs[1].transcript, 0)
  assert.ok(sources.refs[1].textSegments > 0, '图文素材的 OCR 会切成可引用段落')
  assert.equal(sources.refs[1].ocr, 9)
  assert.equal(sources.refs[1].body, 4)
  assert.equal(sources.refs[1].insight, null)
})

test('初稿提示词把四类材料都交出去，还是只能从逐字稿引原话', () => {
  const rich = {
    id: 'm3',
    title: '素材',
    body: '作者原话',
    clip: { text: '原帖正文', ocr: { text: '图片文字' }, transcript: { segments: [{ start: 1, end: 2, text: '逐字稿。' }] } },
    insight: { core: '拆解结论', viewpoints: [{ point: '观点' }], knowledge: [{ title: '知识' }], ideas: [{ title: '选题' }] },
  }
  const { user } = draftPrompt({ title: 'T' }, [digestOf(rich)])
  for (const piece of ['作者原话', '原帖正文', '图片文字', '逐字稿。', '拆解结论']) {
    assert.ok(user.includes(piece), `初稿提示词缺了：${piece}`)
  }
  assert.match(user, /quotes 只能引这里/)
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

test('AI 标记带上是哪次讨论：点标记才回得到原来的会话', () => {
  const draft = '第一段。\n\n第二段原文。'
  const start = draft.indexOf('第二段原文。')
  const out = applyParagraphRewrite({
    draft,
    start,
    end: start + '第二段原文。'.length,
    paragraph: '第二段重写后的完整段落。',
    at: '2026-12-09T00:00:00.000Z',
    sectionId: 'sec_abc',
    threadId: 'th_1',
  })
  assert.equal(out.aiMarks[0].sectionId, 'sec_abc')
  assert.equal(out.aiMarks[0].threadId, 'th_1')
  // 改写后的开头留着，整篇重写过、区间错位时用得上
  assert.equal(out.aiMarks[0].paragraph, '第二段重写后的完整段落。')
})

test('标记落在哪一段：区间正常时直接返回那一段', () => {
  const draft = '第一段。\n\n第二段。\n\n第三段。'
  const start = draft.indexOf('第二段')
  const sec = sectionForMark(draft, { start, end: start + 3 })
  assert.equal(sec.index, 2)
  assert.equal(draft.slice(sec.start, sec.end), '第二段。')
})

test('整篇重写过、区间错位时按改写后那段话的开头重新定位', () => {
  const draft = '新的一段。\n\n改过之后的那一段话。\n\n收尾。'
  // 旧标记的偏移跨到了别的段落里
  const sec = sectionForMark(draft, { start: 2, end: 40, paragraph: '改过之后的那一段话。' })
  assert.equal(sec.index, 2)
  assert.equal(draft.slice(sec.start, sec.end), '改过之后的那一段话。')
})

test('对不上段落、也没有原文可找时如实返回 index 0，不硬套', () => {
  const draft = '第一段。\n\n第二段。\n\n第三段。'
  assert.equal(sectionForMark(draft, { start: 2, end: 20 }).index, 0)
  assert.equal(sectionForMark(draft, { start: 2, end: 20, paragraph: '这篇里没有的一句话。' }).index, 0)
})

test('整篇重写：正文和引用换新，锚在旧正文上的标记、标注和讨论一起清掉', () => {
  const post = {
    id: 'p1',
    title: '未命名帖子',
    draft: '旧正文。',
    aiMarks: [{ start: 0, end: 3 }],
    annotations: [{ id: 'an_1' }],
    threads: [{ id: 'th_1' }],
    chat: [{ id: 'c1' }],
    citations: [{ start: 0, end: 1 }],
  }
  const next = overwriteDraft(post, { text: '新正文。', citations: [], stats: { blocks: 1 }, title: '真标题' }, { at: '2026-12-09T00:00:00.000Z', model: 'deepseek-flash' })
  assert.equal(next.draft, '新正文。')
  assert.deepEqual(next.citations, [])
  assert.deepEqual(next.aiMarks, [])
  assert.deepEqual(next.annotations, [])
  assert.deepEqual(next.threads, [])
  assert.deepEqual(next.chat, [])
  assert.equal(next.title, '真标题')
  assert.equal(next.draftedAt, '2026-12-09T00:00:00.000Z')
  assert.equal(next.updatedAt, '2026-12-09T00:00:00.000Z')
  assert.equal(next.draftModel, 'deepseek-flash')
  // 作者自己起的标题不被模型给的标题顶掉
  assert.equal(overwriteDraft({ title: '我的标题' }, { text: 'x', title: '模型标题' }).title, undefined)
})

test('存回的 AI 标记不能把讨论线索洗掉：区间、会话和段落都留下', () => {
  const marks = normalizeMarks([
    { start: 10, end: 42, at: '2026-12-09T00:00:00.000Z', question: '能拓展吗', answer: '改写建议', sectionId: 'sec_abc', threadId: 'th_1', paragraph: '改写后的段落开头' },
    { start: 9, end: 9 },
  ])
  assert.equal(marks.length, 1, '空区间要丢掉')
  assert.equal(marks[0].sectionId, 'sec_abc')
  assert.equal(marks[0].threadId, 'th_1')
  assert.equal(marks[0].paragraph, '改写后的段落开头')
  // 老标记没有这些字段，别凭空编一个
  assert.equal(normalizeMarks([{ start: 1, end: 2 }])[0].threadId, undefined)
})

test('能加进来的灵感：所有没关联的都在，本项目的排前面、同组里新的在前', () => {
  const items = [
    { id: 'a', title: '别的项目', projectIds: ['p2'], createdAt: '2026-12-09T09:00:00.000Z' },
    { id: 'b', title: '本项目旧的', projectIds: ['p1'], createdAt: '2026-12-07T09:00:00.000Z' },
    { id: 'c', title: '刚加的笔记', createdAt: '2026-12-09T12:42:00.000Z' },
    { id: 'd', title: '已经在稿子里', projectIds: ['p1'], createdAt: '2026-12-09T13:00:00.000Z' },
    { id: 'e', title: '本项目新的', projectIds: ['p1'], createdAt: '2026-12-08T09:00:00.000Z' },
  ]
  const list = candidateMaterials(items, 'p1', ['d'])
  assert.deepEqual(list.map(row => row.id), ['e', 'b', 'c', 'a'])
  // 没有逐字稿、没有项目也能加（以前这类会被筛掉，新加的笔记就不见了）
  assert.ok(list.some(row => row.id === 'c'))
  assert.deepEqual(candidateMaterials(null, 'p1'), [])
})

test('初稿素材：给足上限时，正文/图片文字/拆解的 why 都不截断', () => {
  const longText = '正文'.repeat(5000) // 10000 字
  const longOcr = '图'.repeat(8000)
  const item = {
    id: 'x', title: '长文', body: '',
    clip: { platform: 'wechat', text: longText, ocr: { text: longOcr }, article: { blocks: [] } },
    insight: {
      core: '核心',
      viewpoints: [{ point: '观'.repeat(200), why: '钩'.repeat(300) }],
      knowledge: [],
      ideas: [],
    },
  }
  // 默认仍按老上限截断，别的功能不受影响
  const small = digestOf(item, 60, [], {})
  assert.equal(small.clipText.length, 1600)
  assert.equal(small.ocr.length, 2000)
  // 初稿用的大上限：全文都交给模型
  const full = digestOf(item, 400, [], { body: 8000, clip: 30_000, ocr: 16_000, segment: 600 })
  assert.equal(full.clipText.length, 10_000)
  assert.equal(full.ocr.length, 8_000)
  assert.equal(full.insight.viewpoints[0].why.length, 300)
})

test('文章正文只在 blocks 里时也能读到全文', () => {
  const item = {
    id: 'y',
    clip: { article: { blocks: [{ type: 'text', text: '第一段' }, { type: 'image', src: 'x.png' }, { type: 'text', text: '第二段' }] } },
  }
  assert.equal(digestOf(item).clipText, '第一段\n第二段')
})

test('初稿提示词说明材料是全文，并要求沿用观点里的 why', () => {
  const { user } = draftPrompt({ title: '题' }, [digestOf(material)])
  assert.match(user, /insight\.viewpoints\[\]\.why|why/)
  assert.match(user, /全文/)
})
