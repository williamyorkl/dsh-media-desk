// 审稿润色：核心命题与情绪节拍（钩子/共情/反转/爽点/收尾）进入提示词并被安全归一化。
import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePolishResult, polishPrompts } from '../src/polish.js'

const state = {
  projects: [{ id: 'pj1', name: '频道', persona: { positioning: '电影 + 哲思', rhythm: '3 秒钩子 → 电影名场面 → 升维' } }],
  items: [{ id: 'it1', title: '参考', body: '原帖正文', insight: { core: '核心观点' } }],
  styles: [],
}

test('审稿提示词带上作者的核心命题，并要求检查五种情绪节拍', () => {
  const post = {
    id: 'po1',
    projectId: 'pj1',
    title: '标题',
    draft: '你有没有经历过这种瞬间？\n同事背刺。',
    thesis: '真正的成长，是看清关系里的交换之后仍然选择边界。',
    inspirationIds: ['it1'],
  }
  const { system, user } = polishPrompts({ state, post, instruction: '保留共情' })
  assert.match(user, /<author_thesis>真正的成长，是看清关系里的交换之后仍然选择边界。<\/author_thesis>/)
  assert.ok(system.includes('hook'))
  assert.ok(system.includes('共情') && system.includes('爽点'))
  assert.ok(system.includes('empathy') && system.includes('payoff'))
  assert.match(user, /"role": "hook \| empathy \| turn \| payoff \| ending"/)
  assert.match(user, /"missing"/)
  assert.match(user, /<author_instruction>保留共情<\/author_instruction>/)
})

test('没有核心命题时不硬塞 author_thesis 标签', () => {
  const { user } = polishPrompts({ state, post: { id: 'po1', title: '标题', draft: '正文' } })
  const head = user.slice(user.indexOf('</post_title>'), user.indexOf('<current_draft>'))
  assert.ok(!head.includes('<author_thesis>'), '没写命题时不能在正文前塞空命题标签')
})

test('情绪节拍归一化：角色兜底、强度夹在 1–5、缺失列表和总评保留', () => {
  const out = normalizePolishResult({
    summary: '钩子够强，共情偏虚',
    diagnosis: [{ action: 'empathy', target: '同事背刺', reason: '太泛', suggestion: '补一个具体场景' }],
    beats: {
      summary: '开头能停住，但共情没有落到具体的人和事',
      items: [
        { role: 'hook', target: '你有没有经历过这种瞬间？', strength: 4, note: '有代入感', fix: '再具体一点' },
        { role: 'empathy', target: '同事背刺', strength: 9, note: '太抽象', fix: '写出具体的时间、地点和动作' },
        { role: 'payoff', target: '金句', strength: 0 },
        { role: 'nonsense', target: '一个判断', note: '角色不认识就兜底成反转' },
      ],
      missing: ['具体共情场景', '  ', '爽点释放'],
    },
    revisedTitle: '标题',
    revisedDraft: '正文',
  })
  assert.equal(out.diagnosis[0].action, 'empathy')
  assert.equal(out.beats.summary, '开头能停住，但共情没有落到具体的人和事')
  assert.deepEqual(out.beats.items.map(row => row.role), ['hook', 'empathy', 'payoff', 'turn'])
  assert.deepEqual(out.beats.items.map(row => row.strength), [4, 5, 1, 3])
  assert.deepEqual(out.beats.missing, ['具体共情场景', '爽点释放'])
})

test('旧结果没有 beats 字段时归一化成 null，不破坏已有审稿面板', () => {
  const out = normalizePolishResult({
    summary: '诊断',
    diagnosis: [{ action: 'payoff', target: '结尾', reason: '情绪没释放', suggestion: '把金句前置' }],
    revisedTitle: '标题',
    revisedDraft: '正文',
  })
  assert.equal(out.beats, null)
  assert.equal(out.diagnosis[0].action, 'payoff')
})
