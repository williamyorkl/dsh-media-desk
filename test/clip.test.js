// 剪藏：平台识别、对象名、命令行 JSON 解析。下载和上传要联网，不在单测里跑。
import assert from 'node:assert/strict'
import test from 'node:test'
import { clipObjectKey, lastJson, platformOf } from '../src/clip.js'

test('平台识别：小红书长短链', () => {
  assert.equal(platformOf('https://xhslink.cn/o/9gwBtnGLJKX'), 'xiaohongshu')
  assert.equal(platformOf('https://xhslink.com/o/22LUQk82PDV'), 'xiaohongshu')
  assert.equal(platformOf('https://www.xiaohongshu.com/explore/abc?xsec_token=1'), 'xiaohongshu')
})

test('平台识别：YouTube / X / B站 / 抖音', () => {
  assert.equal(platformOf('https://www.youtube.com/watch?v=x'), 'youtube')
  assert.equal(platformOf('https://youtu.be/x'), 'youtube')
  assert.equal(platformOf('https://x.com/someone/status/1'), 'x')
  assert.equal(platformOf('https://twitter.com/someone/status/1'), 'x')
  assert.equal(platformOf('https://www.bilibili.com/video/BV1xx'), 'bilibili')
  assert.equal(platformOf('https://b23.tv/abc'), 'bilibili')
  assert.equal(platformOf('https://v.douyin.com/abc'), 'douyin')
})

test('平台识别：陌生域名和坏输入都算网页', () => {
  assert.equal(platformOf('https://example.com/post/1'), 'web')
  assert.equal(platformOf('not a url'), 'web')
  assert.equal(platformOf(''), 'web')
})

test('对象名：前缀去斜杠，条目 id 只留安全字符', () => {
  assert.equal(clipObjectKey('media-desk/clips', 'it_abc-1', '.mp4'), 'media-desk/clips/it_abc-1/it_abc-1.mp4')
  assert.equal(clipObjectKey('/custom/prefix/', 'it_abc', '.jpg'), 'custom/prefix/it_abc/it_abc.jpg')
  assert.equal(clipObjectKey('', 'a/b c', '.mp4'), 'media-desk/clips/abc/abc.mp4')
})

test('命令输出里的 JSON：多行美化、带前缀、带尾巴', () => {
  const pretty = 'progress\n{\n  "ok": true,\n  "title": "标题"\n}\n'
  assert.deepEqual(lastJson(pretty), { ok: true, title: '标题' })
  assert.deepEqual(lastJson('[stream 0] -> /tmp/a.mp4\n{"ok":true,"type":"video"}'), { ok: true, type: 'video' })
  assert.deepEqual(lastJson('{"ok":true} 多余的尾巴'), { ok: true })
})

test('命令输出里没有 JSON 时返回 null', () => {
  assert.equal(lastJson('nothing here'), null)
  assert.equal(lastJson(''), null)
})
