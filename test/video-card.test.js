// 剪辑卡解析：片段、画面拆镜、对稿子、估时间、绑素材。
import assert from 'node:assert/strict'
import test from 'node:test'
import { SPEAK_RATE, spokenLength } from '../src/duration.js'
import { alignSegments, buildVideoPlan, distinctScore, estimateTimeline, findInVoice, materialResolver, parseCard, parseShots, spreadShots, triggerMs } from '../src/video-card.js'

const CARD = `# 【剪辑卡】测试片

一、全局剪辑设定
- 视频风格：电影感认知解说 / 深度口播
- 画幅设置：9:16 竖屏（上下微压黑边）
- 剪辑节奏：每 2-4 秒切换一个景别
- 字幕规范：白色无衬线，【高亮】用暖黄
- BGM 情绪曲线：
  1. [片段 01-02]：低沉大提琴
  2. [片段 03-04]：史诗交响

---

二、逐段口播与画面切片对应表

[片段 01｜开篇]
- 口播：你有没有经历过这种瞬间？昨天还跟你一起加班。
- 画面：使用《教父》素材——葬礼上泰西欧笑着走近迈克尔；念到“狠狠捅了你一刀”时，硬切迈克尔眼神变冷的特写，快闪 0.5 秒。
- 字幕/音效：高亮【KPI】；切镜头处加 Boom。

[片段 02｜深夜]
- 口播：气得你晚上睡不着。
- 画面：切《教父》书房沉思的慢推镜头。
- 字幕/音效：高亮【内耗】。
`

const DRAFT = '你有没有经历过这种瞬间？昨天还跟你一起加班。\n气得你晚上睡不着。'

test('parseCard：片段、全局设定、BGM 分段', () => {
  const card = parseCard(CARD)
  assert.equal(card.title, '测试片')
  assert.equal(card.segments.length, 2)
  assert.equal(card.segments[0].title, '开篇')
  assert.equal(card.segments[0].voice, '你有没有经历过这种瞬间？昨天还跟你一起加班。')
  assert.equal(card.global.aspect, '9:16')
  assert.match(card.global.style, /电影感/)
  assert.match(card.global.pace, /2-4 秒/)
  assert.deepEqual(card.global.bgm.map(row => [row.from, row.to]), [[1, 2], [3, 4]])
  assert.deepEqual(card.warnings, [])
})

test('parseCard：片段头也认 markdown 标题和没横线的口播', () => {
  const card = parseCard('## 片段 01｜开篇\n口播：一句话。\n画面：一个镜头。')
  assert.equal(card.segments.length, 1)
  assert.equal(card.segments[0].voice, '一句话。')
  assert.equal(card.segments[0].picture, '一个镜头。')
})

test('parseCard：缺片段头时给提示，不抛错', () => {
  const card = parseCard('随便一段没有片段头的文字')
  assert.equal(card.segments.length, 0)
  assert.match(card.warnings[0], /片段头/)
})

test('parseCard：出镜与画面安排 / 穿插彩蛋分镜都算画面栏，分割线不混进镜头', () => {
  const card = parseCard(`# 《测试》口播视频分镜与素材规划

### 第 1 段 · 开场

- **口播正文**：
  第一句。
- **出镜与画面安排**：
  1. **前 2 秒**：实拍钩子。
  2. **尾句**：口播近景。

---

### 第 2 段 · 结尾

- **口播正文**：
  第二句。
- **出镜与穿插彩蛋分镜（重点！）**：
  1. 彩蛋镜头。
`)
  assert.equal(card.segments.length, 2)
  assert.match(card.segments[0].picture, /实拍钩子/)
  assert.match(card.segments[1].picture, /彩蛋镜头/)
  assert.doesNotMatch(card.segments[0].picture, /---/)
  assert.deepEqual(card.warnings, [])
})

test('parseCard：Antigravity 段落 key 对应的视觉卡盖住整段，刷新后能直接显示', () => {
  const raw = `# 《测试》口播视频分镜与素材规划

### 第 1 段 · 开场

- **口播正文**：
  第一句。
- **出镜与画面安排**：
  1. 电影镜头。
  2. 第二个镜头。

### 第 2 段 · 结尾

- **口播正文**：
  第二句。
- **出镜与画面安排**：
  1. 结尾镜头。
`
  const draft = '第一句。\n\n第二句。'
  const base = buildVideoPlan({ raw, draft, items: [] })
  assert.ok(base.segments[0].shots.length >= 2)
  const key = base.segments[0].visualKey
  const asset = { kind: 'motion', file: 'media-desk/files/ag_motion_test.html', source: 'motion-harness', model: 'gemini-pro-svg' }
  const plan = buildVideoPlan({ raw, draft, items: [], visualAssets: { [key]: asset } })
  assert.equal(plan.segments[0].shots.length, 1)
  assert.equal(plan.segments[0].shots[0].segmentWide, true)
  assert.equal(plan.segments[0].shots[0].visualAsset.file, asset.file)
  assert.equal(plan.segments[0].visualAsset.file, asset.file)
  assert.equal(plan.visualNeeds.find(row => row.segmentNo === 1)?.ready, true)
  // 第 2 段没有段落级资产，照旧按卡片分镜
  assert.ok(plan.segments[1].shots.length >= 1)
  assert.equal(plan.segments[1].shots[0].segmentWide, undefined)
})

test('parseShots：一句话拆成多个镜头，带上素材/触发/效果', () => {
  const shots = parseShots('使用《教父》素材——葬礼上泰西欧笑着走近迈克尔；念到“狠狠捅了你一刀”时，硬切迈克尔眼神变冷的特写，快闪 0.5 秒。')
  assert.equal(shots.length, 2)
  assert.equal(shots[0].material, '教父')
  assert.equal(shots[0].trigger, '')
  assert.equal(shots[1].material, '')
  assert.equal(shots[1].trigger, '狠狠捅了你一刀')
  assert.equal(shots[1].flashMs, 500)
  assert.match(shots[1].effect, /快闪/)
})

test('parseShots：①②③ 也当分隔', () => {
  const shots = parseShots('依次切入三组航拍——①北方平原；②南方山岭；③西南峡谷。')
  assert.equal(shots.length, 3)
  assert.match(shots[0].text, /依次切入三组航拍——北方平原/)
  assert.match(shots[2].text, /西南峡谷/)
})

test('alignSegments：片段是稿子上连续的一段，能接上', () => {
  const card = parseCard(CARD)
  const segs = alignSegments(DRAFT, card.segments)
  assert.equal(segs[0].start, 0)
  assert.equal(segs[0].end, 22)
  assert.equal(segs[0].exact, true)
  assert.equal(segs[1].start, 23)
  assert.equal(segs[1].exact, true)
  assert.equal(segs[1].gap, 1)
})

test('alignSegments：片段从一行中间开始也能对上', () => {
  const draft = '第一句。第二句。第三句。'
  const segs = alignSegments(draft, [
    { no: 1, voice: '第一句。' },
    { no: 2, voice: '第二句。第三句。' },
  ])
  assert.deepEqual(segs.map(s => [s.start, s.end]), [[0, 4], [4, 12]])
})

test('alignSegments：对不上的片段 start 为 null，不瞎猜', () => {
  const segs = alignSegments('abc', [{ no: 1, voice: '完全不存在的一段话' }])
  assert.equal(segs[0].start, null)
  assert.equal(segs[0].exact, false)
})

test('estimateTimeline：按字数分时间，首尾接上', () => {
  const segs = [{ no: 1, voice: '一二三四五' }, { no: 2, voice: '一二三四五六七八九十' }]
  const { totalMs, segments } = estimateTimeline(segs)
  assert.equal(totalMs, Math.round((15 / SPEAK_RATE) * 60_000))
  assert.equal(segments[0].startMs, 0)
  assert.equal(segments[0].endMs, segments[1].startMs)
  assert.equal(segments[1].endMs, totalMs)
  assert.ok(segments[1].durationMs > segments[0].durationMs)
  assert.equal(spokenLength('一二三四五'), 5)
})

test('findInVoice / triggerMs：精确、去标点、转述都能落位', () => {
  const voice = '可你从来没在他的“地形”上站过一分钟。地理和气候，会直接塑造那儿的人。'
  assert.equal(findInVoice(voice, '地理和气候'), voice.indexOf('地理和气候'))
  // 引号挡住的，去标点后找
  const loose = findInVoice(voice, '从来没在他的地形上站过一分钟')
  assert.ok(loose > 0 && loose < voice.indexOf('地理和气候'))
  // 转述：只匹配到「地理和气候」
  const fuzzy = findInVoice(voice, '地理和气候塑造人')
  assert.equal(fuzzy, voice.indexOf('地理和气候'))
  assert.equal(findInVoice(voice, '完全无关的一句话'), -1)

  const segment = { voice, startMs: 0, endMs: 10_000 }
  const at = triggerMs(segment, '地理和气候')
  assert.ok(at > 5_000 && at <= 10_000)
  assert.equal(triggerMs(segment, ''), null)
})

test('buildVideoPlan：总时长、素材绑定、缺素材的警告', () => {
  const items = [{ id: 'it_godfather', title: '教父 · 葬礼与背叛' }]
  const plan = buildVideoPlan({ raw: CARD, draft: DRAFT, items })
  assert.equal(plan.timing, 'estimated')
  assert.equal(plan.segments.length, 2)
  assert.ok(plan.totalMs > 0)
  assert.equal(plan.segments[0].shots.length, 2)
  // 同一段里镜头时间单调不减
  const times = plan.segments.flatMap(s => s.shots.map(shot => shot.atMs))
  assert.deepEqual(times, [...times].sort((a, b) => a - b))

  const godfather = plan.refs.find(ref => ref.title === '教父')
  assert.equal(godfather.itemId, 'it_godfather')
  // 片段 1 两个镜头都算教父（第二个是从前一个继承的）+ 片段 2 一个
  assert.equal(godfather.count, 3)
  assert.deepEqual(plan.warnings, [])
})

test('buildVideoPlan：素材库里没有就记警告', () => {
  const plan = buildVideoPlan({ raw: CARD, draft: DRAFT, items: [] })
  assert.match(plan.warnings.join('\n'), /素材库里没有《教父》/)
  assert.equal(plan.refs[0].itemId, null)
})

test('别名：卡片里写素材名时精确命中', () => {
  const items = [
    { id: 'a', title: 'The funerals… and the betrayal | The Godfather', alias: '教父_葬礼搭肩与眼神' },
    { id: 'b', title: 'Only Business. #thegodfather', alias: '教父_只是生意' },
  ]
  const card = `# 【剪辑卡】别名

[片段 01｜测试]
- 口播：一句话。
- 画面：切《教父_只是生意》里泰西欧被带走那一下。
`
  const plan = buildVideoPlan({ raw: card, draft: '一句话。', items })
  const ref = plan.refs.find(row => row.title === '教父_只是生意')
  assert.equal(ref.itemId, 'b')
})

test('materialResolver：卡片写《教父》，靠关键词挑到对的那条', () => {
  const items = [
    { id: 'funeral', alias: '教父_葬礼搭肩与眼神', tags: ['葬礼', '搭肩', '眼神', '泰西欧'] },
    { id: 'business', alias: '教父_只是生意', tags: ['只是生意', '教堂', '洗礼', '泰西欧'] },
  ]
  const resolve = materialResolver(items, {})
  assert.equal(resolve({ material: '教父', text: '葬礼上泰西欧笑着走近迈克尔、热情搭肩' }).id, 'funeral')
  assert.equal(resolve({ material: '教父', text: '泰西欧被保镖截住、平静说出“告诉迈克，这只是生意”' }).id, 'business')
  assert.equal(resolve({ material: '教父', text: '片尾教堂洗礼，迈克尔眼神冷峻' }).id, 'business')
  // 都没中：沿用同段上一镜
  assert.equal(resolve({ material: '教父', text: '迈克尔独自坐在昏暗书房沉思' }, items[0]).id, 'funeral')
  // 没有上一镜：退回手动绑定
  const manual = materialResolver(items, { 教父: 'business' })
  assert.equal(manual({ material: '教父', text: '一段没有关键词的描述' }).id, 'business')
  // 精确别名优先
  assert.equal(resolve({ material: '教父_只是生意', text: '随便什么' }).id, 'business')
})

test('distinctScore：共有的关键词不算数', () => {
  const family = [
    { id: 'a', tags: ['葬礼', '搭肩', '泰西欧'] },
    { id: 'b', tags: ['教堂', '洗礼', '泰西欧'] },
  ]
  assert.equal(distinctScore(family, family[0], '葬礼上搭肩'), 2)
  assert.equal(distinctScore(family, family[0], '泰西欧教堂'), 0)
})

test('spreadShots：挤在同一时刻的镜头依次摊开', () => {
  const shots = spreadShots([{ atMs: 0 }, { atMs: 0 }, { atMs: 0 }], 0, 9000)
  assert.deepEqual(shots.map(s => s.atMs), [0, 3000, 6000])
})
