// ChatCut 适配层：结果解析、画布尺寸、字幕切卡。
import assert from 'node:assert/strict'
import test from 'node:test'
import { payloadOf, REQUIRED_TOOLS } from '../src/chatcut.js'
import { canvasOf, captionCards, shotSpan } from '../src/video-build.js'

test('payloadOf：取第一条能解析的 JSON，后面的提示文字不当结果', () => {
  const result = {
    content: [
      { type: 'text', text: '{"projectId":"p1","timelineId":"t1"}' },
      { type: 'text', text: 'Project p1 is ready.' },
    ],
  }
  assert.deepEqual(payloadOf(result), { projectId: 'p1', timelineId: 't1' })
})

test('payloadOf：没有 JSON 就把文字拼起来，不抛错', () => {
  assert.deepEqual(payloadOf({ content: [{ type: 'text', text: '出错了' }, { type: 'text', text: '再试一次' }] }), { text: '出错了\n再试一次' })
  assert.deepEqual(payloadOf(null), { text: '' })
})

test('必需工具清单不空，且包含导出和字幕', () => {
  assert.ok(REQUIRED_TOOLS.includes('export'))
  assert.ok(REQUIRED_TOOLS.includes('edit_captions'))
})

test('canvasOf：9:16 → 竖屏，16:9 → 横屏', () => {
  assert.deepEqual(canvasOf('9:16'), { width: 1080, height: 1920 })
  assert.deepEqual(canvasOf('16:9'), { width: 1920, height: 1080 })
  assert.deepEqual(canvasOf(''), { width: 1080, height: 1920 })
})

test('captionCards：按句切、太短就合并、时间按字数分', () => {
  const cards = captionCards({ text: '你有没有经历过这种瞬间？昨天还跟你一起加班。', startMs: 0, endMs: 4000 })
  assert.equal(cards.length, 2)
  assert.equal(cards[0].text, '你有没有经历过这种瞬间？')
  assert.equal(cards[0].startMs, 0)
  assert.ok(cards[1].endMs <= 4000 && cards[1].endMs > cards[1].startMs)
  assert.equal(cards.at(-1).endMs, 4000)
})

test('captionCards：一句太长时按标点继续切，不超过上限', () => {
  const long = '一二三四五六七八九十，一二三四五六七八九十，一二三四五六七八九十。'
  const cards = captionCards({ text: long, startMs: 0, endMs: 9000 })
  for (const card of cards) assert.ok(card.text.length <= 18, card.text)
  assert.ok(cards.length >= 2)
})

test('captionCards：空文本不出卡', () => {
  assert.deepEqual(captionCards({ text: '   ', startMs: 0, endMs: 1000 }), [])
})

test('shotSpan：挑了场景就从那个秒数开始', () => {
  const span = shotSpan({ segmentNo: 1, shotIndex: 0, atMs: 10_000, nextAtMs: 14_000, segmentEndMs: 20_000, picks: { '1-0': 12.5 }, durationMs: 60_000 })
  assert.equal(span.startFrame, 300)
  assert.equal(span.sourceInUs, 12_500_000)
  assert.equal(span.durationFrames, 120)
})

test('shotSpan：素材不够长就只用剩下的', () => {
  const span = shotSpan({ segmentNo: 2, shotIndex: 1, atMs: 0, nextAtMs: 10_000, segmentEndMs: 10_000, picks: { '2-1': 28 }, durationMs: 30_000 })
  // 只剩约 2 秒，再留 120ms 余量 → 56 帧
  assert.equal(span.durationFrames, 56)
})

test('shotSpan：起点已经超过素材长度就不放', () => {
  assert.equal(shotSpan({ segmentNo: 3, shotIndex: 0, atMs: 0, nextAtMs: 5000, segmentEndMs: 5000, picks: { '3-0': 40 }, durationMs: 30_000 }), null)
})

test('shotSpan：被前一个镜头挡住就往后挪', () => {
  const span = shotSpan({ segmentNo: 4, shotIndex: 0, atMs: 1000, nextAtMs: 18_000, segmentEndMs: 20_000, durationMs: 60_000, cursorFrame: 450 })
  assert.equal(span.startFrame, 450)
  assert.equal(span.durationFrames, 90)
  assert.equal(span.wantFrames, 90)
})

test('shotSpan：超出片段结尾就不放', () => {
  assert.equal(shotSpan({ segmentNo: 5, shotIndex: 0, atMs: 9000, nextAtMs: 9500, segmentEndMs: 9000, durationMs: 60_000 }), null)
})
