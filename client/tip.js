// 悬浮卡的进退场：指针移开后先留几秒再消失，方便把指针从圆点/高亮挪进卡片里点一下。
// 抽成纯函数是为了能测「离开 5 秒才消失」「指针进卡片不消失」这些时序。

/** 讨论卡：松开圆点后再留 5 秒，够移动指针并点开。 */
export const TIP_LINGER_MS = 5000
/** 来源卡：留 1.4 秒，只够把指针挪进来读完。 */
export const REF_LINGER_MS = 1400

/**
 * 建一个悬浮卡时序控制器。
 * @param {{show: (tip: any) => void, hide: () => void, setTimer?: Function, clearTimer?: Function}} options
 * @returns {{show: Function, hide: Function, keep: Function, linger: Function, dispose: Function, pending: () => boolean}}
 */
export function createTipLinger({ show, hide, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null

  const keep = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  return {
    /** 显示这张卡，顺手取消上一次的消失倒计时。 */
    show(tip) {
      keep()
      show(tip)
    },
    /** 立刻收起（点开讨论、滚动、按 Esc）。 */
    hide() {
      keep()
      hide()
    },
    /** 指针进入卡片时调用：这次不消失。 */
    keep,
    /** 指针离开后调用：ms 毫秒后才消失，期间再离开/进入会重新计时。 */
    linger(ms) {
      keep()
      timer = setTimer(() => {
        timer = null
        hide()
      }, Math.max(0, Number(ms) || 0))
    },
    dispose: keep,
    pending: () => timer !== null,
  }
}
