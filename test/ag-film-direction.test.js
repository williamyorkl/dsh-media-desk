// 电影引用裁定：视频稿提到电影/影视作品时，必须走 filmSpecs + 电影切片，不能被生图替代。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agAssetsDir, applyAgPatches, buildHandoffPayload, filmReferenceHints, normalizeVisualAsset, readPendingAgManifests } from '../src/ag-bridge.js'
import { buildAntigravityPrompt } from '../src/antigravity.js'
import { cardGenPrompts, normalizeFilmSpecs } from '../src/film-fetch.js'
import { buildVideoPlan } from '../src/video-card.js'

const FILM_CARD = `# 【剪辑卡】奥德赛

[片段 01｜《奥德赛》隐性劳动]
- 口播：就像《奥德赛》：奥德修斯出征二十年归来成了英雄。
- 画面：[生图：电影感静帧，冷月石室古织布机与半织半拆金线]。
`

const FILM_DRAFT = '就像《奥德赛》：奥德修斯出征二十年归来成了英雄。'

const rawSpec = {
  alias: '奥德赛_佩涅罗珀织布',
  movie: '奥德赛',
  film: 'The Return (2024)',
  year: 2024,
  scene: '佩涅罗珀在织布机前夜织昼拆，守住伊萨卡',
  queryEn: 'The Return 2024 Penelope weaving loom scene',
  queryZh: '奥德赛 佩涅罗珀 织布 片段',
  tags: ['奥德赛', '佩涅罗珀'],
  reason: '冷暗宫殿与织布机最贴合本片的隐性劳动主题',
  source: 'antigravity',
}

test('电影裁定：字段规范化保留版本、年份、对应段落与理由', () => {
  const base = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [] })
  const segmentKey = base.segments[0].visualKey
  const [spec] = normalizeFilmSpecs([{ ...rawSpec, segmentKey }], [])
  assert.equal(spec.alias, '奥德赛_佩涅罗珀织布')
  assert.equal(spec.film, 'The Return (2024)')
  assert.equal(spec.year, 2024)
  assert.equal(spec.segmentKey, segmentKey)
  assert.equal(spec.source, 'antigravity')
  assert.match(spec.reason, /隐性劳动/)
})

test('电影裁定：指定的段落压过旧生图整段卡，合成电影切片镜头', () => {
  const base = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [] })
  const segmentKey = base.segments[0].visualKey
  assert.equal(base.segments[0].shots[0].kind, 'image')

  const image = normalizeVisualAsset({ kind: 'image', file: 'media-desk/files/wrong-s4.jpg', source: 'antigravity', model: 'gemini-pro-image' })
  const plan = buildVideoPlan({
    raw: FILM_CARD,
    draft: FILM_DRAFT,
    items: [],
    visualAssets: { [segmentKey]: image },
    filmSpecs: [{ ...rawSpec, segmentKey }],
  })
  assert.equal(plan.segments[0].shots.length, 1)
  assert.equal(plan.segments[0].shots[0].kind, 'clip')
  assert.equal(plan.segments[0].shots[0].material, '奥德赛_佩涅罗珀织布')
  assert.equal(plan.segments[0].shots[0].filmSpec.film, 'The Return (2024)')
  assert.equal(plan.segments[0].shots[0].visualAsset, undefined)
  assert.equal(plan.refs.length, 1)
  assert.ok(plan.warnings.some(row => /奥德赛_佩涅罗珀织布/.test(row)), '未下载时保留缺片源提示')
})

test('任务包：把电影线索与硬规则交给 Antigravity，并要求它先裁定', () => {
  const plan = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [] })
  const segmentKey = plan.segments[0].visualKey
  const image = normalizeVisualAsset({ kind: 'image', file: 'media-desk/files/wrong-s4.jpg', source: 'antigravity', model: 'gemini-pro-image' })
  const planWithImage = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [], visualAssets: { [segmentKey]: image } })
  const post = {
    id: 'po_film', projectId: 'pj_1', title: '奥德赛隐性劳动',
    draft: FILM_DRAFT, videoCard: { raw: FILM_CARD }, visualAssets: { [segmentKey]: image },
  }
  const state = { projects: [{ id: 'pj_1', name: '项目', persona: null }], items: [], posts: [post] }

  const hints = filmReferenceHints(planWithImage)
  assert.equal(hints.length, 1)
  assert.equal(hints[0].segmentKey, segmentKey)
  assert.match(hints[0].evidence, /电影素材|电影感/)

  const handoff = buildHandoffPayload({ state, post, plan: planWithImage, root: '/tmp/x', filesDir: '/tmp/x/files' })
  assert.equal(handoff.version, 4)
  assert.equal(handoff.counts.filmCandidates, 1)
  assert.equal(handoff.filmReferenceCandidates[0].segmentKey, segmentKey)
  assert.match(handoff.promptText, /电影裁定/)
  assert.match(handoff.promptText, /禁止用生图/)
  assert.match(handoff.promptText, /版本\/年份\/桥段未定/)
  assert.match(handoff.promptText, /预告片/)
  assert.equal(handoff.videoDraft, FILM_DRAFT)
  assert.match(handoff.segments[0].picture, /电影感静帧/)
})

test('同步：filmSpecs 回来时丢弃同段旧图，并让视频计划立即变成电影切片', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ag-film-'))
  try {
    const base = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [] })
    const segmentKey = base.segments[0].visualKey
    const image = normalizeVisualAsset({ kind: 'image', file: 'media-desk/files/wrong-s4.jpg', source: 'antigravity', model: 'gemini-pro-image' })
    const post = {
      id: 'po_film', projectId: 'pj_1', title: '奥德赛隐性劳动', draft: FILM_DRAFT,
      videoCard: { raw: FILM_CARD }, visualAssets: { [segmentKey]: image }, videoPicks: {},
    }
    const state = { projects: [{ id: 'pj_1', name: '项目' }], items: [], posts: [post] }
    const plan = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [], visualAssets: post.visualAssets })
    assert.equal(plan.segments[0].shots[0].kind, 'image')

    await mkdir(agAssetsDir(root), { recursive: true })
    await writeFile(join(agAssetsDir(root), 'po_film.json'), JSON.stringify({
      postId: 'po_film',
      updatedAt: '2026-12-15T09:00:00.000Z',
      filmSpecs: [{ ...rawSpec, segmentKey }],
      visualAssets: { [segmentKey]: image },
    }))

    const pending = await readPendingAgManifests(root, state)
    assert.equal(pending.changed, true)
    assert.equal(pending.patches[0].filmSpecs.length, 1)
    const assetKeys = Object.keys(pending.patches[0].assets)
    assert.equal(assetKeys.includes(segmentKey), false, '电影段落不再同步旧图')

    applyAgPatches(state, pending.patches)
    const synced = state.posts[0]
    assert.equal(synced.filmSpecs.length, 1)
    assert.equal(synced.filmSpecs[0].segmentKey, segmentKey)
    assert.equal(synced.filmSpecs[0].film, 'The Return (2024)')
    assert.equal(synced.visualAssets[segmentKey], undefined, '旧整段图从计划源移除')
    assert.equal(synced.videoPlan.segments[0].shots[0].kind, 'clip')
    assert.equal(synced.videoPlan.segments[0].shots[0].material, '奥德赛_佩涅罗珀织布')

    const again = await readPendingAgManifests(root, state)
    assert.equal(again.changed, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('同步：同一段重判电影（换片名/版本/桥段）时旧决定不残留，计划只用最新决定', () => {
  const base = buildVideoPlan({ raw: FILM_CARD, draft: FILM_DRAFT, items: [] })
  const segmentKey = base.segments[0].visualKey
  const oldSpec = { ...rawSpec, alias: '旧版_旧桥段', film: 'Old Version (1999)', segmentKey }
  const newSpec = { ...rawSpec, alias: '新版_新桥段', film: 'New Version (2026)', segmentKey }
  const image = normalizeVisualAsset({ kind: 'image', file: 'media-desk/files/wrong-s4.jpg', source: 'antigravity', model: 'gemini-pro-image' })
  const post = {
    id: 'po_revise', projectId: 'pj_1', title: '重判', draft: FILM_DRAFT,
    videoCard: { raw: FILM_CARD }, filmSpecs: [oldSpec], visualAssets: { [segmentKey]: image }, videoPicks: {},
  }
  const state = { projects: [{ id: 'pj_1', name: '项目' }], items: [], posts: [post] }
  applyAgPatches(state, [{
    postId: 'po_revise',
    updatedAt: '2026-12-15T09:40:00.000Z',
    assets: { [segmentKey]: image },
    segmentVisuals: {},
    picks: {},
    visualIndexes: {},
    filmSpecs: [newSpec],
  }])
  const synced = state.posts[0]
  assert.equal(synced.filmSpecs.length, 1)
  assert.equal(synced.filmSpecs[0].alias, '新版_新桥段')
  assert.equal(synced.filmSpecs[0].film, 'New Version (2026)')
  assert.equal(synced.videoPlan.segments[0].shots[0].material, '新版_新桥段')
})

test('Prompt：剪辑卡生成与 Antigravity 分镜都写明电影引用不能用 AI 静帧替代', () => {
  const cg = cardGenPrompts({ state: { projects: [], items: [], skills: [], styles: [] }, post: { title: 'T', draft: '提到《奥德赛》的一段正文。' } })
  assert.match(cg.system, /电影\/影视作品硬规则/)
  assert.match(cg.system, /严禁[^\n]*\[生图\]/)
  assert.match(cg.system, /电影切片/)
  assert.match(cg.system, /预告片/)
  assert.match(cg.user, /"film"/)

  const ag = buildAntigravityPrompt({
    post: { title: 'T' }, backgroundPath: '/tmp/bg.md', draftPath: '/tmp/draft.md',
    storyboardPath: '/tmp/story.md', count: 1,
  })
  assert.match(ag, /电影\/影视作品规则/)
  assert.match(ag, /电影素材 或 AI 静帧/)
  assert.match(ag, /预告片/)
  assert.match(ag, /具体影视版本\/年份未定时/)
})
