import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  creatorFromLink, creatorInsightPrompts, extractReaBreakdown, fallbackCreatorInsights,
  normalizeCreatorInsights, parseLink, platformLabel,
} from '../src/creator.js'
import { reaArgs } from '../src/rea.js'
import { extractUrl, unwrapXhsLoginUrl } from '../src/url.js'
import { cleanProfileName, fetchCreatorProfile, fetchYouTubeAuthor, profileFromXhsHtml, resolveSharedLink, xhsAuthorFromHtml } from '../src/creator-profile.js'
import { matchItemCreator, reconcileCreatorMatches, unlinkCreatorInspiration } from '../src/creator-match.js'
import { buildSeed, migrateState } from '../src/seed.js'
import { Store } from '../src/store.js'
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

const XHS_NOTE_URL = 'https://www.xiaohongshu.com/discovery/item/6766eb3f000000000b0207fe?app_platform=android&xsec_source=app_share&type=video&xsec_token=CBiXM13Sh5W8kJcThI2HVPLqK2hlw4W747s6dxERA9YwY%3D&apptime=1797954747'
const XHS_LOGIN_URL = `https://www.xiaohongshu.com/login?redirectPath=${encodeURIComponent(XHS_NOTE_URL.replace(/^https:/, 'http:'))}`

test('unwrapXhsLoginUrl：从小红书 302 登录页的 redirectPath 还原原帖链接', () => {
  const recovered = unwrapXhsLoginUrl(XHS_LOGIN_URL)
  assert.equal(recovered, XHS_NOTE_URL)
  assert.equal(new URL(recovered).searchParams.get('xsec_token'), 'CBiXM13Sh5W8kJcThI2HVPLqK2hlw4W747s6dxERA9YwY=')
  assert.equal(unwrapXhsLoginUrl(XHS_NOTE_URL), '')
  assert.equal(unwrapXhsLoginUrl('https://www.xiaohongshu.com/login?redirectPath=https%3A%2F%2Fevil.example%2Fx'), '')
  assert.equal(unwrapXhsLoginUrl('https://www.xiaohongshu.com/login?redirectPath=%2Fexplore%2Fabc'), 'https://www.xiaohongshu.com/explore/abc')
  assert.equal(unwrapXhsLoginUrl('https://www.xiaohongshu.com/login'), '')
  assert.equal(unwrapXhsLoginUrl('https://example.com/login?redirectPath=https%3A%2F%2Fwww.xiaohongshu.com%2Fexplore%2Fabc'), '')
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

test('xhsAuthorFromHtml / fetchYouTubeAuthor：从笔记和 oEmbed 补作者信息', async () => {
  const note = '<script>{"user":{"userId":"5cf3ab44000000001202b66c","nickName":"张骏"},"comments":[{"user":{"userId":"5f94e687000000000101f8b4","nickname":"Kanyikan"}}]}</script>'
  assert.deepEqual(xhsAuthorFromHtml(note), {
    platform: 'xiaohongshu', id: '5cf3ab44000000001202b66c', handle: '5cf3ab44000000001202b66c',
    name: '张骏', url: 'https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c',
  })
  assert.equal(xhsAuthorFromHtml('<html>没有作者</html>'), null)
  let called = ''
  const fetchImpl = async (url) => {
    called = String(url)
    return new Response(JSON.stringify({ author_name: 'Lin Makes', author_url: 'https://www.youtube.com/@linmakes' }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  const author = await fetchYouTubeAuthor('https://youtu.be/abcdefghijk', { fetchImpl })
  assert.match(called, /youtube\.com\/oembed/)
  assert.deepEqual(author, {
    platform: 'youtube', id: '', handle: '@linmakes', name: 'Lin Makes', url: 'https://www.youtube.com/@linmakes',
  })
})

test('matchItemCreator：内容里出现博主名或作者信息对上就关联；不相关的不关', () => {
  const creator = {
    id: 'cr_match', name: '张骏', profileName: '张骏', platform: 'xiaohongshu',
    handle: '5cf3ab44000000001202b66c', url: 'https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c',
  }
  assert.equal(matchItemCreator({ title: '聊聊张骏的 vlog 节奏' }, creator), 'text')
  assert.equal(matchItemCreator({ title: '没有名字', author: { platform: 'xiaohongshu', id: '5cf3ab44000000001202b66c', name: '别的名字' } }, creator), 'author')
  assert.equal(matchItemCreator({ title: '没有名字', author: { platform: 'xiaohongshu', id: 'other', name: '张骏' } }, creator), 'author')
  assert.equal(matchItemCreator({ title: '完全无关的一条' }, creator), null)
  const yt = { id: 'cr_yt', name: '林同学', profileName: '林同学', platform: 'youtube', handle: '@linmakes' }
  assert.equal(matchItemCreator({ title: '听 @linmakes 讲创作' }, yt), 'handle')
  assert.equal(matchItemCreator({ title: 'x', author: { platform: 'youtube', handle: '@linmakes', name: 'L' } }, yt), 'author')
})

test('reconcileCreatorMatches：自动关联文本、公众号作者和补抓的作者，可重复执行，可解除', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-match-'))
  try {
    const store = new Store(dir)
    await store.read()
    const creator = {
      id: 'cr_match', name: '张骏', profileName: '张骏', platform: 'xiaohongshu', handle: '5cf3ab44000000001202b66c',
      url: 'https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c', createdAt: '2026-12-16T00:00:00.000Z',
    }
    await store.mutate('test seed', (draft) => {
      draft.creators = [creator]
      draft.items = [
        { id: 'i_text', kind: 'note', title: '张骏这条片子的节奏', body: '', createdAt: '2026-12-16T01:00:00.000Z' },
        { id: 'i_author', kind: 'web', title: '小红书笔记', url: 'https://xhslink.com/o/author', clip: { status: 'done', platform: 'xiaohongshu' }, createdAt: '2026-12-16T02:00:00.000Z' },
        { id: 'i_wechat', kind: 'web', title: '一篇公众号文章', clip: { status: 'done', platform: 'wechat', article: { author: '张骏', title: '一篇公众号文章' } }, createdAt: '2026-12-16T03:00:00.000Z' },
        { id: 'i_none', kind: 'note', title: '完全不相关', createdAt: '2026-12-16T04:00:00.000Z' },
      ]
      return draft
    })
    const fetched = []
    const hydrateImpl = async (item) => {
      fetched.push(item.id)
      return { platform: 'xiaohongshu', id: '5cf3ab44000000001202b66c', name: '别名', handle: '5cf3ab44000000001202b66c', url: '' }
    }
    const first = await reconcileCreatorMatches(store, 'cr_match', { hydrateImpl })
    assert.equal(first.linked, 3)
    assert.equal(first.hydrated, 1)
    assert.deepEqual(fetched, ['i_author'])
    let state = await store.read()
    assert.deepEqual(state.items.find(it => it.id === 'i_text').creatorIds, ['cr_match'])
    assert.deepEqual(state.items.find(it => it.id === 'i_author').creatorIds, ['cr_match'])
    assert.equal(state.items.find(it => it.id === 'i_author').author.id, '5cf3ab44000000001202b66c')
    assert.equal(state.items.find(it => it.id === 'i_wechat').author.name, '张骏')
    assert.deepEqual(state.items.find(it => it.id === 'i_none').creatorIds ?? [], [])
    assert.ok(state.creators[0].lastMatchedAt)

    const second = await reconcileCreatorMatches(store, 'cr_match', { hydrateImpl: async () => { throw new Error('should not fetch') } })
    assert.equal(second.linked, 0)
    assert.equal(second.hydrated, 0)

    await unlinkCreatorInspiration(store, 'cr_match', 'i_text')
    state = await store.read()
    assert.deepEqual(state.items.find(it => it.id === 'i_text').creatorIds, [])
    assert.deepEqual(state.items.find(it => it.id === 'i_author').creatorIds, ['cr_match'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('migrateState：旧版记成笔记的小红书分享文案，自动修成链接条目并清掉标题里的链接', () => {
  const state = migrateState({
    items: [
      { id: 'n1', kind: 'note', title: '马年快过去了 放自己一马 https://xhslink.com/o/Nn6ZHAWmNL 来【小红书】逛逛这篇笔记吧~', body: '' },
      { id: 'n2', kind: 'note', title: '只是一个普通链接 https://example.com/a', body: '' },
    ],
  })
  const fixed = state.items.find(it => it.id === 'n1')
  assert.equal(fixed.kind, 'web')
  assert.equal(fixed.url, 'https://xhslink.com/o/Nn6ZHAWmNL')
  assert.equal(fixed.title, '马年快过去了 放自己一马')
  assert.equal(fixed.autoClip, true)
  assert.equal(state.items.find(it => it.id === 'n2').kind, 'note')
})

test('migrateState：旧剪藏里的小红书登录页链接还原成原帖并重算 sourceKey', () => {
  const state = migrateState({
    items: [{
      id: 'xhs_login', kind: 'web', title: '小红书 - 你的生活兴趣社区',
      url: XHS_LOGIN_URL, sourceKey: XHS_LOGIN_URL,
      clip: { status: 'error', platform: 'xiaohongshu', sourceUrl: XHS_LOGIN_URL },
    }],
  })
  const fixed = state.items.find(it => it.id === 'xhs_login')
  assert.equal(fixed.url, XHS_NOTE_URL)
  assert.equal(fixed.clip.sourceUrl, XHS_NOTE_URL)
  assert.equal(fixed.sourceKey, 'https://www.xiaohongshu.com/explore/6766eb3f000000000b0207fe')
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

    const added = await call('POST', 'creator/add', { url: 'https://www.youtube.com/@someone/videos', note: '学钩子', fetchProfile: false, matchInspirations: false })
    assert.equal(added.status, 200)
    assert.equal(added.body.name, '@someone')
    assert.equal(added.body.existing, false)
    const creatorId = added.body.creatorId
    assert.equal(added.body.state.creators[0].platform, 'youtube')
    assert.equal(added.body.state.creators[0].url, 'https://www.youtube.com/@someone')

    const again = await call('POST', 'creator/add', { url: 'https://www.youtube.com/@someone', name: '阿哲', fetchProfile: false, matchInspirations: false })
    assert.equal(again.status, 200)
    assert.equal(again.body.existing, true)
    assert.equal(again.body.creatorId, creatorId)
    assert.equal(again.body.state.creators.length, 1)
    assert.equal(again.body.state.creators[0].name, '阿哲')

    const named = await call('POST', 'creator/add', { name: '没有主页的博主', platform: 'douyin', matchInspirations: false })
    assert.equal(named.status, 200)
    assert.equal(named.body.state.creators.length, 2)
    assert.equal(named.body.state.creators[0].platform, 'douyin')

    const updated = await call('POST', 'creator/update', { id: creatorId, name: '阿哲不加班', note: '先学口播结构' })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.state.creators.find(row => row.id === creatorId).name, '阿哲不加班')
    assert.equal(updated.body.state.creators.find(row => row.id === creatorId).note, '先学口播结构')

    const addedItem = await call('POST', 'ops', { ops: [{ op: 'add_item', kind: 'note', title: '阿哲不加班的三秒钩子', body: '拆一下这条的思路' }], label: '记下灵感' })
    const itemId = addedItem.body.receipts?.[0]?.target
    assert.ok(itemId)
    const matched = await call('POST', 'creator/match', { id: creatorId })
    assert.equal(matched.status, 200)
    assert.equal(matched.body.linked, 1)
    let matchedItem = matched.body.state.items.find(row => row.id === itemId)
    assert.deepEqual(matchedItem.creatorIds, [creatorId])
    const unlinked = await call('POST', 'creator/unlink-item', { creatorId, itemId })
    assert.equal(unlinked.status, 200)
    matchedItem = unlinked.body.state.items.find(row => row.id === itemId)
    assert.deepEqual(matchedItem.creatorIds, [])
    // 再次收藏同一个博主时会自动扫一次已有灵感，这次不用手动点「重新匹配」
    const relinked = await call('POST', 'creator/add', { url: 'https://www.youtube.com/@someone', name: '阿哲不加班', fetchProfile: false })
    assert.equal(relinked.status, 200)
    assert.equal(relinked.body.linkedCount, 1)
    assert.deepEqual(relinked.body.state.items.find(row => row.id === itemId).creatorIds, [creatorId])

    // 已关联的灵感里已经有视频时，可以直接提升为一条拆解素材，同时保留来源灵感。
    const sourceUrl = 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf'
    const direct = new Store(join(dir, 'media-desk'))
    await direct.read()
    await direct.mutate('seed source clip', (draft) => {
      const row = draft.items.find(item => item.id === itemId)
      row.url = sourceUrl
      row.kind = 'web'
      delete row.sourceKey
      row.clip = {
        status: 'done', platform: 'xiaohongshu', sourceUrl,
        video: { src: 'media-desk/files/test.mp4', poster: 'media-desk/files/test.jpg', dur: 10_000 },
      }
      return draft
    })
    const made = await call('POST', 'creator-video/from-source', { creatorId, itemId })
    assert.equal(made.status, 200)
    assert.ok(made.body.videoId)
    const sm = made.body.state.creatorVideos.find(video => video.id === made.body.videoId)
    assert.equal(sm.sourceItemId, itemId)
    assert.equal(sm.sourceKey, sourceUrl)
    assert.equal(made.body.state.items.find(item => item.id === itemId).sourceKey, sourceUrl)
    const madeAgain = await call('POST', 'creator-video/from-source', { creatorId, itemId })
    assert.equal(madeAgain.status, 200)
    assert.equal(madeAgain.body.videoId, made.body.videoId)
    assert.equal(madeAgain.body.reused, true)
    assert.equal(madeAgain.body.state.creatorVideos.length, 1)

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
