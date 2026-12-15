// 电影哲思全链路测试：频道人设、总编审稿润色、搜片打分、视觉镜头索引与语义匹配、行内视频稿解析、导演级防循环出片。
import assert from 'node:assert/strict'
import test from 'node:test'
import { channelContextBlock, FILM_PHILOSOPHY_PRESET, hasPersona, normalizePersona } from '../src/persona.js'
import { normalizePolishResult, polishPrompts } from '../src/polish.js'
import { cardGenPrompts, findExistingFilmItem, normalizeFilmSpecs, scoreYoutubeCandidate } from '../src/film-fetch.js'
import { buildSceneRanges } from '../src/scenes.js'
import { fallbackMatchShots, matchShotsPrompts, normalizeShotMatches, parseFrameDescription, visionConfig } from '../src/visual-index.js'
import { buildVideoPlan, extractHighlights, extractSfxCues, parseCard, parseShots, pickStartSec } from '../src/video-card.js'
import { bgmQueryFor, fitModeFor, pickMeta, planShotSlices, sfxQueryFor } from '../src/video-build.js'
import { publicSettings } from '../src/settings.js'

test('persona：规范化、兜底与全链路上下文组装', () => {
  assert.equal(normalizePersona(null), null)
  assert.equal(normalizePersona({ positioning: '   ' }), null)
  const p = normalizePersona(FILM_PHILOSOPHY_PRESET)
  assert.ok(p.positioning.includes('电影片段'))
  assert.equal(hasPersona({ persona: p }), true)
  assert.equal(hasPersona({ note: '' }), false)

  const state = {
    projects: [{ id: 'pj_1', name: 'N人的哲思圣地', persona: p }],
    skills: [{ id: 's1', name: '少说教', rule: '用画面代替说理', status: 'active' }],
    styles: [],
    items: [
      { id: 'it_1', title: 'Dune sandworm', alias: '沙丘2_驾驭沙虫', pools: ['footage'], clip: { video: { src: 'x.mp4', dur: 120_000 } }, visualIndex: { scenes: [{ index: 0 }, { index: 1 }] } },
    ],
  }
  const post = { id: 'po_1', projectId: 'pj_1', title: '地图', footageIds: ['it_1'] }
  const block = channelContextBlock(state, post)
  assert.match(block, /<channel_persona>/)
  assert.match(block, /N人的哲思圣地/)
  assert.match(block, /选材与剪裁边界/)
  assert.match(block, /<channel_rules>/)
  assert.match(block, /《沙丘2_驾驭沙虫》/)
  assert.match(block, /已视觉索引 2 镜/)
})

test('polish：总编审稿提示词注入频道人设，输出规范化清洗非法 action', () => {
  const state = {
    projects: [{ id: 'pj_1', name: '哲思频道', persona: FILM_PHILOSOPHY_PRESET }],
    items: [],
    skills: [],
    styles: [],
  }
  const post = { id: 'po_1', projectId: 'pj_1', title: '世界观', draft: '在河北是大平原，在沙丘是漫天黄沙。', inspirationIds: [], footageIds: [] }
  const { system, user } = polishPrompts({ state, post, instruction: '删掉现实地理，强化沙丘海洋与沙漠对比' })
  assert.match(system, /总编兼导演/)
  assert.match(user, /<channel_persona>/)
  assert.match(user, /删掉现实地理/)

  const norm = normalizePolishResult({
    summary: '结构偏散，应删除现实地理段',
    diagnosis: [
      { action: 'delete', target: '河北平原', reason: '无电影载体', suggestion: '改用沙丘卡拉丹海洋星对比' },
      { action: 'invalid_action', target: '结尾', reason: '偏平', suggestion: '加强收束' },
    ],
    filmIdeas: [{ alias: '《沙丘_卡拉丹海洋》', movie: '沙丘', scene: '雨夜海面', queryEn: 'Dune Caladan ocean scene 4K' }],
    revisedTitle: '你的世界观，缺的是一张真实地图',
    revisedDraft: '\n润色后的正文。\n',
  }, post)
  assert.equal(norm.diagnosis.length, 2)
  assert.equal(norm.diagnosis[0].action, 'delete')
  assert.equal(norm.diagnosis[1].action, 'tighten')
  assert.equal(norm.filmIdeas[0].alias, '沙丘_卡拉丹海洋')
  assert.equal(norm.revisedDraft, '润色后的正文。')
})

test('film-fetch：YouTube 电影切片打分偏好高清名场面、过滤解说与长全片', () => {
  const spec = { alias: '沙丘2_驾驭沙虫', movie: 'Dune Part Two', scene: 'Paul rides sandworm', queryEn: 'Dune Part Two Paul rides sandworm 4K' }
  const good = { id: 'a1', title: 'Dune: Part Two - Paul Rides the Sandworm Scene (4K HDR)', duration: 240, channel: 'ClipZone', view_count: 850000 }
  const reaction = { id: 'a2', title: 'Dune Part Two Sandworm REACTION & Review Breakdown!', duration: 1100, channel: 'ReactGuy', view_count: 50000 }
  const essay = { id: 'a3', title: '一口气看完《沙丘2》深度解析影评', duration: 1500, channel: '解说', view_count: 300000 }
  const shortSpam = { id: 'a4', title: 'Dune edit #shorts tiktok', duration: 12, channel: 'Edits', view_count: 9000 }

  assert.ok(scoreYoutubeCandidate(good, spec) > scoreYoutubeCandidate(reaction, spec) + 50)
  assert.ok(scoreYoutubeCandidate(good, spec) > scoreYoutubeCandidate(essay, spec) + 50)
  assert.ok(scoreYoutubeCandidate(good, spec) > scoreYoutubeCandidate(shortSpam, spec) + 40)

  const items = [
    { id: 'i1', title: 'Dune 1', alias: '沙丘_岳医生背叛', clip: { video: { src: 'a.mp4' } } },
    { id: 'i2', title: '纯文字', alias: '沙丘2_驾驭沙虫', kind: 'note' },
  ]
  assert.equal(findExistingFilmItem(items, { alias: '沙丘_岳医生背叛' })?.id, 'i1')
  assert.equal(findExistingFilmItem(items, { alias: '沙丘2_驾驭沙虫' }), null)

  const specs = normalizeFilmSpecs([{ alias: '教父_葬礼', movie: '教父', queryEn: 'Godfather funeral scene' }], [{ title: '教父_葬礼' }, { title: '星际穿越_五维书架' }])
  assert.equal(specs.length, 2)
  assert.equal(specs[1].alias, '星际穿越_五维书架')
  assert.match(specs[1].queryZh, /星际穿越/)

  const cg = cardGenPrompts({ state: { projects: [], items: [], skills: [], styles: [] }, post: { title: 'T', draft: '一段正文。' } })
  assert.match(cg.user, /<confirmed_draft>/)
  assert.match(cg.user, /filmSpecs/)
})

test('scenes：切点去重、超长镜头自动细分、代表帧避开 0 秒黑场', () => {
  // 含 0.2s 淡入、间距 <2s 的闪切，以及 40s 超长段
  const res = buildSceneRanges([0.2, 3.0, 3.8, 45.0, 59.5], 60, { minGap: 2.0, maxScene: 14, limit: 18 })
  assert.ok(!res.cuts.includes(0.2), '开头 0.5s 内切点应丢弃')
  assert.ok(!res.cuts.includes(3.8), '间距小于 2s 的抖动切点应过滤')
  // 3s -> 45s 有 42 秒，应被自动细分成多段而不是只抽 1 帧
  assert.ok(res.ranges.length >= 5, `实际段数 ${res.ranges.length}`)
  assert.ok(res.ranges[0].mid > 0, '第 0 段代表帧应避开 0.0s 淡入黑场')
  for (let i = 1; i < res.ranges.length; i += 1) {
    assert.ok(res.ranges[i].start >= res.ranges[i - 1].start)
  }
})

test('visual-index：自动识别智谱视觉配置、解析单帧 JSON 与防相邻重复匹配', () => {
  const autoZhipu = visionConfig({ image: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', apiKey: 'sk-test' } })
  assert.equal(autoZhipu.ok, true)
  assert.equal(autoZhipu.model, 'glm-4v-flash')

  const explicit = visionConfig({ vision: { baseUrl: 'https://v.example.com/v1', apiKey: 'k', model: 'qwen-vl-max' } })
  assert.equal(explicit.ok, true)
  assert.equal(explicit.model, 'qwen-vl-max')

  const none = visionConfig({})
  assert.equal(none.ok, false)

  const parsedJson = parseFrameDescription('```json\n{"shotType":"特写","subjects":"迈克尔","action":"眼神突然变冷","mood":"压抑冷峻","desc":"特写，迈克尔眼神骤冷盯着对方"}\n```')
  assert.equal(parsedJson.shotType, '特写')
  assert.match(parsedJson.desc, /迈克尔/)

  const parsedPlain = parseFrameDescription('远景，一群人正在葬礼上交谈，表情严肃。')
  assert.match(parsedPlain.desc, /葬礼/)

  const items = [{
    id: 'it_gf',
    alias: '教父_葬礼搭肩与眼神',
    visualIndex: {
      duration: 55,
      scenes: [
        { index: 0, start: 0, end: 12, shotType: '远景', subjects: '人群', action: '葬礼人群聚集', mood: '肃穆', desc: '葬礼远景人群聚集' },
        { index: 1, start: 12, end: 28, shotType: '中景', subjects: '泰西欧和迈克尔', action: '泰西欧笑着走近搭肩寒暄', mood: '虚伪热情', desc: '泰西欧笑脸搭肩和迈克尔说话' },
        { index: 2, start: 42, end: 52, shotType: '特写', subjects: '迈克尔', action: '神情骤冷眼神凌厉', mood: '警觉压抑', desc: '迈克尔眼神瞬间变冷特写' },
      ],
    },
  }]
  const plan = {
    segments: [{
      no: 1,
      title: '开篇',
      voice: '昨天笑着搭肩，今天狠狠捅了你一刀',
      shots: [
        { index: 0, text: '泰西欧笑着搭肩寒暄', trigger: '', materialItemId: 'it_gf', keepAudio: false },
        { index: 1, text: '迈克尔眼神瞬间变冷特写', trigger: '狠狠捅了你一刀', materialItemId: 'it_gf', keepAudio: true },
      ],
    }],
  }

  // 验证模型哪怕把两镜都错选成 sceneIndex: 1，normalizeShotMatches 也会打散相邻重复
  const normalized = normalizeShotMatches({
    matches: [
      { key: '1-0', sceneIndex: 1, keepAudio: false, reason: '搭肩寒暄' },
      { key: '1-1', sceneIndex: 1, keepAudio: true, reason: '重复了会被自动顺延' },
    ],
  }, plan, items)
  assert.equal(normalized['1-0'].sceneIndex, 1)
  assert.equal(normalized['1-0'].start, 12)
  assert.equal(normalized['1-1'].sceneIndex, 2, '相邻重复 sceneIndex 必须被顺延打散')
  assert.equal(normalized['1-1'].start, 42)
  assert.equal(normalized['1-1'].keepAudio, true)

  // 验证确定性兜底也能命中语义最接近且不重复的场景
  const fb = fallbackMatchShots(plan, items)
  assert.equal(fb['1-0'].sceneIndex, 1)
  assert.equal(fb['1-1'].sceneIndex, 2)

  const mp = matchShotsPrompts({ plan, items })
  assert.equal(mp.shotCount, 2)
  assert.match(mp.user, /visual_catalog/)
})

test('video-card：兼容行内 [画面：...] 格式，并解析原声/高亮词/音效', () => {
  const inlineRaw = `[画面：切《教父_葬礼》泰西欧笑着搭肩；念到“捅了一刀”时切迈克尔冷眼[原声]]
昨天还一起加班，今天就捅了一刀。

[画面：切《沙丘_沙漠》漫天黄沙大远景]
环境给了每个人不同的坡度。`
  const card = parseCard(inlineRaw)
  assert.equal(card.warnings.length, 0)
  assert.equal(card.segments.length, 2)
  assert.match(card.segments[0].voice, /捅了一刀/)

  const shots = parseShots(card.segments[0].picture)
  assert.equal(shots.length, 2)
  assert.equal(shots[0].keepAudio, false)
  assert.equal(shots[1].keepAudio, true)

  assert.deepEqual(extractHighlights('高亮【KPI】和【狠狠捅了你一刀】'), ['KPI', '狠狠捅了你一刀'])
  assert.deepEqual(extractSfxCues('切镜头加 Boom，再加 Whoosh 和重鼓点'), ['boom', 'whoosh', 'drum'])
  assert.equal(pickStartSec(44.1), 44.1)
  assert.equal(pickStartSec({ start: 23.5, end: 30, keepAudio: true }), 23.5)
})

test('video-build：宽银幕构图保护、分段 BGM 翻译与多场景防循环推进', () => {
  // 16:9 电影进 9:16 竖屏保留宽银幕 contain，不暴力裁脸
  assert.equal(fitModeFor({ plan: { global: { style: '电影感宽银幕' } }, assetSize: { w: 1920, h: 1080 }, canvas: { width: 1080, height: 1920 } }), 'contain')
  assert.equal(fitModeFor({ plan: { global: { style: '电影感' } }, assetSize: { w: 1080, h: 1920 }, canvas: { width: 1080, height: 1920 } }), 'cover')
  assert.equal(fitModeFor({ plan: { global: { style: '电影感' } }, assetSize: { w: 1920, h: 1080 }, canvas: { width: 1080, height: 1920 }, shotText: '航拍满屏' }), 'cover')

  assert.match(bgmQueryFor('低沉悬疑大提琴'), /suspense|cello/i)
  assert.match(bgmQueryFor('史诗交响高燃鼓点'), /epic|orchestral/i)
  assert.match(sfxQueryFor('boom'), /boom|impact/i)

  // 防循环推进：24 秒口播 + 有 4 个视觉场景，应依次切过多个不同 sceneIndex，绝不原地重播 0.0s
  const item = {
    id: 'it_sc',
    visualIndex: {
      scenes: [
        { index: 0, start: 0, end: 8 },
        { index: 1, start: 8, end: 16 },
        { index: 2, start: 16, end: 24 },
        { index: 3, start: 24, end: 32 },
      ],
    },
  }
  const asset = { assetId: 'a1', durationMs: 32_000, windowStartMs: 0, hasAudio: true }
  const slices = planShotSlices({
    shot: { index: 0, text: '五维书架', keepAudio: true },
    startFrame: 0,
    wantFrames: 24 * 30,
    asset,
    item,
    pick: { start: 8, end: 16, sceneIndex: 1, keepAudio: true },
    usedScenes: new Set(),
  })
  assert.ok(slices.length >= 3, `应按视觉场景推进切分，当前 ${slices.length} 切片`)
  assert.equal(slices[0].sourceInSec, 8)
  assert.equal(slices[0].keepAudio, true)
  assert.equal(slices[1].keepAudio, false, '只有第一片保留原声，后续续切静音')
  assert.notEqual(slices[1].sourceInSec, slices[0].sourceInSec, '后续切片不得从同一时刻原地重播')

  // 快闪 0.5 秒精确裁到 15 帧
  const flash = planShotSlices({
    shot: { index: 1, text: '快闪', flashMs: 500 },
    startFrame: 100,
    wantFrames: 180,
    asset,
    item,
    pick: { start: 16, sceneIndex: 2 },
    usedScenes: new Set(),
  })
  assert.equal(flash.length, 1)
  assert.equal(flash[0].durationFrames, 15)

  assert.equal(pickMeta({ '1-0': { start: 12.5, keepAudio: true, reason: '冷眼' } }, '1-0').keepAudio, true)

  // publicSettings 必须剥掉 vision.apiKey
  const pub = publicSettings({
    image: { apiKey: 'img-secret-1234', baseUrl: '', model: '' },
    vision: { apiKey: 'vis-secret-9876', baseUrl: '', model: 'glm-4v-flash' },
    voiceAudio: { qwen: { apiKey: 'qwen-secret-5555' } },
  })
  assert.equal(pub.vision.apiKey, undefined)
  assert.equal(pub.vision.hasKey, true)
  assert.equal(pub.vision.keyHint, '9876')
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import plugin from '../src/host.js'

test('host 路由集成：频道人设保存 → 总编审稿润色（不覆盖原稿）→ AI 生成剪辑卡 → 结构化镜头 pick', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-pipeline-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const seenPrompts = []
  let replyQueue = []
  try {
    let handler = null
    const ctx = {
      get: (name) => {
        if (name === 'connection') return { requestRejection: () => undefined }
        if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-pro' }) }
        if (name === 'llm') {
          return {
            prepareCall: async () => ({
              config: {},
              async *stream(opts) {
                seenPrompts.push({ system: opts.system, user: opts.messages?.[0]?.content?.[0]?.text ?? '' })
                const text = replyQueue.shift() ?? '{}'
                yield { type: 'text-delta', text }
                yield { type: 'finish', reason: { kind: 'stop' } }
              },
            }),
          }
        }
        return undefined
      },
      effect: fn => fn(),
      webServer: { register: (options) => { handler = options.handler } },
    }
    plugin.apply(ctx)

    const postReq = (path, body) => new Promise((resolve) => {
      const payload = Buffer.from(JSON.stringify(body))
      const req = {
        url: `/media-desk/${path}`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        async *[Symbol.asyncIterator]() { yield payload },
      }
      const res = { statusCode: 0, headersSent: false, setHeader() {}, end: raw => resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
      handler(req, res)
    })

    // 1. 创建频道项目并写入频道人设
    const pjRes = await postReq('project', { action: 'add', name: 'N人的哲思圣地', persona: FILM_PHILOSOPHY_PRESET })
    assert.equal(pjRes.status, 200)
    const project = pjRes.body.state.projects.find(p => p.name === 'N人的哲思圣地')
    assert.ok(project?.persona?.positioning.includes('电影片段'))

    // 2. 创建帖子并写入毛坯核心稿
    const poRes = await postReq('post', { action: 'add', projectId: project.id, title: '世界观与地图' })
    const postId = poRes.body.id
    const originalDraft = '在河北是大平原，在云贵川是高山。在沙丘是沙漠星球。'
    await postReq('post', { action: 'update', id: postId, draft: originalDraft })
    const thesis = '世界观不是你知道多少地图，而是你愿不愿意看见别人的地图。'
    const thesisRes = await postReq('post', { action: 'update', id: postId, thesis })
    assert.equal(thesisRes.body.state.posts.find(p => p.id === postId).thesis, thesis)

    // 3. 跑总编审稿润色：验证频道人设被注入、lastPolish 落库、原稿未被覆盖
    replyQueue.push(JSON.stringify({
      summary: '建议删除现实地理举例，专注电影切片对照。',
      diagnosis: [{ action: 'delete', target: '河北是大平原', reason: '偏离电影频道定位且无电影画面', suggestion: '改用《沙丘》卡拉丹海洋星对比厄拉科斯沙漠星' }],
      beats: {
        summary: '开场有反差，但缺少具体共情场景',
        items: [{ role: 'hook', target: '在河北是大平原', strength: 3, note: '有反差', fix: '前 3 秒先讲被同事背刺的瞬间' }],
        missing: ['具体共情场景', '爽点释放'],
      },
      filmIdeas: [{ alias: '沙丘_卡拉丹海洋与沙漠对比', movie: '沙丘', scene: '海洋与黄沙对照', queryEn: 'Dune Caladan ocean Arrakis desert scene 4K', queryZh: '沙丘 卡拉丹 沙漠 对比' }],
      revisedTitle: '你的世界观，缺的是一张电影地图',
      revisedDraft: '在《沙丘》的卡拉丹是绵延雨海，而厄拉科斯是寸草不生的沙漠。',
    }))
    const polishRes = await postReq('post/polish', { postId, instruction: '删掉现实地理' })
    assert.equal(polishRes.status, 200)
    assert.match(seenPrompts[0].user, /<channel_persona>/)
    assert.match(seenPrompts[0].user, /N人的哲思圣地/)
    assert.match(seenPrompts[0].user, /<author_thesis>世界观不是你知道多少地图/)
    assert.equal(polishRes.body.post.draft, originalDraft, '审稿润色绝不能未经 Review 就覆盖正文')
    assert.equal(polishRes.body.polish.diagnosis[0].action, 'delete')
    assert.equal(polishRes.body.polish.beats.items[0].role, 'hook')
    assert.deepEqual(polishRes.body.polish.beats.missing, ['具体共情场景', '爽点释放'])

    // 4. 用户 Review 后采用润色稿，再生成规范剪辑卡
    await postReq('post', { action: 'update', id: postId, draft: polishRes.body.polish.revisedDraft })
    replyQueue.push(JSON.stringify({
      card: `# 【剪辑卡】世界观\n\n一、全局剪辑设定\n- 画幅设置：9:16 竖屏（宽银幕电影感）\n- BGM 情绪曲线：\n  1. [片段 01-01]：脉冲宽广氛围\n\n[片段 01｜海洋与沙漠]\n- 口播：在《沙丘》的卡拉丹是绵延雨海，而厄拉科斯是寸草不生的沙漠。\n- 画面：使用《沙丘_卡拉丹海洋》——阴雨海面远景；念到“厄拉科斯”时，硬切《沙丘_沙漠与弗雷曼人》漫天黄沙[原声]。\n- 字幕/音效：高亮【厄拉科斯】；加 Boom。`,
      filmSpecs: [{ alias: '沙丘_卡拉丹海洋', movie: '沙丘', scene: '卡拉丹雨海', queryEn: 'Dune Caladan ocean scene 4K' }],
    }))
    const cardRes = await postReq('video/card-gen', { postId })
    assert.equal(cardRes.status, 200)
    assert.match(seenPrompts[1].user, /<author_thesis>世界观不是你知道多少地图/, '剪辑卡生成也围绕作者命题')
    assert.match(seenPrompts[1].system, /围绕核心命题/, '剪辑卡要求不同电影镜头形成论证关系')
    assert.equal(cardRes.body.plan.segments.length, 1)
    assert.equal(cardRes.body.plan.segments[0].shots.length, 2)
    assert.equal(cardRes.body.plan.segments[0].shots[1].keepAudio, true)
    assert.equal(cardRes.body.filmSpecs.length, 2, '自动补齐剪辑卡里出现的全部《素材名》')

    // 5. 结构化镜头 pick 落库
    const pickRes = await postReq('video/pick', { postId, shotKey: '1-1', pick: { start: 32.5, end: 41.0, sceneIndex: 4, keepAudio: true, reason: '漫天黄沙原声' } })
    assert.equal(pickRes.status, 200)
    assert.equal(pickRes.body.picks['1-1'].start, 32.5)
    assert.equal(pickRes.body.picks['1-1'].keepAudio, true)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
