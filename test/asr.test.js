// 本地转写：whisper JSON 解析（毫秒偏移 → 秒）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWhisperJson } from '../src/asr.js'

test('解析 whisper JSON：毫秒转秒、空段丢弃', () => {
  const raw = JSON.stringify({
    result: { language: 'zh' },
    transcription: [
      { offsets: { from: 0, to: 5000 }, text: ' 第一句 ' },
      { offsets: { from: 5000, to: 9000 }, text: '   ' },
      { offsets: { from: 9000, to: 12500 }, text: '第二句' },
    ],
  })
  const out = parseWhisperJson(raw)
  assert.equal(out.language, 'zh')
  assert.equal(out.segments.length, 2)
  assert.deepEqual(out.segments[0], { start: 0, end: 5, text: '第一句' })
  assert.equal(out.segments[1].start, 9)
  assert.equal(out.segments[1].end, 12.5)
  assert.equal(out.text, '第一句第二句')
})

test('解析 whisper JSON：坏输入不抛错', () => {
  assert.deepEqual(parseWhisperJson('not json'), { text: '', segments: [], language: null })
  assert.deepEqual(parseWhisperJson('{}'), { text: '', segments: [], language: null })
})
