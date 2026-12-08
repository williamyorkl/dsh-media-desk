// 联网检索：检索词拼装、结果去重、引用编号回填。
import assert from 'node:assert/strict'
import test from 'node:test'
import { attachSources, buildQueries, collectSources } from '../src/research.js'

test('检索词：去掉平台后缀、合并话题、最多三条', () => {
  const item = { title: '中世纪美学爆火 - 小红书', clip: { text: '正文里的一句话 #艺术[话题]#' }, body: '' }
  const queries = buildQueries(item, ['中世纪', '艺术', '神话', '多余'])
  assert.equal(queries.length, 3)
  assert.equal(queries[0], '中世纪美学爆火')
  assert.equal(queries[1], '中世纪 艺术 神话')
})

test('检索结果：跨查询去重、按上限截断、单条失败不影响', async () => {
  const web = {
    async search({ query }) {
      if (query === '坏查询') throw new Error('boom')
      return {
        sources: [
          { url: 'https://a.example/x', title: 'A' },
          { url: 'https://b.example/y', title: 'B' },
        ],
      }
    },
  }
  const out = await collectSources(web, ['坏查询', '好查询'], { limit: 1 })
  assert.equal(out.length, 1)
  assert.equal(out[0].url, 'https://a.example/x')
  assert.equal(out[0].host, 'a.example')
})

test('引用回填：只接受真实编号，没引用就退回前几条', () => {
  const sources = [
    { url: 'https://a.example/1', title: 'A', host: 'a.example' },
    { url: 'https://b.example/2', title: 'B', host: 'b.example' },
  ]
  const cited = attachSources([
    { title: '知识点一', detail: '说明', source: 2 },
    { title: '知识点二', detail: '说明', source: 99 },
    { title: '知识点三', detail: '说明' },
  ], sources)
  assert.equal(cited.knowledge[0].url, 'https://b.example/2')
  assert.equal(cited.knowledge[1].url, undefined)
  assert.deepEqual(cited.sources.map(row => row.url), ['https://b.example/2'])

  const uncited = attachSources([{ title: '只有一条', detail: '' }], sources)
  assert.equal(uncited.sources.length, 2)
})
