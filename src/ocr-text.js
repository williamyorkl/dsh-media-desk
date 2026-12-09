// 图片 OCR 的文字是按图上的换行一行行给的。直接塞进版面会变成一条竖窄条，
// 按容器宽度重排之前，先把「一个换行」接回去（中文直接连、英文补空格），空行保留成段落。
export function joinOcrLines(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map(part => part.replace(/\n/g, (match, offset, whole) => (/[A-Za-z0-9,.;:!?'")\]}]/.test(whole[offset - 1] || '') ? ' ' : '')).trim())
    .filter(Boolean)
    .join('\n\n')
}
