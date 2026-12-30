// 分享给 Agent：本地临时快照、Markdown 全文、短链与公开路径。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  SHARE_TTL_MS, buildShareMarkdown, cleanupShares, collectShareAssets, createShare, readShare,
  shareAssetUrl, shareClientPayload, shareExpired, sharePathInfo, shareTagsOf, shareUrl,
} from '../src/share.js'

const ORIGIN = 'http://127.0.0.1:63087'

function sampleItem(extra = {}) {
  return {
    id: 'it_share',
    kind: 'web',
    title: 'I Finally Left New York City',
    body: '收集时写下的条目备注',
    tags: ['电影', '纽约'],
    customTags: ['ct_m', 'ct_p'],
    url: 'https://example.com/post',
    source: 'youtube.com',
    status: 'idea',
    clip: {
      platform: 'youtube',
      sourceUrl: 'https://example.com/watch?v=1',
      title: 'I Finally Left New York City',
      text: '原文第一段\n\n原文第二段',
      summary: '原帖摘要',
      socialTags: ['New York', 'NYC'],
      video: { src: 'media-desk/files/clip-test.mp4', poster: 'media-desk/files/clip-test.jpg', w: 1280, h: 720, dur: 12000 },
      images: [{ src: 'media-desk/files/clip-test-1.jpg' }],
      transcript: { segments: [{ start: 0, end: 4.5, text: 'first line' }, { start: 5, end: 9, text: 'second line' }] },
      ocr: { text: 'OCR 文本' },
    },
    insight: {
      core: '核心结论',
      viewpoints: [{ point: '观点一', why: '原因一' }],
      knowledge: [{ title: '知识点一', detail: '说明文字', url: 'https://example.org/ref' }],
      ideas: [{ title: '选题一', hook: '钩子' }],
      sources: [{ url: 'https://example.org/ref', title: '来源标题', host: 'example.org', snippet: '来源摘要' }],
      queries: ['检索词'],
      tagIds: ['ct_m', 'ct_p'],
    },
    production: {
      status: 'done', title: '成稿标题', format: 'article', article: '成稿正文第一段\n\n成稿正文第二段',
      coverText: '封面文字', facts: ['事实一'], outline: ['提纲一'], characters: '视觉设定', notice: '提示文字',
      shots: [{ no: 1, shot: '特写', seconds: 5, voice: '口播文字', visual: '画面文字', src: 'media-desk/files/shot-1.jpg' }],
      images: [{ src: 'media-desk/files/prod-1.jpg' }],
      cover: { src: 'media-desk/files/prod-cover.jpg' },
    },
    drafts: { script: { text: '脚本草稿' } },
    ...extra,
  }
}

const localFiles = [
  'clip-test.mp4', 'clip-test.jpg', 'clip-test-1.jpg', 'prod-cover.jpg', 'prod-1.jpg', 'shot-1.jpg',
]

async function makeFiles(filesDir) {
  await mkdir(filesDir, { recursive: true })
  for (const name of localFiles) await writeFile(join(filesDir, name), Buffer.from(`content of ${name}`))
}

test('分享路径解析：只认 /media-desk/share/<token> 和它的 media 文件', () => {
  assert.deepEqual(sharePathInfo(new URL(`${ORIGIN}/media-desk/share/AbCdEf12345`)), { token: 'AbCdEf12345', file: '' })
  assert.deepEqual(sharePathInfo(new URL(`${ORIGIN}/media-desk/share/AbCdEf12345/`)), { token: 'AbCdEf12345', file: '' })
  assert.deepEqual(sharePathInfo(`${ORIGIN}/media-desk/share/AbCdEf12345/media/video-01.mp4`), { token: 'AbCdEf12345', file: 'video-01.mp4' })
  assert.equal(sharePathInfo(`${ORIGIN}/media-desk/state`), null)
  assert.equal(sharePathInfo(`${ORIGIN}/media-desk/share/short`), null)
  assert.equal(sharePathInfo(`${ORIGIN}/media-desk/share/AbCdEf12345/other/video.mp4`), null)
  assert.equal(sharePathInfo(`${ORIGIN}/media-desk/files/a.mp4`), null)
  assert.equal(shareUrl(`${ORIGIN}/`, 'AbCdEf12345'), `${ORIGIN}/media-desk/share/AbCdEf12345`)
  assert.equal(shareAssetUrl(ORIGIN, 'AbCdEf12345', 'video-01.mp4'), `${ORIGIN}/media-desk/share/AbCdEf12345/media/video-01.mp4`)
})

test('资产收集：视频、封面、帖子图片、成稿图片按顺序去重', () => {
  const assets = collectShareAssets(sampleItem())
  assert.deepEqual(assets.map(row => row.key), ['video-01', 'poster-01', 'image-01', 'production-cover-01', 'production-image-01', 'production-shot-01'])
  assert.equal(assets[0].kind, 'video')
  assert.ok(assets.slice(1).every(row => row.kind === 'image'))
  assert.equal(assets.filter(row => row.src === 'media-desk/files/clip-test.jpg').length, 1)
})

test('标签：自定义分类和平台话题分开返回', () => {
  const tags = shareTagsOf(sampleItem(), [{ id: 'ct_m', name: '内容方法' }, { id: 'ct_p', name: '哲学思考' }])
  assert.deepEqual(tags.custom, ['内容方法', '哲学思考'])
  assert.deepEqual(tags.social, ['New York', 'NYC'])
})

test('Markdown 全文：所有文本段落、逐字稿时间轴、拆解、成稿与媒体链接都在', () => {
  const item = sampleItem({ production: null, drafts: {} })
  const assets = collectShareAssets(item).map(row => ({ ...row, available: true, file: `${row.key}${row.kind === 'video' ? '.mp4' : '.jpg'}`, bytes: 1024 }))
  const share = {
    token: 'AbCdEf12345', createdAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-02T10:00:00.000Z',
    assets, customTags: ['内容方法', '哲学思考'], socialTags: ['New York', 'NYC'], item,
  }
  const md = buildShareMarkdown({ item, share, origin: ORIGIN, dir: '/tmp/media-desk-share' })
  for (const text of [
    '# I Finally Left New York City', '由自媒体工作台生成的分享快照', '来源：youtube.com（youtube）', '原地址：https://example.com/watch?v=1', '条目链接：https://example.com/post',
    '分类标签：内容方法 / 哲学思考', '平台话题：New York / NYC', '标签：电影 / 纽约',
    '## 视频与媒体', `[video-01.mp4](${ORIGIN}/media-desk/share/AbCdEf12345/media/video-01.mp4)`,
    '![封面图]', '## 原帖摘要', '原帖摘要', '## 原帖正文', '原文第一段', '原文第二段', '## 条目备注', '收集时写下的条目备注',
    '## 图片文字（OCR）', 'OCR 文本', '## 逐字稿', '共 2 段 · 时长 00:09', '[00:00–00:05] first line', '[00:05–00:09] second line',
    '## 核心结论', '核心结论', '## 它最吸引人的观点', '观点一', '原因一', '## 知识点', '知识点一', '说明文字', 'https://example.org/ref',
    '## 可以长成的新选题', '选题一', '钩子', '## 参考来源', '来源标题', '## 拆解时使用的检索词', '检索词',
    '/tmp/media-desk-share/content.md',
  ]) assert.ok(md.includes(text), `缺少：${text}`)
  assert.match(md, /结构化数据（JSON）：http:\/\/127\.0\.0\.1:63087\/media-desk\/share\/AbCdEf12345\?format=json/)
})

test('Markdown 全文：原文按块渲染时图片也有链接，成稿分镜口播和画面都在', () => {
  const item = sampleItem({
    clip: {
      ...sampleItem().clip,
      text: '这一份不应重复出现',
      article: { title: '原始文章标题', author: '原作者', publishedAt: '2026-12-01', blocks: [{ type: 'text', text: '文章第一段' }, { type: 'image', src: 'https://cdn.example.com/a.png' }, { type: 'text', text: '文章第二段' }] },
    },
  })
  const share = {
    token: 'AbCdEf12345', createdAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-02T10:00:00.000Z',
    assets: [{ key: 'article-image-01', role: 'article-image', label: '原文配图', kind: 'image', src: 'https://cdn.example.com/a.png', available: false, file: '' }],
    customTags: [], socialTags: [], item,
  }
  const md = buildShareMarkdown({ item, share, origin: ORIGIN })
  assert.match(md, /## 原帖全文/)
  assert.match(md, /原标题：原始文章标题/)
  assert.match(md, /文章第一段/)
  assert.match(md, /!\[原文配图 1\]\(https:\/\/cdn\.example\.com\/a\.png\)/)
  assert.ok(!md.includes('这一份不应重复出现'))
  assert.match(md, /## 成稿/)
  assert.match(md, /### 成稿正文/)
  assert.match(md, /成稿正文第一段/)
  assert.match(md, /### 分镜/)
  assert.match(md, /口播：口播文字/)
  assert.match(md, /画面：画面文字/)
  assert.match(md, /## 草稿/)
  assert.match(md, /脚本草稿/)
})

test('本地快照：媒体复制、share.json、content.md、计数、JSON 出入口都正确', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desk-share-test-'))
  try {
    const filesDir = join(root, 'files')
    await makeFiles(filesDir)
    const item = sampleItem()
    const now = new Date('2026-12-30T10:00:00.000Z')
    const { share, dir, file } = await createShare({
      root: join(root, 'shares'), item, customTags: [{ id: 'ct_m', name: '内容方法' }, { id: 'ct_p', name: '哲学思考' }],
      filesDir, origin: ORIGIN, now,
    })
    assert.match(share.token, /^[A-Za-z0-9_-]{8,32}$/)
    assert.equal(share.createdAt, now.toISOString())
    assert.equal(share.expiresAt, new Date(now.getTime() + SHARE_TTL_MS).toISOString())
    assert.deepEqual(share.counts, { videos: 1, images: 5, transcriptSegments: 2 })
    assert.equal(share.assets.length, 6)
    assert.ok(share.assets.every(asset => asset.available && asset.file && asset.bytes > 0))
    for (const asset of share.assets) {
      const info = await stat(join(dir, 'media', asset.file))
      assert.equal(info.size, asset.bytes)
    }
    assert.equal(file, join(dir, 'content.md'))
    const md = await readFile(file, 'utf8')
    assert.ok(md.includes(`# I Finally Left New York City`))
    assert.ok(md.includes(`${ORIGIN}/media-desk/share/${share.token}/media/video-01.mp4`))
    const manifest = JSON.parse(await readFile(join(dir, 'share.json'), 'utf8'))
    assert.equal(manifest.item.id, 'it_share')
    assert.equal(manifest.assets.length, 6)

    const loaded = await readShare(join(root, 'shares'), share.token)
    assert.equal(loaded.share.item.id, 'it_share')
    const payload = shareClientPayload({ share, dir, origin: ORIGIN })
    assert.equal(payload.url, `${ORIGIN}/media-desk/share/${share.token}`)
    assert.equal(payload.jsonUrl, `${payload.url}?format=json`)
    assert.equal(payload.file, join(dir, 'content.md'))
    assert.equal(payload.counts.videos, 1)
    assert.equal(payload.item, undefined)
    assert.equal(payload.assets.find(asset => asset.role === 'video').url, `${ORIGIN}/media-desk/share/${share.token}/media/video-01.mp4`)
    const full = shareClientPayload({ share, dir, origin: ORIGIN, includeItem: true })
    assert.equal(full.item.title, 'I Finally Left New York City')

    // 第一次清理不动有效分享；过了有效期才清理
    assert.equal(await cleanupShares(join(root, 'shares'), { now: now.getTime() + 60_000 }), 0)
    assert.equal(shareExpired(share, now.getTime() + SHARE_TTL_MS + 1), true)
    assert.equal(await cleanupShares(join(root, 'shares'), { now: now.getTime() + SHARE_TTL_MS + 1 }), 1)
    assert.equal(await readShare(join(root, 'shares'), share.token), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('素材失败不拖垮分享：文字照常保存，失败媒体保留原地址和原因', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desk-share-fail-'))
  try {
    const filesDir = join(root, 'files')
    await makeFiles(filesDir)
    const item = sampleItem()
    item.clip.video.src = 'media-desk/files/missing.mp4'
    const { share, dir } = await createShare({ root: join(root, 'shares'), item, customTags: [], filesDir, origin: ORIGIN, now: new Date('2026-12-30T10:00:00.000Z') })
    const video = share.assets.find(asset => asset.role === 'video')
    assert.equal(video.available, false)
    assert.equal(video.file, '')
    assert.ok(video.error)
    assert.equal(share.counts.videos, 0)
    assert.equal(share.counts.images, 5)
    const md = await readFile(join(dir, 'content.md'), 'utf8')
    assert.ok(md.includes('未能保存到本地快照'))
    assert.ok(md.includes('media-desk/files/missing.mp4'))
    assert.ok(md.includes('## 原帖正文'))
    assert.equal(await readShare(join(root, 'shares'), '../etc'), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
