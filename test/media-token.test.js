// 桌面端页面跨站取文件带不上 cookie，靠 ?t= 令牌直接放行文件请求。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMediaToken } from '../src/media-token.js'

const url = (path) => new URL(path, 'http://127.0.0.1:61297')
const req = (method = 'GET', headers = { host: '127.0.0.1:61297' }, socket = {}) => ({ method, headers, socket })

test('令牌放行自己文件名下的 GET/HEAD，别的都还得鉴权', () => {
  const { token, allows } = createMediaToken()
  assert.equal(allows(req(), url(`/media-desk/files/a.mp4?t=${token}`)), true)
  assert.equal(allows(req('HEAD'), url(`/media-desk/files/a.mp4?t=${token}`)), true)
  // iframe 预览 HTML 动效用 mt 传令牌，避免和动效自己的 ?t=<秒数> 冲突
  assert.equal(allows(req(), url(`/media-desk/files/motion.html?mt=${token}`)), true)
  // 令牌不对、没有令牌、别的接口、别的请求方法
  assert.equal(allows(req(), url('/media-desk/files/a.mp4?t=nope')), false)
  assert.equal(allows(req(), url('/media-desk/files/a.mp4')), false)
  assert.equal(allows(req(), url(`/media-desk/state?t=${token}`)), false)
  assert.equal(allows(req('POST'), url(`/media-desk/files/a.mp4?t=${token}`)), false)
  assert.equal(allows(req(), url(`/media-desk/files/../state?t=${token}`)), false)
})

test('令牌每次都不一样', () => {
  assert.notEqual(createMediaToken().token, createMediaToken().token)
})

test('绝对前缀跟着请求的主机和协议走', () => {
  const { base } = createMediaToken()
  assert.equal(base(req()), 'http://127.0.0.1:61297/media-desk/files/')
  assert.equal(
    base(req('GET', { host: 'example.test', 'x-forwarded-proto': 'https' }, { encrypted: false })),
    'https://example.test/media-desk/files/',
  )
  assert.equal(base(req('GET', {}, { encrypted: true })), 'https://127.0.0.1/media-desk/files/')
})
