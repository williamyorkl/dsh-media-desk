import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildCreatorSources } from '../client/sourced.js'

test('一源一卡：同 sourceKey 的视频和灵感合并，只有视频的来源单独成卡，非视频灵感降级到相关灵感', () => {
  const videos = [
    {
      id: 'v1', sourceKey: 'https://example.com/a', title: 'A 的视频', platform: 'youtube',
      clip: { status: 'done', video: { src: 'a.mp4' } },
      analysis: { status: 'done', insights: { summary: 'done' } },
      createdAt: '2026-01-02T00:00:00.000Z',
    },
    {
      id: 'v2', sourceKey: 'https://example.com/b', title: 'B 的视频', platform: 'xiaohongshu',
      clip: { status: 'done', video: { src: 'b.mp4' } },
      analysis: null, createdAt: '2026-01-03T00:00:00.000Z',
    },
  ]
  const items = [
    {
      id: 'i1', sourceKey: 'https://example.com/a', title: 'A 的灵感',
      clip: { status: 'done', video: { src: 'a.mp4' } },
      createdAt: '2026-01-04T00:00:00.000Z',
    },
    {
      id: 'i2', sourceKey: 'https://example.com/c', title: 'C 的素材',
      clip: { status: 'done', video: { src: 'c.mp4' } },
      createdAt: '2026-01-05T00:00:00.000Z',
    },
    {
      id: 'i3', sourceKey: 'https://example.com/d', title: 'D 的图文',
      clip: { status: 'done', images: [{ src: 'd.jpg' }] },
      createdAt: '2026-01-06T00:00:00.000Z',
    },
    {
      id: 'i4', sourceKey: 'https://example.com/b', title: 'B 的灵感',
      clip: { status: 'done', article: { title: 'B 的文章' } },
      createdAt: '2026-01-07T00:00:00.000Z',
    },
    {
      id: 'i5', title: '没有来源 key 的视频',
      clip: { status: 'done', video: { src: 'e.mp4' } },
      createdAt: '2026-01-08T00:00:00.000Z',
    },
  ]
  const { sources, related } = buildCreatorSources(videos, items)
  assert.deepEqual(sources.map(source => source.key), [
    'item:i5',
    'https://example.com/c',
    'https://example.com/b',
    'https://example.com/a',
  ])
  assert.deepEqual(related.map(item => item.id), ['i3'])
  const mergedA = sources.find(source => source.key === 'https://example.com/a')
  assert.equal(mergedA.video.id, 'v1')
  assert.deepEqual(mergedA.items.map(item => item.id), ['i1'])
  assert.equal(mergedA.items.length, 1)
  const mergedB = sources.find(source => source.key === 'https://example.com/b')
  assert.equal(mergedB.video.id, 'v2')
  assert.deepEqual(mergedB.items.map(item => item.id), ['i4'])
  const onlyIdeaC = sources.find(source => source.key === 'https://example.com/c')
  assert.equal(onlyIdeaC.video, null)
  assert.equal(onlyIdeaC.item.id, 'i2')
  assert.equal(onlyIdeaC.hasVideo, true)
  assert.equal(sources.find(source => source.key === 'item:i5').item.id, 'i5')
})

test('同一来源有多个视频记录时，优先选已拆解的那条', () => {
  const videos = [
    { id: 'old', sourceKey: 's', createdAt: '2026-01-02T00:00:00.000Z', clip: { status: 'done', video: { src: 'old.mp4' } }, analysis: null },
    { id: 'done', sourceKey: 's', createdAt: '2026-01-01T00:00:00.000Z', clip: { status: 'done', video: { src: 'done.mp4' } }, analysis: { status: 'done' } },
  ]
  const { sources } = buildCreatorSources(videos, [])
  assert.equal(sources.length, 1)
  assert.equal(sources[0].video.id, 'done')
})
