// ChatCut 出片主轨：配音窗口绝不能超过实际音频长度。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { voiceTrackFrames } from '../src/video-build.js'

test('口播主轨：没有段落时间表时用真实音频时长，不用整份计划的 4 分半', () => {
  // 旧配音只有 18.233 秒，而视频计划是 268.269 秒。之前会按 8048 帧去拉 18 秒的 wav。
  assert.equal(voiceTrackFrames({ marks: [], voiceDurationMs: 18233, planTotalMs: 268269 }), 546)
})

test('口播主轨：有完整段落时间表时按时间表结尾，不超音频', () => {
  assert.equal(
    voiceTrackFrames({ marks: [{ endMs: 12000 }, { endMs: 268000 }], voiceDurationMs: 268000, planTotalMs: 268269 }),
    8040,
  )
})
