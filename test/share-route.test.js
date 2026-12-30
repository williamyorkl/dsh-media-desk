// 分享路由集成：POST 生成快照 → GET Markdown / JSON / 媒体 Range → 过期后 410 并清理。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import plugin from '../src/host.js'
import { Store } from '../src/store.js'

test('分享路由：生成短链、Agent 读全文和 JSON、媒体支持 Range、过期清理', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-share-route-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  let server = null
  try {
    const store = new Store()
    await mkdir(store.filesDir, { recursive: true })
    await writeFile(join(store.filesDir, 'clip-route.mp4'), 'video-bytes-0123456789')
    await writeFile(join(store.filesDir, 'clip-route.jpg'), 'image-bytes')
    const item = {
      id: 'it_route', kind: 'web', title: '路由分享测试', body: '条目备注', tags: [], status: 'idea', pools: ['idea'], drafts: {},
      url: 'https://example.com/post', source: 'youtube.com', customTags: ['ct_share'],
      clip: {
        platform: 'youtube', sourceUrl: 'https://example.com/watch', text: '原帖正文内容', socialTags: ['Agent'],
        video: { src: 'media-desk/files/clip-route.mp4', poster: 'media-desk/files/clip-route.jpg', w: 1280, h: 720 },
        transcript: { segments: [{ start: 0, end: 2, text: '第一句逐字稿' }, { start: 3, end: 5, text: '第二句逐字稿' }] },
      },
      insight: { core: '核心拆解', viewpoints: [], knowledge: [], ideas: [], tagIds: ['ct_share'] },
    }
    await store.mutate('seed share item', (draft) => {
      draft.items = [item]
      draft.customTags = [{ id: 'ct_share', name: '内容方法', hint: '', createdAt: '2026-12-01T00:00:00.000Z' }]
      return draft
    }, { undoable: false })

    let handler = null
    const ctx = {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: options => { handler = options.handler } },
    }
    plugin.apply(ctx)
    server = createServer((req, res) => handler(req, res))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`

    const createdRes = await fetch(`${base}/media-desk/share/item`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'it_route' }),
    })
    assert.equal(createdRes.status, 200)
    const created = await createdRes.json()
    assert.match(created.url, new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/media-desk/share/[A-Za-z0-9_-]{8,32}$`))
    assert.equal(created.jsonUrl, `${created.url}?format=json`)
    assert.equal(created.counts.videos, 1)
    assert.equal(created.counts.images, 1)
    assert.equal(created.counts.transcriptSegments, 2)
    assert.ok(created.file.startsWith(join(dir, 'media-desk', 'shares')))
    assert.equal((await stat(created.file)).isFile(), true)

    // 默认：Markdown 全文，含媒体绝对短链、逐字稿和拆解
    const mdRes = await fetch(created.url)
    assert.equal(mdRes.status, 200)
    assert.match(mdRes.headers.get('content-type'), /text\/markdown/)
    const md = await mdRes.text()
    for (const text of ['# 路由分享测试', '原帖正文内容', '第一句逐字稿', '第二句逐字稿', '核心拆解', '分类标签：内容方法', `${created.url}/media/video-01.mp4`]) {
      assert.ok(md.includes(text), `Markdown 缺少：${text}`)
    }
    const headRes = await fetch(created.url, { method: 'HEAD' })
    assert.equal(headRes.status, 200)
    assert.match(headRes.headers.get('content-type'), /text\/markdown/)

    // 结构化 JSON：保留完整 item、资产地址和本地目录
    const data = await (await fetch(created.jsonUrl)).json()
    assert.equal(data.item.id, 'it_route')
    assert.equal(data.item.insight.core, '核心拆解')
    assert.equal(data.assets.find(asset => asset.role === 'video').file, 'video-01.mp4')
    assert.equal(data.assets.find(asset => asset.role === 'video').url, `${created.url}/media/video-01.mp4`)
    assert.equal(data.dir.endsWith(created.token), true)

    // 媒体：匿名短链直接取，Range 正常
    const videoRes = await fetch(data.assets.find(asset => asset.role === 'video').url, { headers: { range: 'bytes=0-4' } })
    assert.equal(videoRes.status, 206)
    assert.equal(await videoRes.text(), 'video')
    assert.match(videoRes.headers.get('content-range'), /^bytes 0-4\//)
    const posterRes = await fetch(data.assets.find(asset => asset.role === 'poster').url)
    assert.equal(posterRes.status, 200)
    assert.match(posterRes.headers.get('content-type'), /image\/jpeg/)
    assert.equal(await posterRes.text(), 'image-bytes')

    // 不存在的 token 是 404
    assert.equal((await fetch(`${base}/media-desk/share/AbCdEf12345`)).status, 404)

    // 过期：先返回 410，再把分享目录清掉
    const manifestPath = join(dir, 'media-desk', 'shares', created.token, 'share.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.expiresAt = '2020-01-01T00:00:00.000Z'
    await writeFile(manifestPath, JSON.stringify(manifest))
    const expired = await fetch(created.url)
    assert.equal(expired.status, 410)
    assert.match(await expired.text(), /过期/)
    await assert.rejects(stat(join(dir, 'media-desk', 'shares', created.token)), { code: 'ENOENT' })
    const expiredJson = await fetch(created.jsonUrl)
    assert.equal(expiredJson.status, 404)
    assert.match((await expiredJson.json()).error, /不存在|清理/)
  } finally {
    if (server) await new Promise(resolve => server.close(resolve))
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
