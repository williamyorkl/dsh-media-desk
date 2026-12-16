import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  creatorFromLink, creatorInsightPrompts, extractReaBreakdown, fallbackCreatorInsights,
  normalizeCreatorInsights, parseLink, platformLabel,
} from '../src/creator.js'
import { reaArgs } from '../src/rea.js'
import { extractUrl } from '../src/url.js'
import { cleanProfileName, fetchCreatorProfile, profileFromXhsHtml, resolveSharedLink } from '../src/creator-profile.js'
import { buildSeed, migrateState } from '../src/seed.js'
import plugin from '../src/host.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const NOW = new Date('2026-12-16T10:00:00+08:00')

test('parseLink 区分博主主页、单条 Post 和认不出的链接', () => {
  assert.deepEqual(parseLink('https://www.xiaohongshu.com/user/profile/65f0a1b2c3d4e5f6a7b8c9d0'), {
    url: 'https://www.xiaohongshu.com/user/profile/65f0a1b2c3d4e5f6a7b8c9d0', platform: 'xiaohongshu', kind: 'profile', handle: '65f0a1b2c3d4e5f6a7b8c9d0',
  })
  assert.equal(parseLink('https://www.xiaohongshu.com/explore/65f0a1b2c3d4e5f6a7b8c9d0').kind, 'post')
  assert.deepEqual(parseLink('https://www.youtube.com/@somecreator/videos'), {
    url: 'https://www.youtube.com/@somecreator', platform: 'youtube', kind: 'profile', handle: '@somecreator',
  })
  assert.deepEqual(parseLink('https://youtu.be/abcdefghijk'), {
    url: 'https://www.youtube.com/watch?v=abcdefghijk', platform: 'youtube', kind: 'post', handle: '',
  })
  assert.equal(parseLink('https://www.bilibili.com/video/BV1xx411c7mD?spm_id_from=333.1007').url, 'https://www.bilibili.com/video/BV1xx411c7mD')
  assert.equal(parseLink('https://space.bilibili.com/123456').kind, 'profile')
  assert.equal(parseLink('https://x.com/someone/status/1234567890').kind, 'post')
  assert.equal(parseLink('https://x.com/someone').kind, 'profile')
  assert.equal(parseLink('https://www.douyin.com/user/MS4wLjABAAAA1234567890').kind, 'profile')
  assert.equal(parseLink('https://www.douyin.com/video/7123456789012345678').kind, 'post')
  assert.equal(parseLink('https://www.tiktok.com/@someone/video/7123456789012345678').kind, 'post')
  assert.equal(parseLink('https://www.instagram.com/p/abc123/').kind, 'post')
  assert.equal(parseLink('https://www.instagram.com/someone/').kind, 'profile')
  assert.equal(parseLink('https://example.com/author').kind, 'link')
  assert.equal(parseLink('not a link'), null)
})

test('extractUrl：从整段分享文案里抽出第一条链接，并去掉句尾标点', () => {
  assert.equal(extractUrl('点击链接或复制口令查看Ta的主页>> https://xhslink.com/o/6dmbVQP6NDL'), 'https://xhslink.com/o/6dmbVQP6NDL')
  assert.equal(extractUrl('看这个 http://xhslink.com/a/abc，复制打开'), 'http://xhslink.com/a/abc')
  assert.equal(extractUrl('见 https://example.com/a?x=1&y=2。'), 'https://example.com/a?x=1&y=2')
  assert.equal(extractUrl('（https://example.com/a).'), 'https://example.com/a')
  assert.equal(extractUrl('这里没有链接'), '')
})

test('parseLink：小红书链接保留 xsec_token，打开时不容易被送回登录页', () => {
  const link = parseLink('https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c?xsec_token=abc%3D&xsec_source=app_share&xhsshare=CopyLink')
  assert.equal(link.kind, 'profile')
  assert.equal(link.handle, '5cf3ab44000000001202b66c')
  assert.match(link.url, /xsec_token=abc%3D/)
  assert.match(link.url, /xsec_source=app_share/)
  const note = parseLink('https://www.xiaohongshu.com/explore/65f0a1b2c3d4e5f6a7b8c9d0?xsec_token=tok')
  assert.equal(note.kind, 'post')
  assert.match(note.url, /xsec_token=tok/)
})

const XHS_HTML = `<!doctype html><html><head>
<title>@张骏 的个人主页</title>
<meta name="description" content="张骏在「小红书」上有834.1万位粉丝，已关注445人，来「小红书」查看更多张骏分享的视频和笔记">
</head><body>
<script>var state={"userInfo":{"nickname":"张骏","desc":"有时候我想一点东西","fans":"834.1万"}};</script>
<img src="https://sns-avatar-qc.xhscdn.com/avatar/6319c6a96d8a6c925a62bf05.jpg">
</body></html>`

test('profileFromXhsHtml / cleanProfileName：解析昵称、简介、头像、粉丝数', () => {
  const info = profileFromXhsHtml(XHS_HTML)
  assert.equal(info.name, '张骏')
  assert.equal(info.bio, '有时候我想一点东西')
  assert.equal(info.followers, 8341000)
  assert.equal(info.avatar, 'https://sns-avatar-qc.xhscdn.com/avatar/6319c6a96d8a6c925a62bf05.jpg')
  assert.equal(cleanProfileName('@张骏 的个人主页', 'xiaohongshu'), '张骏')
  assert.equal(cleanProfileName('Some Channel - YouTube', 'youtube'), 'Some Channel')
})

test('resolveSharedLink：短链先跟 302 找到主页，再交给 parseLink；fetchCreatorProfile 抓主页资料', async () => {
  const profileUrl = 'https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c?xsec_token=abc%3D&xsec_source=app_share'
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).includes('xhslink.com')) {
      return new Response(null, { status: 302, headers: { location: profileUrl } })
    }
    return new Response(XHS_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  const checkUrl = async value => new URL(value)
  const parsed = await resolveSharedLink('复制口令查看Ta的主页 https://xhslink.com/o/6dmbVQP6NDL', { fetchImpl, checkUrl })
  assert.equal(parsed.kind, 'profile')
  assert.equal(parsed.platform, 'xiaohongshu')
  assert.equal(parsed.handle, '5cf3ab44000000001202b66c')
  assert.equal(parsed.url, profileUrl)
  assert.ok(calls.some(url => url.includes('xhslink.com')))
  const info = await fetchCreatorProfile(parsed, { fetchImpl, checkUrl })
  assert.equal(info.name, '张骏')
  assert.equal(info.followers, 8341000)
})

test('resolveSharedLink：小红书笔记短链跟到单条内容，保留 xsec_token', async () => {
  const noteUrl = 'https://www.xiaohongshu.com/explore/65f0a1b2c3d4e5f6a7b8c9d0?xsec_token=tok%3D&xsec_source=app_share'
  const fetchImpl = async (url) => {
    if (String(url).includes('xhslink.com')) return new Response(null, { status: 302, headers: { location: noteUrl } })
    return new Response('<!doctype html><title>笔记</title>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const parsed = await resolveSharedLink('【标题】 https://xhslink.com/a/abc，快来看', { fetchImpl, checkUrl: async value => new URL(value) })
  assert.equal(parsed.kind, 'post')
  assert.equal(parsed.platform, 'xiaohongshu')
  assert.equal(parsed.url, noteUrl)
})

test('creatorFromLink：名字优先用用户输入，其次用主页 handle', () => {
  assert.equal(creatorFromLink('https://www.youtube.com/@someone', '阿哲').name, '阿哲')
  assert.equal(creatorFromLink('https://www.youtube.com/@someone').name, '@someone')
  assert.equal(creatorFromLink('https://space.bilibili.com/123456').platform, 'bilibili')
  assert.equal(platformLabel('xiaohongshu', 'en'), 'RedNote')
  assert.equal(platformLabel('bilibili', 'zh'), 'B站')
})

function sampleBreakdown() {
  return {
    schema: 'rea_video.breakdown.v1',
    tool: { name: 'rea-video', version: '0.1.0' },
    lang: 'zh',
    source: { filename: 'ref.mp4', width: 1080, height: 1920, fps: 30, duration: 12, aspect_ratio: '9:16', has_audio: true },
    summary: {
      duration: 12, shots: 3, verdict: '实拍口播，字幕由后期叠加', confidence: 0.82, avg_shot_s: 4, vlm: 'off',
      aspects: ['景别：中近景'],
    },
    shots: [
      { index: 1, start: 0, end: 3, base: { label: 'live_action', label_zh: '实拍', confidence: 0.8, evidence: ['人脸'] }, review: { description: '博主对镜头开口' }, narrative: { role: 'hook', point: '用反常识开场' } },
      { index: 2, start: 3, end: 8, base: { label: 'live_action', label_zh: '实拍', confidence: 0.78 }, review: { description: '举例' }, narrative: { role: 'proof', point: '给一个真实案例' } },
      { index: 3, start: 8, end: 12, base: { label: 'live_action', label_zh: '实拍', confidence: 0.76 }, review: { description: '收束' }, narrative: { role: 'payoff', point: '给结论' } },
    ],
    narrative: [
      { start: 0, end: 3, shots: [1], role: 'hook', role_zh: '抓注意', points: ['用反常识开场'] },
      { start: 3, end: 8, shots: [2], role: 'proof', role_zh: '给证据', points: ['给一个真实案例'] },
      { start: 8, end: 12, shots: [3], role: 'payoff', role_zh: '给结论', points: ['给结论'] },
    ],
    review_story: {
      summary: '一条用反常识钩子开场的口播', hook: '开头 3 秒直接否定一个常见说法',
      highlights: ['0–3 秒先抛反常识结论，让人想看下去', '8–12 秒用一句判断收束'],
    },
    speech: { lines: [
      { start: 0, end: 3, text: '如果你也这样想，那可能错了' },
      { start: 3, end: 8, text: '我之前就是这么做的' },
      { start: 8, end: 12, text: '其实你缺的不是努力' },
    ] },
    packaging: { summary_zh: ['逐句字幕，关键词标黄'] },
    audio: { has_audio: true, voice: { present: true, ratio: 0.7 }, music: { present: true, tempo_bpm: 110 }, beat_synced_edit: true },
    audio_plan: { sfx_merged: [{ t: 1.2 }] },
  }
}

test('extractReaBreakdown：保留镜头、叙事、字幕、包装、声音，裁掉无关大字段', () => {
  const rea = extractReaBreakdown(sampleBreakdown())
  assert.equal(rea.source.duration, 12)
  assert.equal(rea.summary.shots, 3)
  assert.equal(rea.summary.vlm, 'off')
  assert.equal(rea.story.hook, '开头 3 秒直接否定一个常见说法')
  assert.equal(rea.narrative.length, 3)
  assert.equal(rea.narrative[0].role, 'hook')
  assert.equal(rea.narrative[0].roleLabel, '抓注意')
  assert.equal(rea.shots[0].point, '用反常识开场')
  assert.equal(rea.shots[0].description, '博主对镜头开口')
  assert.equal(rea.speech.length, 3)
  assert.deepEqual(rea.packaging.summary, ['逐句字幕，关键词标黄'])
  assert.equal(rea.audio.tempoBpm, 110)
  assert.equal(rea.audio.beatSynced, true)
  assert.equal(rea.audio.sfxCount, 1)
  assert.equal(rea.hugeRawField, undefined)
})

test('fallbackCreatorInsights：从 REA 叙事和字幕提取爆点、共鸣、结构、表达', () => {
  const rea = extractReaBreakdown(sampleBreakdown())
  const insight = fallbackCreatorInsights(rea, 'zh')
  assert.match(insight.summary, /反常识/)
  assert.ok(insight.viral.length >= 2)
  assert.ok(insight.viral.some(row => row.start === 0 && /开头/.test(row.why)))
  assert.ok(insight.viral.some(row => row.label === '结论落点'))
  assert.equal(insight.resonance.length, 2)
  assert.ok(insight.resonance.some(row => row.quote === '如果你也这样想，那可能错了'))
  assert.deepEqual(insight.structure.map(row => row.label), ['抓注意', '给证据', '给结论'])
  assert.ok(insight.expression.some(row => row.aspect === '剪辑节奏' && /3 个镜头/.test(row.detail)))
  assert.ok(insight.expression.some(row => row.aspect === '包装'))
  assert.ok(insight.expression.some(row => row.aspect === '声音' && /110 BPM/.test(row.detail)))
})

test('extractReaBreakdown：旧版 vlm 是长备注时，从 analysis.vlm.status 取短状态', () => {
  const raw = sampleBreakdown()
  raw.summary.vlm = '未开 VLM；实拍/AI/3D 的区分只靠像素统计，可信度有限。'
  raw.analysis = { vlm: { used: false, requested: false, status: 'off' } }
  assert.equal(extractReaBreakdown(raw).summary.vlm, 'off')
  raw.analysis.vlm = { used: true, requested: true, status: 'partial' }
  assert.equal(extractReaBreakdown(raw).summary.vlm, 'partial')
})

test('normalizeCreatorInsights：夹时间、缺项保底、空模型结果不抛错', () => {
  const rea = extractReaBreakdown(sampleBreakdown())
  const raw = {
    summary: '模型的一句话',
    viral: [{ start: -3, end: 99, label: '反转', quote: '你缺的不是努力', why: '反常识收束', evidence: '结论段' }],
    resonance: [{ start: 9, end: null, quote: '其实你缺的不是努力', why: '被说中' }],
    structure: [{ start: 0, end: 4, label: '钩子', description: '先否定常见说法' }],
    expression: [{ aspect: '语气', detail: '像朋友聊天' }],
  }
  const out = normalizeCreatorInsights(raw, rea, { lang: 'zh' })
  assert.equal(out.summary, '模型的一句话')
  assert.deepEqual(out.viral[0], { start: 0, end: 12, label: '反转', quote: '你缺的不是努力', why: '反常识收束', evidence: '结论段' })
  assert.equal(out.resonance[0].start, 9)
  assert.ok(out.resonance[0].end > out.resonance[0].start)
  assert.equal(out.structure[0].label, '钩子')
  assert.equal(out.expression[0].aspect, '语气')
  const empty = normalizeCreatorInsights({}, rea, { lang: 'zh' })
  assert.ok(empty.viral.length > 0 && empty.resonance.length > 0 && empty.structure.length > 0 && empty.expression.length > 0)
  assert.ok(!Number.isNaN(empty.viral[0].start))
})

test('creatorInsightPrompts：把 REA 事实和字幕带进第二轮归纳', () => {
  const rea = extractReaBreakdown(sampleBreakdown())
  const { system, user } = creatorInsightPrompts({ title: '反常识口播', url: 'https://example.com/v' }, { name: '阿哲', platform: 'douyin', handle: 'azhe', note: '学钩子' }, rea)
  assert.match(system, /不要编造播放量/)
  assert.match(system, /"viral"/)
  assert.match(user, /如果你也这样想/)
  assert.match(user, /阿哲/)
  assert.match(user, /开头 3 秒直接否定一个常见说法/)
})

test('migrateState / buildSeed 给风格库留好 creators 和 creatorVideos', () => {
  const fresh = buildSeed(NOW)
  assert.deepEqual(fresh.creators, [])
  assert.deepEqual(fresh.creatorVideos, [])
  const legacy = migrateState({ items: [], people: [], angles: [], skills: [], accounts: [], metrics: [] })
  assert.deepEqual(legacy.creators, [])
  assert.deepEqual(legacy.creatorVideos, [])
  // 旧写作风格和规则还在，只是从风格页搬到写稿处
  assert.ok(legacy.styles.length > 0)
})

test('reaArgs：按语言和默认不找特殊时刻拼参数', () => {
  assert.deepEqual(reaArgs('/tmp/a.mp4', '/tmp/out', 'zh'), ['decompose', '/tmp/a.mp4', '-o', '/tmp/out', '--lang', 'zh', '--no-moments'])
  assert.deepEqual(reaArgs('/tmp/a.mp4', '/tmp/out', 'en'), ['decompose', '/tmp/a.mp4', '-o', '/tmp/out', '--lang', 'en', '--no-moments'])
})

test('host 路由：收藏博主、去重改名、编辑、删除，以及 Post 挂错位置的明确报错', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-creator-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    let handler = null
    const ctx = {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: options => { handler = options.handler } },
    }
    plugin.apply(ctx)
    const call = (method, path, body, lang = 'zh') => new Promise((resolve) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
      const req = {
        url: `/media-desk/${path}`, method,
        headers: { 'x-media-desk-lang': lang, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        async *[Symbol.asyncIterator]() { if (payload) yield payload },
      }
      const res = { statusCode: 0, headersSent: false, setHeader() {}, end: raw => resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
      handler(req, res)
    })

    const initial = await call('GET', 'state')
    assert.equal(initial.status, 200)
    assert.deepEqual(initial.body.state.creators, [])
    assert.deepEqual(initial.body.state.creatorVideos, [])
    assert.equal(typeof initial.body.reaAvailable, 'boolean')

    const added = await call('POST', 'creator/add', { url: 'https://www.youtube.com/@someone/videos', note: '学钩子', fetchProfile: false })
    assert.equal(added.status, 200)
    assert.equal(added.body.name, '@someone')
    assert.equal(added.body.existing, false)
    const creatorId = added.body.creatorId
    assert.equal(added.body.state.creators[0].platform, 'youtube')
    assert.equal(added.body.state.creators[0].url, 'https://www.youtube.com/@someone')

    const again = await call('POST', 'creator/add', { url: 'https://www.youtube.com/@someone', name: '阿哲', fetchProfile: false })
    assert.equal(again.status, 200)
    assert.equal(again.body.existing, true)
    assert.equal(again.body.creatorId, creatorId)
    assert.equal(again.body.state.creators.length, 1)
    assert.equal(again.body.state.creators[0].name, '阿哲')

    const named = await call('POST', 'creator/add', { name: '没有主页的博主', platform: 'douyin' })
    assert.equal(named.status, 200)
    assert.equal(named.body.state.creators.length, 2)
    assert.equal(named.body.state.creators[0].platform, 'douyin')

    const updated = await call('POST', 'creator/update', { id: creatorId, name: '阿哲不加班', note: '先学口播结构' })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.state.creators.find(row => row.id === creatorId).name, '阿哲不加班')
    assert.equal(updated.body.state.creators.find(row => row.id === creatorId).note, '先学口播结构')

    const wrongProfile = await call('POST', 'creator/add', { url: 'https://www.youtube.com/watch?v=abcdefghijk' })
    assert.equal(wrongProfile.status, 400)
    assert.match(wrongProfile.body.error, /单条 Post/)

    const noCreator = await call('POST', 'creator-video/add', { creatorId: 'nope', url: 'https://www.youtube.com/watch?v=abcdefghijk' })
    assert.equal(noCreator.status, 400)
    const startProfile = await call('POST', 'creator-video/add', { creatorId, url: 'https://www.youtube.com/@someone' })
    assert.equal(startProfile.status, 400)
    assert.match(startProfile.body.error, /博主主页/)

    const duplicatePost = await call('POST', 'creator-video/add', { creatorId, url: 'https://www.youtube.com/@someone' })
    assert.equal(duplicatePost.status, 400)

    const deleted = await call('POST', 'creator/delete', { id: creatorId })
    assert.equal(deleted.status, 200)
    assert.equal(deleted.body.state.creators.some(row => row.id === creatorId), false)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
