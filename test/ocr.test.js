// OCR 输出解析：多图合并、坏行跳过、错误保留。
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOcrOutput } from '../src/ocr.js'

test('多张图的输出合并成一段文本', () => {
  const out = parseOcrOutput('{"path":"a.jpg","text":"第一张图"}\n{"path":"b.jpg","text":"第二张图"}')
  assert.equal(out.items.length, 2)
  assert.equal(out.text, '第一张图\n\n第二张图')
})

test('坏行跳过，错误项不进正文', () => {
  const out = parseOcrOutput('not json\n{"path":"c.jpg","error":"load failed"}\n{"path":"d.jpg","text":"有效文字"}')
  assert.equal(out.text, '有效文字')
  assert.equal(out.items.length, 2)
  assert.equal(out.items[0].error, 'load failed')
})

test('空输出返回空文本', () => {
  assert.deepEqual(parseOcrOutput(''), { items: [], text: '' })
})
