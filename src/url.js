// 从分享文案里提取第一条链接。纯函数，浏览器和宿主共用。

// 中文分享文案里链接后面常紧跟全角标点，不能把「，复制打开」也算进 URL。
const URL_RE = /https?:\/\/[^\s<>"'，。！？、；：「」『』《》〈〉（）【】]+/i
const TRAILING_PUNCTUATION = /[.,;:!?]+$/

/**
 * 支持「点击链接或复制口令查看Ta的主页>> https://xhslink.com/...」这类整段分享文案。
 * @param {string} text - 用户粘贴的内容。
 * @returns {string} 第一条 http(s) URL；没有就返回空字符串。
 */
export function extractUrl(text) {
  const match = URL_RE.exec(String(text ?? ''))
  if (!match) return ''
  let url = match[0].replace(/&amp;/gi, '&').replace(TRAILING_PUNCTUATION, '')
  // 英文句子里的链接常被括号包住：只去掉不成对的右括号，不动 URL 自带的括号。
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
    while (url.endsWith(close)) {
      const opened = url.split(open).length - 1
      const closed = url.split(close).length - 1
      if (closed <= opened) break
      url = url.slice(0, -1)
    }
  }
  return url
}
