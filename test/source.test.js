import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directSourceKey, resolveSourceKey } from '../src/source.js'

test('directSourceKey：最终地址可离线识别，短链留给解析，主页不算素材', () => {
  assert.equal(
    directSourceKey('https://www.xiaohongshu.com/explore/6b20c82d000000000401babf?xsec_token=abc&xsec_source=app_share&utm_source=x'),
    'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf',
  )
  assert.equal(directSourceKey('https://www.youtube.com/watch?v=abcdefghijk&t=30'), 'https://www.youtube.com/watch?v=abcdefghijk')
  assert.equal(directSourceKey('https://xhslink.com/o/Nn6ZHAWmNL'), '')
  assert.equal(directSourceKey('https://www.xiaohongshu.com/user/profile/5cf3ab44000000001202b66c'), '')
})

test('resolveSourceKey：小红书短链跟到最终笔记，去掉 xsec_token', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).includes('xhslink.com')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf?xsec_token=abc&xsec_source=app_share' },
      })
    }
    return new Response('<html><body>note</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const key = await resolveSourceKey('https://xhslink.com/o/Nn6ZHAWmNL', { fetchImpl, checkUrl: async url => url })
  assert.equal(key, 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf')
  assert.equal(calls.length, 2)
})

test('resolveSourceKey：解析失败仍保留原链接的清理结果，不丢身份', async () => {
  const fetchImpl = async () => { throw new Error('offline') }
  const key = await resolveSourceKey('https://xhslink.com/o/Nn6ZHAWmNL', { fetchImpl, checkUrl: async url => url })
  assert.equal(key, 'https://xhslink.com/o/Nn6ZHAWmNL')
})
