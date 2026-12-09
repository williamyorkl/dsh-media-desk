// 悬浮卡时序：离开圆点后 5 秒才消失，指针进卡片就不消失。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createTipLinger, REF_LINGER_MS, TIP_LINGER_MS } from '../client/tip.js'

function fakeClock() {
  let now = 0
  let seq = 0
  const timers = new Map()
  return {
    setTimer(fn, ms) {
      const id = ++seq
      timers.set(id, { fn, at: now + ms })
      return id
    },
    clearTimer(id) {
      timers.delete(id)
    },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.fn()
      }
    },
    size: () => timers.size,
  }
}

function harness() {
  const clock = fakeClock()
  let tip = null
  const linger = createTipLinger({
    show: (value) => { tip = value },
    hide: () => { tip = null },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  return { clock, linger, tip: () => tip }
}

test('讨论卡离开后留 5 秒才消失', () => {
  assert.equal(TIP_LINGER_MS, 5000)
  const { clock, linger, tip } = harness()
  linger.show({ aiMark: { at: '2026-12-09T15:24:00+08:00' } })
  assert.ok(tip())
  linger.linger(TIP_LINGER_MS)
  clock.advance(4999)
  assert.ok(tip(), '4.999 秒时还应该在')
  clock.advance(1)
  assert.equal(tip(), null, '满 5 秒才消失')
})

test('指针移进卡片（keep）后不再消失，离开后重新计时', () => {
  const { clock, linger, tip } = harness()
  linger.show({ aiMark: {} })
  linger.linger(TIP_LINGER_MS)
  clock.advance(3000)
  linger.keep()
  clock.advance(10000)
  assert.ok(tip(), '指针在卡片上时不该被计时器收走')
  linger.linger(TIP_LINGER_MS)
  clock.advance(TIP_LINGER_MS)
  assert.equal(tip(), null)
})

test('指针在卡与圆点之间来回移动时从一个完整时长重新算', () => {
  const { clock, linger, tip } = harness()
  linger.show({ aiMark: {} })
  linger.linger(TIP_LINGER_MS)
  clock.advance(4000)
  // 指针回到圆点：重新显示，倒计时取消
  linger.show({ aiMark: {} })
  clock.advance(8000)
  assert.ok(tip(), '指针还在圆点上时不该被上一次的倒计时收走')
  // 再次离开：从完整 5 秒开始算
  linger.linger(TIP_LINGER_MS)
  clock.advance(4999)
  assert.ok(tip())
  clock.advance(1)
  assert.equal(tip(), null)
})

test('点开讨论（hide）立刻收起，并取消待执行的倒计时', () => {
  const { clock, linger, tip } = harness()
  linger.show({ aiMark: {} })
  linger.linger(TIP_LINGER_MS)
  linger.hide()
  assert.equal(tip(), null)
  assert.equal(linger.pending(), false)
  assert.equal(clock.size(), 0)
})

test('来源卡停留时间短于讨论卡', () => {
  assert.ok(REF_LINGER_MS < TIP_LINGER_MS)
  const { clock, linger, tip } = harness()
  linger.show({ range: {} })
  linger.linger(REF_LINGER_MS)
  clock.advance(REF_LINGER_MS)
  assert.equal(tip(), null)
})
