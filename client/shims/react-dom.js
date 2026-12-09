// 插件里只有宿主那一份 react / react-dom，不能再打包一份 ReactDOM。
// 这两个是 react-grid-layout 依赖里会 import 的：flushSync（同步刷新不强制）和 findDOMNode
// （react-draggable 传了 nodeRef，走不到这里）。
export function flushSync(run) {
  return run()
}

export function findDOMNode() {
  return null
}

export default { flushSync, findDOMNode }
