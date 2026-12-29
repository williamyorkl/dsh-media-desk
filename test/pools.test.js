// 素材分区：参考（写作用）和片源（剪辑用）的数据形状。
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOps } from '../src/ops.js'
import { boardOf, inBoard, inPool, isFootageOnly, itemsOfPool, legacyPostPatch, normalizePools, pickableFor, poolsOf, postRefs, toggleId, withoutId } from '../src/pools.js'

const blank = () => ({ items: [], posts: [], people: [], angles: [], styles: [], customTags: [], accounts: [], metrics: [] })

test('normalizePools：只认 idea/footage，去重，空数组等于没传', () => {
  assert.deepEqual(normalizePools(['idea']), ['idea'])
  assert.deepEqual(normalizePools(['footage', 'idea', 'idea']), ['footage', 'idea'])
  assert.deepEqual(normalizePools(['idea', 'bogus']), ['idea'])
  assert.equal(normalizePools([]), null)
  assert.equal(normalizePools(['bogus']), null)
  assert.equal(normalizePools('idea'), null)
  assert.equal(normalizePools(undefined), null)
})

test('poolsOf：没有显式字段的老数据一律算参考', () => {
  assert.deepEqual(poolsOf({}), ['idea'])
  assert.deepEqual(poolsOf({ pools: [] }), ['idea'])
  assert.deepEqual(poolsOf({ pools: ['footage'] }), ['footage'])
  assert.deepEqual(poolsOf(null), ['idea'])
})

test('inPool / isFootageOnly：两用的素材两边都在', () => {
  const both = { pools: ['idea', 'footage'] }
  assert.equal(inPool(both, 'idea'), true)
  assert.equal(inPool(both, 'footage'), true)
  assert.equal(isFootageOnly(both), false)
  assert.equal(isFootageOnly({ pools: ['footage'] }), true)
  assert.equal(isFootageOnly({}), false)
})

test('boardOf / inBoard：看板互斥，历史两用数据归到素材', () => {
  assert.equal(boardOf({ pools: ['idea'] }), 'idea')
  assert.equal(boardOf({}), 'idea')
  assert.equal(boardOf({ pools: ['footage'] }), 'footage')
  assert.equal(boardOf({ pools: ['idea', 'footage'] }), 'footage')
  assert.equal(inBoard({ pools: ['idea', 'footage'] }, 'idea'), false)
  assert.equal(inBoard({ pools: ['idea', 'footage'] }, 'footage'), true)
})

test('itemsOfPool：素材库按池筛', () => {
  const items = [
    { id: 'a', pools: ['idea'] },
    { id: 'b', pools: ['footage'] },
    { id: 'c', pools: ['idea', 'footage'] },
    { id: 'd' },
  ]
  assert.deepEqual(itemsOfPool(items, 'idea').map(row => row.id), ['a', 'c', 'd'])
  assert.deepEqual(itemsOfPool(items, 'footage').map(row => row.id), ['b', 'c'])
})

test('postRefs：参考和片源是两份独立清单', () => {
  const items = [
    { id: 'a' },
    { id: 'b' },
    { id: 'c' },
  ]
  const post = { inspirationIds: ['a', 'c'], footageIds: ['b', 'c'] }
  const refs = postRefs(post, items)
  assert.deepEqual(refs.idea.map(row => row.id), ['a', 'c'])
  assert.deepEqual(refs.footage.map(row => row.id), ['b', 'c'])

  // 没关联到的 id（素材被删了）直接跳过，不报错
  assert.deepEqual(postRefs({ inspirationIds: ['gone'] }, items).idea, [])
  assert.deepEqual(postRefs({}, items), { idea: [], footage: [] })
})

test('toggleId / withoutId：不改原数组', () => {
  const ids = ['a']
  assert.deepEqual(toggleId(ids, 'b'), ['a', 'b'])
  assert.deepEqual(toggleId(ids, 'a'), [])
  assert.deepEqual(ids, ['a'])
  assert.deepEqual(withoutId(ids, 'a'), [])
  assert.deepEqual(withoutId(undefined, 'a'), [])
  assert.deepEqual(toggleId(undefined, 'a'), ['a'])
})

test('回归：在片源里删掉一条，参考里那条还在', () => {
  // 这就是之前那个 bug：两个页签共用 inspirationIds，删一个两边都没了
  const items = [{ id: 'movie' }, { id: 'article' }]
  const post = { inspirationIds: ['article', 'movie'], footageIds: [] }

  // ① 把它加进片源
  post.footageIds = toggleId(post.footageIds, 'movie')
  assert.deepEqual(postRefs(post, items).footage.map(row => row.id), ['movie'])
  assert.deepEqual(postRefs(post, items).idea.map(row => row.id), ['article', 'movie'])

  // ② 再从片源删掉：只动 footageIds
  post.footageIds = withoutId(post.footageIds, 'movie')
  assert.deepEqual(postRefs(post, items).footage, [])
  assert.deepEqual(postRefs(post, items).idea.map(row => row.id), ['article', 'movie'])

  // ③ 从参考删掉：片源那份同样不受影响
  post.footageIds = toggleId(post.footageIds, 'movie')
  post.inspirationIds = withoutId(post.inspirationIds, 'movie')
  assert.deepEqual(postRefs(post, items).idea.map(row => row.id), ['article'])
  assert.deepEqual(postRefs(post, items).footage.map(row => row.id), ['movie'])
})

test('pickableFor：参考只挑灵感池，片源只要能放视频', () => {
  const article = { id: 'a', kind: 'web' }
  const oldVideo = { id: 'v1', kind: 'web', clip: { video: { src: 'x' } } }
  const footageOnly = { id: 'v2', kind: 'video', pools: ['footage'] }
  const legacyBoth = { id: 'v3', kind: 'video', pools: ['idea', 'footage'] }
  assert.equal(pickableFor(article, 'idea'), true)
  assert.equal(pickableFor(footageOnly, 'idea'), false)
  assert.equal(pickableFor(legacyBoth, 'idea'), false)
  assert.equal(pickableFor(oldVideo, 'footage'), true)
  assert.equal(pickableFor(footageOnly, 'footage'), true)
  assert.equal(pickableFor(article, 'footage'), false)
})

test('add_item：默认进参考池，显式片源就只进片源', () => {
  const state = blank()
  applyOps(state, [{ op: 'add_item', title: '一篇文章' }])
  applyOps(state, [{ op: 'add_item', title: '一条电影切片', pools: ['footage'] }])
  applyOps(state, [{ op: 'add_item', title: '一条知识视频', pools: ['idea', 'footage'] }])
  const byTitle = Object.fromEntries(state.items.map(row => [row.title, row.pools]))
  assert.deepEqual(byTitle['一篇文章'], ['idea'])
  assert.deepEqual(byTitle['一条电影切片'], ['footage'])
  assert.deepEqual(byTitle['一条知识视频'], ['idea', 'footage'])
})

test('update_item：能改池，乱传的值被丢掉；空数组等于没改', () => {
  const state = blank()
  applyOps(state, [{ op: 'add_item', title: '素材' }])
  const id = state.items[0].id

  applyOps(state, [{ op: 'update_item', id, pools: ['footage'] }])
  assert.deepEqual(state.items[0].pools, ['footage'])

  applyOps(state, [{ op: 'update_item', id, pools: ['footage', 'nope'] }])
  assert.deepEqual(state.items[0].pools, ['footage'])

  // 空数组 / 全是不认识的值：不写进去，保住原来的池
  applyOps(state, [{ op: 'update_item', id, pools: [] }])
  assert.deepEqual(state.items[0].pools, ['footage'])
  applyOps(state, [{ op: 'update_item', id, pools: ['nope'] }])
  assert.deepEqual(state.items[0].pools, ['footage'])

  // 两用
  applyOps(state, [{ op: 'update_item', id, pools: ['idea', 'footage'] }])
  assert.deepEqual(state.items[0].pools, ['idea', 'footage'])
})

test('legacyPostPatch：老帖子里纯片源挪到 footageIds，两用的留在参考', () => {
  const items = [
    { id: 'art' },
    { id: 'movie', pools: ['footage'] },
    { id: 'both', pools: ['idea', 'footage'] },
  ]
  const patch = legacyPostPatch({ inspirationIds: ['art', 'movie', 'both'] }, items)
  assert.deepEqual(patch.footageIds, ['movie'])
  assert.deepEqual(patch.inspirationIds, ['art', 'both'])

  // 已经分过的帖子不再动
  assert.equal(legacyPostPatch({ inspirationIds: ['art'], footageIds: [] }, items), null)
  assert.equal(legacyPostPatch(null, items), null)
})
