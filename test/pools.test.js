// 素材分区：参考（写作用）和片源（剪辑用）的数据形状。
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOps } from '../src/ops.js'
import { inPool, isFootageOnly, itemsOfPool, normalizePools, poolsOf, refsByPool } from '../src/pools.js'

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

test('itemsOfPool / refsByPool：写稿只看参考，剪辑只看片源', () => {
  const items = [
    { id: 'a', pools: ['idea'] },
    { id: 'b', pools: ['footage'] },
    { id: 'c', pools: ['idea', 'footage'] },
    { id: 'd' },
  ]
  assert.deepEqual(itemsOfPool(items, 'idea').map(row => row.id), ['a', 'c', 'd'])
  assert.deepEqual(itemsOfPool(items, 'footage').map(row => row.id), ['b', 'c'])

  const post = { inspirationIds: ['a', 'b', 'c', 'gone'] }
  const refs = refsByPool(post, items)
  assert.deepEqual(refs.all.map(row => row.id), ['a', 'b', 'c'])
  assert.deepEqual(refs.idea.map(row => row.id), ['a', 'c'])
  assert.deepEqual(refs.footage.map(row => row.id), ['b', 'c'])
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
