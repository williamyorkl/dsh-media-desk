// 公众号文章解析：正文块顺序、配图、元信息。
import assert from 'node:assert/strict'
import test from 'node:test'
import { isWechatArticle, parseArticle, parseMeta } from '../src/wechat.js'

const HTML = `<!doctype html><html><head>
<meta property="og:title" content="让 Agent “看懂”业务数据&amp;更多" />
<meta property="og:description" content="本文分享美团在搜索运营 Agent 的实践。" />
<script>var ct = "1796869440";var nickname = "美团技术团队";</script>
</head><body>
<div id="js_content" style="visibility: hidden;">
  <section><p>第一段<strong>重点</strong>。</p></section>
  <p><img data-src="https://mmbiz.qpic.cn/a/640?wx_fmt=jpeg" /></p>
  <section><p>第二段：&nbsp;带空格<br/>换行一行</p></section>
  <p><img src="https://mmbiz.qpic.cn/a/640?wx_fmt=jpeg" /></p>
  <p><img data-src="https://mmbiz.qpic.cn/b/640?wx_fmt=png" /></p>
  <p><img data-src="data:image/gif;base64,AAAA" /></p>
  <p>第三段。</p>
</div>
<script>window.__x = 1</script>
</body></html>`

test('只认公众号文章页', () => {
  assert.equal(isWechatArticle('https://mp.weixin.qq.com/s/SvlB7S5g4CHPgn5EADGwfg'), true)
  assert.equal(isWechatArticle('https://mp.weixin.qq.com/s?__biz=xx&mid=1'), true)
  assert.equal(isWechatArticle('https://mp.weixin.qq.com/mp/profile_ext?action=home'), false)
  assert.equal(isWechatArticle('https://example.com/s/x'), false)
})

test('正文按原文顺序拆成文字段和图片', () => {
  const body = parseArticle(HTML)
  assert.ok(body)
  assert.deepEqual(body.blocks.map(b => b.type), ['text', 'image', 'text', 'image', 'image', 'text'])
  assert.equal(body.blocks[0].text, '第一段重点。')
  assert.equal(body.blocks[2].text, '第二段： 带空格\n换行一行')
  assert.deepEqual(body.images, ['https://mmbiz.qpic.cn/a/640?wx_fmt=jpeg', 'https://mmbiz.qpic.cn/b/640?wx_fmt=png'])
  assert.match(body.text, /第一段重点。/)
  assert.match(body.text, /第三段。/)
  assert.doesNotMatch(body.text, /<|&nbsp;/, '标签和实体不该留在正文里')
})

test('没有正文的页面返回 null，不硬造', () => {
  assert.equal(parseArticle('<html><body>没有正文</body></html>'), null)
  assert.equal(parseArticle(''), null)
})

test('标题、摘要、作者、发布时间（ct 是秒）', () => {
  const meta = parseMeta(HTML)
  assert.equal(meta.title, '让 Agent “看懂”业务数据&更多')
  assert.equal(meta.summary, '本文分享美团在搜索运营 Agent 的实践。')
  assert.equal(meta.author, '美团技术团队')
  assert.equal(meta.publishedAt, new Date(1796869440 * 1000).toISOString())
  const bare = parseMeta('<html></html>')
  assert.deepEqual(bare, { title: '', summary: '', author: '', publishedAt: null })
})

// 新版「文字消息」页（page_type 2 / item_show_type 10）：没有 #js_content，
// 正文只在页内脚本的 cgiDataNew 里，换行是 \x0a 转义（罗辑思维 2026-12-11 那篇就是这样）
const TEXT_PAGE = `<!doctype html><html><head>
<meta property="og:title" content="有时候，让人恢复精力的不是休息，而是变化" />
</head><body>
<script>
window.cgiDataNew = {
  nick_name: '罗辑思维',
  title: '有时候，让人恢复精力的不是休息，而是变化',
  desc: '',
  content_noencode: '周末休息了两天。\\x0a\\x0a休息的关键不在停，在换\\x0a\\x0a第三步：换一个地方\\n\\n换条路回家也算。',
  create_time: '2026-12-11 16:13',
  ori_create_time: '1796976811' * 1,
  page_type: '2' * 1,
  item_show_type: '10' * 1,
  picture_page_info_list: [
                  ],
  text_page_info: {
              content: '周末休息了两天。\\x0a\\x0a休息的关键不在停，在换',
              },
}
</script>
</body></html>`

test('新版文字消息页：正文从页内脚本拿，转义的换行拆成段落', () => {
  assert.equal(parseArticle(TEXT_PAGE).blocks.length, 4)
  const body = parseArticle(TEXT_PAGE)
  assert.deepEqual(body.blocks.map(b => b.type), ['text', 'text', 'text', 'text'])
  assert.equal(body.blocks[0].text, '周末休息了两天。')
  assert.equal(body.blocks.at(-1).text, '换条路回家也算。')
  assert.deepEqual(body.images, [])
  assert.equal(body.text, '周末休息了两天。\n\n休息的关键不在停，在换\n\n第三步：换一个地方\n\n换条路回家也算。')
  assert.doesNotMatch(body.text, /\\x0a/, '转义没解开就会把 \\x0a 当正文')
  // 老版那条路径不能被新分支吃掉
  assert.equal(parseArticle(HTML).blocks[0].text, '第一段重点。')
})

test('新版文字消息页：作者和发布时间在 cgiDataNew 里', () => {
  const meta = parseMeta(TEXT_PAGE)
  assert.equal(meta.title, '有时候，让人恢复精力的不是休息，而是变化')
  assert.equal(meta.author, '罗辑思维')
  assert.equal(meta.publishedAt, new Date(1796976811 * 1000).toISOString())
  // 只有「2026-12-11 16:13」这种字符串时按北京时间算
  const dated = parseMeta("<script>window.cgiDataNew = {create_time: '2026-12-11 16:13'}</script>")
  assert.equal(dated.publishedAt, '2026-12-11T08:13:00.000Z')
})

test('图片消息：配图从 picture_page_info_list 拿，只认列表里那几张', () => {
  const page = `<html><body><script>
window.cgiDataNew = {
  title: '图片消息',
  content_noencode: '',
  picture_page_info_list: [
    { cdn_url: 'https://mmbiz.qpic.cn/p/0?wx_fmt=jpeg', width: '1080' },
    { cdn_url: 'https://mmbiz.qpic.cn/p/1?wx_fmt=png' },
    { cdn_url: 'https://mmbiz.qpic.cn/p/0?wx_fmt=jpeg' },
  ],
  text_page_info: { content: '图注：四张图' },
  video_page_info: { cdn_url: 'https://mmbiz.qpic.cn/other/0?wx_fmt=jpeg' },
}
</script></body></html>`
  const body = parseArticle(page)
  assert.deepEqual(body.images, ['https://mmbiz.qpic.cn/p/0?wx_fmt=jpeg', 'https://mmbiz.qpic.cn/p/1?wx_fmt=png'])
  assert.deepEqual(body.blocks.map(b => b.type), ['text', 'image', 'image'])
  assert.equal(body.blocks[0].text, '图注：四张图')
})
