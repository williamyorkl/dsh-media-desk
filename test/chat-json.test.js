// 对话 JSON 解析：模型偶尔把 JSON 包进代码块、前后加话，或者写超了被截断。
// 改稿时模型会把整段原文抄进 edits.find，很容易撞上输出上限，这里要能救回来。
import assert from 'node:assert/strict'
import test from 'node:test'
import { extractJson } from '../src/ai.js'

test('干净 JSON 原样解析', () => {
  assert.deepEqual(extractJson('{"reply":"好","ops":[]}'), { reply: '好', ops: [] })
})

test('代码块里的 JSON', () => {
  assert.deepEqual(extractJson('```json\n{"reply":"好"}\n```'), { reply: '好' })
})

test('前后带说明文字', () => {
  assert.deepEqual(extractJson('这是结果：{"reply":"好"} 完毕'), { reply: '好' })
})

test('截断在字符串中间：救回已经写完的字段', () => {
  const out = extractJson('{"reply":"把开头改成","revise":{"edits":[{"find":"## 793年，天上飞过一条火蛇')
  assert.equal(out.reply, '把开头改成')
})

test('截断在对象中间：连 revise 一起救回', () => {
  const out = extractJson('{"reply":"改一处","revise":{"edits":[{"find":"## 793年","replace":"新段落"}')
  assert.equal(out.reply, '改一处')
  assert.equal(out.revise.edits[0].replace, '新段落')
})

test('截断在逗号后：丢掉半截，保留完整部分', () => {
  const out = extractJson('{"reply":"改一处","revise":{"edits":[{"find":"a","replace":"b"},')
  assert.deepEqual(out.revise, { edits: [{ find: 'a', replace: 'b' }] })
})

test('字符串里的括号不影响补全', () => {
  const out = extractJson('{"reply":"他说「{这样}」","revise":{"edits":[{"find":"a","replace":"b"}')
  assert.equal(out.reply, '他说「{这样}」')
  assert.equal(out.revise.edits[0].replace, 'b')
})

test('不是 JSON 就抛错，交给上层兜底', () => {
  assert.throws(() => extractJson('我今天不想写'), /没有返回 JSON/)
})
