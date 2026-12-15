// 桌面端页面（dsh-app://）里的媒体要换成宿主绝对地址 + 令牌，否则拖动/跳时间都不行。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mediaFrameUrl, mediaPreviewUrl, mediaUrl, needsSameOriginMediaFetch } from '../client/media.js'

const file = 'media-desk/files/cut_abc.mp4'
const media = { base: 'http://127.0.0.1:61297/media-desk/files/', token: 'abc123' }

test('mediaUrl：浏览器里还是相对地址，带缓存参数', () => {
  assert.equal(mediaUrl(file, media, { protocol: 'http:', version: '2026-12-12T01:42:45.305Z' }), `${file}?v=2026-12-12T01%3A42%3A45.305Z`)
  assert.equal(mediaUrl(file, media, { protocol: 'https:' }), file)
})

test('mediaUrl：桌面端换成绝对地址 + 令牌，缓存参数跟在后面', () => {
  assert.equal(
    mediaUrl(file, media, { protocol: 'dsh-app:', version: 'v1' }),
    'http://127.0.0.1:61297/media-desk/files/cut_abc.mp4?t=abc123&v=v1',
  )
  assert.equal(mediaUrl(file, media, { protocol: 'dsh-app:' }), 'http://127.0.0.1:61297/media-desk/files/cut_abc.mp4?t=abc123')
  // 文件名里的特殊字符要编码
  assert.equal(mediaUrl('media-desk/files/a b.mp4', media, { protocol: 'dsh-app:' }), 'http://127.0.0.1:61297/media-desk/files/a%20b.mp4?t=abc123')
})

test('mediaUrl：桌面端没拿到令牌时退回相对地址，不把外链和 data 换掉', () => {
  assert.equal(mediaUrl(file, null, { protocol: 'dsh-app:' }), file)
  assert.equal(mediaUrl('https://cdn.example.com/a.mp4', media, { protocol: 'dsh-app:' }), 'https://cdn.example.com/a.mp4')
  assert.equal(mediaUrl('data:image/png;base64,AAA', media, { protocol: 'dsh-app:', version: 'v1' }), 'data:image/png;base64,AAA')
  assert.equal(mediaUrl('', media), '')
})

test('mediaFrameUrl：桌面端把令牌挪到 mt，避免 HTML 动效把 t 当成动画时间', () => {
  assert.equal(
    mediaFrameUrl('media-desk/files/seg.html', media, { protocol: 'dsh-app:', version: 'v1' }),
    'http://127.0.0.1:61297/media-desk/files/seg.html?v=v1&mt=abc123',
  )
  // 浏览器/相对地址没有令牌，保持原样
  assert.equal(mediaFrameUrl('media-desk/files/seg.html', media, { protocol: 'http:', version: 'v1' }), 'media-desk/files/seg.html?v=v1')
  // 外链不带令牌
  assert.equal(mediaFrameUrl('https://cdn.example.com/a.html', media, { protocol: 'dsh-app:' }), 'https://cdn.example.com/a.html')
})

test('mediaPreviewUrl：弹窗预览始终用相对地址，桌面端交给 dsh-app 同源代理', () => {
  // 不能改成 host 绝对地址：dsh-app 页面里跨源 iframe 会被 DSH 的来源策略 403 掉
  assert.equal(
    mediaPreviewUrl('media-desk/files/seg.html', 'v1'),
    'media-desk/files/seg.html?v=v1',
  )
  assert.equal(mediaPreviewUrl('media-desk/files/seg.html'), 'media-desk/files/seg.html')
  assert.equal(mediaPreviewUrl('data:text/html,<p>x</p>', 'v1'), 'data:text/html,<p>x</p>')
  assert.equal(mediaPreviewUrl('', 'v1'), '')
})

test('桌面端成片走同源 Blob：避开 dsh-app 跨源 403，浏览器里不整份下载', () => {
  assert.equal(needsSameOriginMediaFetch(file, 'dsh-app:'), true)
  assert.equal(needsSameOriginMediaFetch(file, 'file:'), false)
  assert.equal(needsSameOriginMediaFetch(file, 'http:'), false)
  assert.equal(needsSameOriginMediaFetch('https://cdn.example.com/a.mp4', 'dsh-app:'), false)
  assert.equal(needsSameOriginMediaFetch('', 'dsh-app:'), false)
})
