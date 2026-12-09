// 帖子内讨论：每次点开一段就是一个会话，历史按帖子收着、按段标记。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildSeed } from '../src/seed.js'
import { Store } from '../src/store.js'
import { ensureThreads, lastQuestion, normalizeSection, sectionThreads, threadOf, threadId, threadsOf } from '../src/threads.js'
import { postChatTurn } from '../src/post-chat.js'
import { sectionIdOf, sectionOf } from '../src/draft.js'

const DRAFT = '第一段讲地理观念，地图上的点不是抵达。\n\n第二段讲真正走过去的感受，高原和平原都不一样。\n\n第三段收尾。'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-threads-'))
  const store = new Store(dir)
  await store.read()
  await store.mutate('准备帖子', (state) => {
    state.posts = [{ id: 'post_1', projectId: 'proj_1', title: '什么是真正的抵达', draft: DRAFT, inspirationIds: [], citations: [], aiMarks: [], annotations: [], chat: [] }]
    return state
  }, { undoable: false })
  return { dir, store }
}

function fakeCtx(prompts, reply = '结论：这一段可以再具体一点。') {
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
      if (name !== 'llm') return null
      return {
        prepareCall: async () => ({
          config: {},
          async *stream(request) {
            prompts.push({ system: request.system, user: request.messages[0].content[0].text })
            yield { type: 'text-delta', text: reply }
            yield { type: 'finish', reason: { kind: 'ok' } }
          },
        }),
      }
    },
  }
}

test('sectionId 跟着段落文字走：同一段同一个 id，改写后换新 id', () => {
  const first = sectionOf(DRAFT, 0, 2)
  assert.equal(first.index, 1)
  assert.match(first.id, /^sec_[a-z0-9]+$/)
  assert.equal(sectionOf(DRAFT, 0, 2).id, first.id)
  assert.equal(sectionIdOf(first.quote), first.id)
  const second = sectionOf(DRAFT, DRAFT.indexOf('第二段'), DRAFT.indexOf('第二段') + 3)
  assert.equal(second.index, 2)
  assert.notEqual(second.id, first.id)
  // 改写过的段落是另一段
  assert.notEqual(sectionIdOf('改写之后的新一段'), first.id)
  assert.equal(first.quote.startsWith('第一段讲地理观念'), true)
})

test('normalizeSection 把区间扩到自然段，对不上就退回整篇（null）', () => {
  const at = DRAFT.indexOf('高原')
  const sec = normalizeSection({ start: at, end: at + 2 }, DRAFT)
  assert.equal(sec.index, 2)
  assert.equal(DRAFT.slice(sec.start, sec.end).startsWith('第二段'), true)
  assert.equal(normalizeSection({ start: 9999, end: 9999 }, DRAFT), null)
  assert.equal(normalizeSection(null, DRAFT), null)
  assert.equal(normalizeSection({ start: 0, end: 0 }, ''), null)
})

test('草稿刚改过、区间对不上时按那一段开头的文字重新定位', () => {
  const sec = sectionOf(DRAFT, DRAFT.indexOf('第二段'), DRAFT.indexOf('第二段') + 2)
  // 前面插了一句，客户端手里的 start 就偏了
  const edited = `新加的一句。${DRAFT}`
  const found = normalizeSection({ start: sec.start, end: sec.end, quote: sec.quote }, edited)
  assert.equal(found.index, 2)
  assert.equal(edited.slice(found.start, found.end).startsWith('第二段'), true)
  // 文字也改了，就退回整篇，不硬套到别的段落上
  assert.equal(normalizeSection({ start: sec.start, end: sec.end, quote: sec.quote }, '完全不同的草稿。'), null)
})

test('老数据 post.chat 迁成一条会话，重复迁移不会重复', () => {
  const post = { id: 'p', chat: [{ id: 'c1', at: '2026-12-01T10:00:00Z', role: 'user', text: '旧问题' }, { id: 'c2', at: '2026-12-01T10:00:01Z', role: 'assistant', text: '旧回答' }] }
  const threads = ensureThreads(post)
  assert.equal(threads.length, 1)
  assert.equal(post.chat.length, 0)
  assert.equal(threads[0].messages.length, 2)
  ensureThreads(post)
  assert.equal(post.threads.length, 1)
  // 只读的 threadsOf 也能看到还没迁移的老数据
  const raw = { id: 'p2', chat: [{ id: 'c3', at: '2026-12-02T10:00:00Z', role: 'user', text: '还没迁' }] }
  assert.equal(threadsOf(raw).length, 1)
  assert.equal(threadsOf(raw)[0].messages[0].text, '还没迁')
})

test('一次点击 = 一个会话：只带自己这段的历史，别的段不受影响', async () => {
  const { dir, store } = await setup()
  try {
    const prompts = []
    const ctx = fakeCtx(prompts)
    const first = sectionOf(DRAFT, 0, 2)
    const second = sectionOf(DRAFT, DRAFT.indexOf('第二段'), DRAFT.indexOf('第二段') + 3)

    const one = await postChatTurn(ctx, store, { postId: 'post_1', message: '这一段怎么改', threadId: 'th_a', section: first })
    assert.equal(one.threadId, 'th_a')
    assert.equal(one.thread.messages.length, 2)
    assert.equal(one.thread.messages[0].sectionId, first.id)
    assert.equal(one.thread.messages[1].sectionId, first.id)
    assert.match(prompts[0].user, /第一段讲地理观念/)
    assert.match(prompts[0].system, /只讨论这一篇草稿里的一段话/)
    assert.doesNotMatch(prompts[0].user, /第一段讲地理观念[\s\S]*这一段怎么改[\s\S]*这一段怎么改/)

    // 同一段开第二个会话：上下文是空的（不带 th_a 的历史）
    const another = await postChatTurn(ctx, store, { postId: 'post_1', message: '换个角度', threadId: 'th_b', section: first })
    assert.equal(another.thread.messages.length, 2)
    assert.match(prompts[1].user, /<history>\[\]<\/history>/)

    // 同一段、同一个会话再来一轮：带上一轮的历史
    const follow = await postChatTurn(ctx, store, { postId: 'post_1', message: '再具体一点', threadId: 'th_a', section: first })
    assert.equal(follow.thread.messages.length, 4)
    assert.match(prompts[2].user, /这一段怎么改/)
    assert.doesNotMatch(prompts[2].user, /换个角度/)

    // 另一段自己的会话：看不到第一段的历史
    await postChatTurn(ctx, store, { postId: 'post_1', message: '第二段呢', threadId: 'th_c', section: second })
    assert.match(prompts[3].user, /第二段讲真正走过去/)
    assert.doesNotMatch(prompts[3].user, /这一段怎么改/)

    const state = await store.read()
    const post = state.posts.find(row => row.id === 'post_1')
    assert.equal(post.threads.length, 3)
    assert.equal(threadsOf(post).length, 3)
    // 最近的会话排在前面
    assert.equal(threadsOf(post)[0].id, 'th_c')
    assert.equal(sectionThreads(post, first.id).length, 2)
    assert.equal(lastQuestion(post, 'th_a'), '再具体一点')
    assert.equal(threadOf(post, 'th_b').sectionId, first.id)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('消息和会话都有上限，老会话不会无限堆积', async () => {
  const { dir, store } = await setup()
  try {
    const ctx = fakeCtx([])
    const sec = sectionOf(DRAFT, 0, 2)
    for (let i = 0; i < 62; i += 1) {
      await postChatTurn(ctx, store, { postId: 'post_1', message: `第 ${i} 问`, threadId: `th_${i}`, section: sec })
    }
    const state = await store.read()
    const post = state.posts.find(row => row.id === 'post_1')
    assert.equal(post.threads.length, 60)
    for (const thread of post.threads) assert.ok(thread.messages.length <= 100)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('模型没接上时也照常记下这一轮，回一句人话', async () => {
  const { dir, store } = await setup()
  try {
    const off = { get: () => null }
    const result = await postChatTurn(off, store, { postId: 'post_1', message: '在吗', threadId: threadId() })
    assert.equal(result.thread.messages.length, 2)
    assert.match(result.thread.messages[1].text, /模型暂时不可用/)
    assert.equal(result.modelOk, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('找不到帖子时说人话，不写脏数据', async () => {
  const { dir, store } = await setup()
  try {
    await assert.rejects(() => postChatTurn(fakeCtx([]), store, { postId: 'nope', message: '在吗' }), /找不到这个帖子/)
    const state = await store.read()
    assert.equal(state.posts.length, 1)
    assert.equal((state.posts[0].threads ?? []).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
