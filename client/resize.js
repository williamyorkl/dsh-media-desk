// 拖边调宽：按下跟着指针算新值，松手才提交（提交里写进全局设置），Esc/滚轮不参与。
import React from 'react'

/**
 * 一条可拖的边。
 * @param {{value: number, compute: (event: PointerEvent) => number, onCommit: (value: number) => void, step?: number, range?: [number, number]}} options
 * @returns {{value: number, dragging: boolean, onPointerDown: Function, onKeyDown: Function}}
 */
export function useDragValue({ value, compute, onCommit, step = 0.02, range = null }) {
  const [draft, setDraft] = React.useState(null)
  const latest = React.useRef(value)
  const computeRef = React.useRef(compute)
  const commitRef = React.useRef(onCommit)
  computeRef.current = compute
  commitRef.current = onCommit
  const live = draft ?? value

  const onPointerDown = (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    event.preventDefault()
    latest.current = value
    setDraft(value)
    const move = (moveEvent) => {
      const next = computeRef.current(moveEvent)
      if (!Number.isFinite(next)) return
      latest.current = next
      setDraft(next)
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      setDraft(null)
      // 没挪动就不写设置，免得白存一次
      if (latest.current !== value) commitRef.current(latest.current)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  const onKeyDown = (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const next = value + (event.key === 'ArrowRight' ? step : -step)
    const clamped = range ? Math.min(range[1], Math.max(range[0], next)) : next
    commitRef.current(clamped)
  }

  return { value: live, dragging: draft !== null, onPointerDown, onKeyDown }
}

/**
 * 量一个元素的内容宽度（扣掉左右内边距，滚动条不算），窗口和侧栏变化都能跟上。
 * @param {React.RefObject<HTMLElement>} ref - 要量的容器。
 * @returns {number} 宽度（px），还没挂载时是 0。
 */
export function useElementWidth(ref) {
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const update = () => {
      const style = getComputedStyle(el)
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
      setWidth(Math.max(0, el.clientWidth - padding))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}
