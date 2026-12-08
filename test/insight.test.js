// 灵感分析：社交标签解析、标签归类、模型输出清洗。
import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzePrompts, ensureCustomTags, fallbackInsight, normalizeInsight, socialTagsOf } from '../src/insight.js'

test('社交标签：优先用剪藏抓到的', () => {
  assert.deepEqual(socialTagsOf({ clip: { socialTags: ['艺术', '中世纪'] } }), ['艺术', '中世纪'])
})

test('社交标签：没有就用正文里的 #话题', () => {
  const item = { clip: { text: '正文 #艺术[话题]# #中世纪[话题]# 还说 #龙 ' } }
  assert.deepEqual(socialTagsOf(item), ['艺术', '中世纪', '龙'])
})

test('默认自定义标签：只在空的时候写一次', () => {
  const draft = {}
  assert.equal(ensureCustomTags(draft), true)
  assert.ok(draft.customTags.length >= 3)
  const before = draft.customTags.length
  assert.equal(ensureCustomTags(draft), false)
  assert.equal(draft.customTags.length, before)
})

test('模型输出清洗：未知标签丢弃、不能挂自己、条数收敛', () => {
  const state = {
    customTags: [{ id: 'ct1', name: '哲学思考' }, { id: 'ct2', name: '产品体验' }],
    items: [{ id: 'a' }, { id: 'b' }],
  }
  const item = { id: 'a' }
  const out = normalizeInsight({
    core: '核心',
    tags: ['哲学思考', '不存在的标签'],
    related: [{ id: 'a', why: '自己' }, { id: 'b', why: '相关' }, { id: 'zz', why: '不存在' }],
    ideas: [{ title: '选题一', hook: '角度' }, { title: '', hook: '' }],
  }, state, item)
  assert.deepEqual(out.tagIds, ['ct1'])
  assert.deepEqual(out.related, [{ id: 'b', why: '相关' }])
  assert.equal(out.ideas.length, 1)
})

test('兜底归类：按提示词关键词命中', () => {
  const state = {
    customTags: [
      { id: 'ct1', name: '哲学思考', hint: '劳动、意义、意识' },
      { id: 'ct2', name: '产品体验', hint: '手机、苹果' },
    ],
    items: [],
  }
  const out = fallbackInsight(state, { id: 'x', title: '为什么说劳动是第一需要', body: '' })
  assert.deepEqual(out.tagIds, ['ct1'])
})

test('模型输出清洗：观点与知识点条数受控', () => {
  const state = { customTags: [], items: [] }
  const out = normalizeInsight({
    viewpoints: [{ point: '观点一', why: '钩子' }, { point: '', why: '空' }],
    knowledge: Array.from({ length: 30 }, (_, i) => ({ title: `知识点 ${i}`, detail: '说明' })),
  }, state, { id: 'x' })
  assert.equal(out.viewpoints.length, 1)
  assert.equal(out.knowledge.length, 20)
})

test('分析提示词带上知识点数量', () => {
  const prompts = analyzePrompts({ id: 'x', title: 't', body: '' }, { customTags: [], items: [] }, 10)
  assert.match(prompts.system, /恰好 10 条/)
  assert.match(prompts.user, /<knowledgeLimit>10<\/knowledgeLimit>/)
})
