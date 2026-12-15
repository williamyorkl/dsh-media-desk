/**
 * 视觉资产预览弹窗的尺寸：贴着素材的比例走，而不是固定 900×900 留一圈黑边。
 * 竖屏素材得到竖屏卡片，横屏素材横向展开；上下栏内容需要的最小宽度仍然保留。
 * @param {{width: number, height: number}} viewport - 浏览器可用窗口尺寸。
 * @param {number} ratio - 素材宽 / 高。
 * @param {{head: number, foot: number}} chrome - 弹窗上下栏的实际高度。
 * @returns {{width: number, height: number, mediaWidth: number, mediaHeight: number}}
 */
export function previewBox(viewport, ratio, chrome = { head: 0, foot: 0 }) {
  const pad = 14
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 9 / 16
  const head = Math.max(0, Number(chrome?.head) || 0)
  const foot = Math.max(0, Number(chrome?.foot) || 0)
  const maxWidth = Math.min(viewport.width * 0.94, 1200)
  const maxHeight = Math.min(viewport.height * 0.88, 900)
  const minWidth = Math.min(maxWidth, 460)
  const stageWidth = Math.max(120, maxWidth - pad * 2)
  const stageHeight = Math.max(120, maxHeight - head - foot - pad * 2)
  const mediaWidth = Math.min(stageWidth, stageHeight * safeRatio)
  const mediaHeight = mediaWidth / safeRatio
  return {
    width: Math.round(Math.min(maxWidth, Math.max(minWidth, mediaWidth + pad * 2))),
    height: Math.round(Math.min(maxHeight, head + foot + mediaHeight + pad * 2)),
    mediaWidth: Math.max(1, Math.round(mediaWidth)),
    mediaHeight: Math.max(1, Math.round(mediaHeight)),
  }
}
