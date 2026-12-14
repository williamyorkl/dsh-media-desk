// 自动配片的取片逻辑：只从 YouTube 下「名场面切片」，不再拖整部电影回来。
// 纯函数 + 注入式检索/探测，不联网。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSearchQueries,
  formatSection,
  isRelevantTitle,
  looksLikeFullSource,
  parseTimestampChapters,
  pickClipSource,
  planClipSection,
  resolveClipSource,
  scoreYoutubeCandidate,
  searchClipCandidates,
  titleRelevance,
  youtubeSearchUrl,
} from '../src/film-fetch.js'
import { sectionArgs } from '../src/clip.js'
import { originalWindow } from '../src/video-build.js'

const spec = {
  alias: '教父_葬礼搭肩与眼神',
  movie: 'The Godfather',
  scene: 'Tessio funeral handshake and Michael cold stare',
  queryEn: 'The Godfather Tessio betrayal scene 4K',
  queryZh: '教父 葬礼 背叛 片段',
}

test('整片识别：长片、DVD 压制版、中文整片标题都不该被整条下载', () => {
  assert.equal(looksLikeFullSource({ title: 'The Godfather (1972) Full Movie', duration: 10620 }), true)
  assert.equal(looksLikeFullSource({ title: '教父1 DVD中英字幕经典动作大片', duration: 1080 }), true)
  assert.equal(looksLikeFullSource({ title: '教父1 DVD中英字幕经典动作大片 66YS原创 2 to AVI clip0', duration: 199 }), false, '三分钟的片段不算整片，只是标题难看')
  assert.equal(looksLikeFullSource({ title: 'The Godfather - Michael Kills Tessio (4K)', duration: 355 }), false)
  assert.equal(looksLikeFullSource({ title: 'Dune Part Two Sandworm Scene', duration: 240 }), false)
  assert.equal(looksLikeFullSource(null), false)
})

test('整片标题在打分里吃罚分：同一部电影的真切片稳压压制版', () => {
  const clip = { id: 'c1', title: 'The Godfather - Michael Kills Tessio (4K)', duration: 355, channel: 'Movieclips', view_count: 900000 }
  const rip = { id: 'c2', title: '教父1 DVD中英字幕经典动作大片', duration: 200, channel: '搬运', view_count: 20000 }
  assert.ok(scoreYoutubeCandidate(clip, spec) > scoreYoutubeCandidate(rip, spec) + 30)
})

test('搜索地址带 YouTube 时长过滤，检索词按英文→场景→中文排', () => {
  const url = youtubeSearchUrl('The Godfather Tessio scene', 'clip')
  assert.match(url, /^https:\/\/www\.youtube\.com\/results\?search_query=/)
  assert.match(url, /&sp=EgIYAQ%253D%253D$/)
  assert.match(youtubeSearchUrl('随便', 'mid'), /EgIYAg%253D%253D$/)
  assert.equal(youtubeSearchUrl('x', 'any').includes('&sp='), false)

  const queries = buildSearchQueries(spec)
  assert.equal(queries[0], spec.queryEn)
  assert.ok(queries.some(q => /The Godfather.*scene clip/i.test(q)))
  assert.ok(queries.includes(spec.queryZh))
  assert.equal(new Set(queries).size, queries.length, '检索词不重复')
  assert.deepEqual(buildSearchQueries({}), [])
})

test('简介时间戳能读成章节表', () => {
  const rows = parseTimestampChapters([
    'The Godfather (1972)',
    '00:00 开场婚礼',
    '12:30 教堂洗礼',
    '1:02:03 结尾',
    '不是时间的 2024 年',
  ].join('\n'))
  assert.equal(rows.length, 3)
  assert.equal(rows[0].start, 0)
  assert.equal(rows[1].start, 750)
  assert.equal(rows[1].title, '教堂洗礼')
  assert.equal(rows[1].end, 3723)
  assert.equal(rows[2].end, 0)
})

test('长片源按章节定位那一场，截出来的长度有上限', () => {
  const chapters = [
    { start: 0, end: 300, title: 'Opening wedding' },
    { start: 3000, end: 3200, title: 'Tessio betrayal and funeral handshake' },
    { start: 3200, end: 3600, title: 'Ending' },
  ]
  const section = planClipSection({ duration: 10620, chapters, spec })
  assert.ok(section)
  assert.ok(section.start <= 3000 && section.start >= 2990)
  assert.ok(section.end - section.start <= 120)
  assert.match(section.chapter, /Tessio/)

  // 只有简介时间戳也能定位
  const byText = planClipSection({ duration: 10620, description: '00:00 开场\n50:00 Tessio betrayal funeral handshake\n', spec })
  assert.ok(byText.start >= 2990 && byText.start <= 3000)

  // 一点都对不上：宁可不下（返回 null），也不随便截
  assert.equal(planClipSection({ duration: 10620, chapters: [{ start: 0, end: 600, title: '开场字幕' }], spec }), null)
  assert.equal(planClipSection({ duration: 10620, chapters: [], description: '', spec }), null)
})

test('pickClipSource 是硬闸：整片永远进不了下载队列', () => {
  const movie = { id: 'm1', title: 'The Godfather full movie', duration: 10620, score: 999 }
  const clip = { id: 'c1', title: 'The Godfather - Tessio Betrayal Scene (4K)', duration: 200, score: 60 }
  const picked = pickClipSource([movie, clip], spec)
  assert.equal(picked?.id, 'c1')
  assert.equal(picked.section, null)
  assert.equal(pickClipSource([movie], spec), null)
  assert.equal(pickClipSource([{ id: 's', title: 'edit #shorts', duration: 8, score: 40 }], spec), null, '卡点短视频也不要')
  // 长片源本身可以留着，但必须等章节定位（这里 pick 阶段不返回）
  assert.equal(pickClipSource([{ id: 'l', title: 'Godfather scenes compilation', duration: 900, score: 80 }], spec), null)
})

test('resolveClipSource：优先整条切片，只剩长片源时按章节省，定位不到就不下', async () => {
  const short = { id: 'c1', title: 'The Godfather - Tessio Betrayal Scene (4K)', duration: 200, score: 60, url: 'https://youtu.be/c1' }
  let probed = 0
  const direct = await resolveClipSource(spec, {
    search: async () => [short],
    probe: async () => {
      probed += 1
      return { duration: 0, chapters: [], description: '' }
    },
  })
  assert.equal(direct?.id, 'c1')
  assert.equal(direct.section, null)
  assert.equal(probed, 0, '有切片就不必再多请求一次章节')

  const long = { id: 'l1', title: 'The Godfather scenes compilation', duration: 900, score: 80, url: 'https://youtu.be/l1' }
  const chaptered = await resolveClipSource(spec, {
    search: async () => [long],
    probe: async () => ({ duration: 900, chapters: [{ start: 240, end: 400, title: 'Tessio betrayal scene' }], description: '' }),
  })
  assert.equal(chaptered?.id, 'l1')
  assert.ok(chaptered.section.start <= 240 && chaptered.section.end > chaptered.section.start)

  const blind = await resolveClipSource(spec, {
    search: async () => [long],
    probe: async () => ({ duration: 900, chapters: [], description: 'no timestamps here' }),
  })
  assert.equal(blind, null, '定位不到场景就别下（绝不整片下载）')

  const nothing = await resolveClipSource(spec, { search: async () => [] })
  assert.equal(nothing, null)
})

test('标题相关度是硬门槛：不相干的短视频不许被当成名场面下回来', () => {
  const zh = { alias: '教父_教堂洗礼', movie: '教父', scene: '教堂洗礼 婴儿受洗', queryZh: '教父 教堂洗礼 片段' }
  const garbage = { id: 'g1', title: '【寰宇掃描_國際新聞】天主教宗主持彌撒 巴西15萬信徒參與', duration: 63, score: 30 }
  const sameMovie = { id: 'c2', title: '教父 1：刺殺索拉索(Sollozzo)', duration: 176, score: 30 }
  const realClip = { id: 'c1', title: '教父｜教堂洗礼 Baptism of Blood 片段', duration: 192, score: 30 }
  assert.equal(titleRelevance(garbage, zh), 0, '片名和场景一个都没命中')
  assert.ok(titleRelevance(sameMovie, zh) >= 1, '只命中片名')
  assert.equal(isRelevantTitle(garbage, zh), false)
  assert.equal(isRelevantTitle(sameMovie, zh), false, '同一部电影但不同场景，不能当这一场的切片')
  assert.equal(isRelevantTitle(realClip, zh), true)
  assert.equal(pickClipSource([garbage], zh), null)
  assert.equal(pickClipSource([garbage, sameMovie], zh), null)
  assert.equal(pickClipSource([garbage, sameMovie, realClip], zh)?.id, 'c1')
  // 没有可判定的词时不设门槛
  assert.equal(titleRelevance(garbage, {}), 1)
  // 中文检索词太长会跑偏，阶梯里补一条短的「片名 + 场景前半句」
  const queries = buildSearchQueries(zh)
  assert.ok(queries.some(q => q === '教父 教堂洗礼' || q.startsWith('教父 教堂')), JSON.stringify(queries))
})

test('searchClipCandidates：先短视频过滤，够用就不再补长片', async () => {
  const calls = []
  const search = async (query, opts) => {
    calls.push({ query, filter: opts.filter })
    return [{ id: `x-${query}-${opts.filter}`, title: `scene ${query}`, duration: 180, score: 70 }]
  }
  const rows = await searchClipCandidates(spec, { search })
  assert.equal(calls[0].filter, 'clip')
  assert.ok(rows.length >= 1)
  assert.ok(calls.every(row => row.filter !== 'mid'), '已经有可用切片就不再搜 4–20 分钟的长片')
})

test('切段参数：时间轴从 0 开始按秒给 yt-dlp，非法区间接住', () => {
  assert.deepEqual(sectionArgs(null), [])
  assert.deepEqual(sectionArgs({ start: 12.34, end: 95.6 }), ['--download-sections', '*12.3-95.6', '--force-keyframes-at-cuts'])
  assert.deepEqual(sectionArgs({ start: -5, end: 0 }), ['--download-sections', '*0.0-1.0', '--force-keyframes-at-cuts'])
  assert.equal(formatSection({ start: 65.4, end: 185 }), '01:05–03:05')
})

test('高清重下窗口：切片素材按同一切口对齐，整条素材只下用到的段落', () => {
  // 整条原片（225s），用到 20–60s：只下 16–64s，本地文件 0 秒 = 原片 16s
  assert.deepEqual(originalWindow({ clip: { video: { dur: 225000 } }, range: { start: 20, end: 60 } }), {
    section: { start: 16, end: 64 },
    baseMs: 16000,
  })

  // 用满整条：不下 section
  assert.deepEqual(originalWindow({ clip: { video: { dur: 225000 } }, range: { start: 0, end: 220 } }), { section: null, baseMs: 0 })
  assert.deepEqual(originalWindow({ clip: { video: { dur: 225000 } }, range: { start: 0, end: 0 } }), { section: null, baseMs: 0 })

  // 素材本身就是切片（原片 10:00–11:00）：重下同一段，本地 0 秒仍等于素材 0 秒
  const sliced = originalWindow({
    clip: { section: { start: 600, end: 660 }, video: { dur: 60000 } },
    range: { start: 0, end: 58 },
  })
  assert.deepEqual(sliced.section, { start: 600, end: 660 })
  assert.equal(sliced.baseMs, 0)
})
