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
