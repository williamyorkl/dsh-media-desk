// 六步创作流程的状态推导、建议下一步和稿子切片。
import assert from 'node:assert/strict'
import test from 'node:test'
import { FLOW_STAGES, flowState, sliceDraft, suggestedStage, voiceProgress } from '../src/flow.js'

test('流程一共有六步，顺序固定', () => {
  assert.deepEqual(FLOW_STAGES.map(row => row.id), ['collect', 'decompose', 'video', 'voice', 'revise', 'edit'])
  assert.deepEqual(FLOW_STAGES.map(row => row.label), ['收集', '拆解', '视频稿', '配音', '修改', '剪辑'])
})

test('空帖子：只有素材收集会给出完成状态，建议从收集开始', () => {
  const state = flowState({})
  assert.deepEqual(state.collect, { done: false, refs: 0, footage: 0 })
  assert.equal(state.decompose.done, false)
  assert.equal(state.voice.done, false)
  assert.equal(suggestedStage({}), 'collect')
})

test('拆解：有核心命题或初稿都算走出这一步', () => {
  assert.equal(flowState({ thesis: '我要说的话' }).decompose.done, true)
  assert.equal(flowState({ thesis: '   ' }).decompose.done, false)
  const draftOnly = flowState({ draft: '第一段。' })
  assert.equal(draftOnly.decompose.done, true)
  assert.equal(draftOnly.decompose.thesis, false)
  assert.equal(draftOnly.decompose.draft, true)
})

test('配音进度只统计有文字的段，过期的音频不算完成', () => {
  const post = {
    voiceScript: { sections: [{ paragraphs: [
      { text: '第一段', audio: { file: 'a.mp3' } },
      { text: '第二段', audio: { file: 'b.mp3' }, stale: true },
      { text: '   ' },
      { text: '第四段' },
    ] }] },
  }
  assert.deepEqual(voiceProgress(post), { total: 3, ready: 1 })
  const state = flowState(post)
  assert.equal(state.voice.done, false)
  assert.equal(state.voice.total, 3)
  assert.equal(state.voice.ready, 1)
})

test('视频稿/修改/剪辑：按产物标记完成', () => {
  const state = flowState({
    inspirationIds: ['i1'],
    footageIds: ['f1', 'f2'],
    thesis: '核心命题',
    videoCard: { raw: '卡片' },
    lastPolish: { beats: { items: [{ role: 'hook' }] } },
    videoRender: { file: 'media-desk/files/x.mp4' },
  })
  assert.deepEqual(state.collect, { done: true, refs: 1, footage: 2 })
  assert.equal(state.video.done, true)
  assert.equal(state.revise.done, true)
  assert.equal(state.revise.beats, 1)
  assert.equal(state.edit.done, true)
  assert.equal(suggestedStage({ inspirationIds: ['i1'], thesis: 'x', videoCard: { raw: 'c' } }), 'voice')
})

test('六步都有产物后建议停在剪辑', () => {
  const post = {
    inspirationIds: ['i1'],
    thesis: '命题',
    videoCard: { raw: '卡片' },
    voiceScript: { sections: [{ paragraphs: [{ text: '一段', audio: { file: 'a.mp3' } }] }] },
    lastPolish: { at: '2026-12-15T00:00:00.000Z' },
    videoRender: { file: 'x.mp4' },
  }
  assert.equal(suggestedStage(post), 'edit')
})

test('切片：按非空行切，区间能精确还原原文；保留行内空格', () => {
  const text = '  第一段。\n\n第二段 有空格。\n   \n第三段。'
  const slices = sliceDraft(text)
  assert.deepEqual(slices.map(row => row.text), ['第一段。', '第二段 有空格。', '第三段。'])
  for (const row of slices) assert.equal(text.slice(row.start, row.end), row.text)
  assert.deepEqual(slices.map(row => row.no), [1, 2, 3])
})

test('切片：空稿返回空数组，超长稿最多 80 段', () => {
  assert.deepEqual(sliceDraft(''), [])
  assert.deepEqual(sliceDraft(' \n\n'), [])
  assert.equal(sliceDraft(Array.from({ length: 100 }, (_, i) => `第${i + 1}段`).join('\n')).length, 80)
})
