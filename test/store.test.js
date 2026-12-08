// 文档层存储：从 state.json 迁移、增量写、撤销、重开仍在。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store.js'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'desk-store-'))
  await mkdir(join(root, 'files'), { recursive: true })
  await writeFile(join(root, 'state.json'), JSON.stringify({
    version: 3,
    items: [{ id: 'a', title: '一', kind: 'note', status: 'idea', createdAt: '2026-12-01T00:00:00.000Z' }],
    projects: [{ id: 'p1', name: '龙与中世纪' }],
    customTags: [],
    chat: [],
    people: [],
    angles: [],
    skills: [],
    accounts: [],
    metrics: [],
    styles: [],
    draftFormat: 'script',
  }))
  return root
}

test('首次打开：从 state.json 导入，原文件改名留档', async () => {
  const root = await fixture()
  const store = new Store(root)
  const state = await store.read()
  assert.equal(state.items.length, 1)
  assert.equal(state.projects[0].name, '龙与中世纪')
  assert.equal(store.backend, 'sqlite')
  const files = await readdir(root)
  assert.ok(files.some(name => name.startsWith('state.json.imported-')), files.join(','))
  await rm(root, { recursive: true, force: true })
})

test('增量写与重开：换一个 Store 实例仍读得到', async () => {
  const root = await fixture()
  const first = new Store(root)
  await first.read()
  await first.mutate('加一条', (state) => {
    state.items.push({ id: 'b', title: '二', kind: 'note', status: 'idea', createdAt: '2026-12-02T00:00:00.000Z' })
    return state
  })
  const second = new Store(root)
  const state = await second.read()
  assert.equal(state.items.length, 2)
  assert.equal(second.backend, 'sqlite')
  await rm(root, { recursive: true, force: true })
})

test('撤销：改标题后撤回，之后新增的行保留', async () => {
  const root = await fixture()
  const store = new Store(root)
  await store.read()
  await store.mutate('改标题', (state) => { state.items[0].title = '改过的'; return state })
  await store.mutate('新增', (state) => { state.items.push({ id: 'c', title: '三', kind: 'note', status: 'idea', createdAt: '2026-12-03T00:00:00.000Z' }); return state })
  const label = await store.undoLast()
  assert.equal(label, '新增')
  const state = await store.read()
  assert.equal(state.items.length, 1)
  assert.equal(state.items[0].title, '改过的')
  await rm(root, { recursive: true, force: true })
})

test('快照：能导出一份可读的库文件', async () => {
  const root = await fixture()
  const store = new Store(root)
  await store.read()
  const target = join(root, 'snapshot.db')
  await store.snapshot(target)
  const size = (await readFile(target)).byteLength
  assert.ok(size > 0)
  await rm(root, { recursive: true, force: true })
})
