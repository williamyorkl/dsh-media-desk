// 统一的“源素材”身份。一个源只应该有一把 key：短链先跟到最终内容，再去掉追踪和一次性 token。
import { linkKey, parseLink } from './creator.js'
import { resolveSharedLink } from './creator-profile.js'

/** 已经是最终地址时，不需要网络。短链（小红书、抖音、B站等）会返回空。 */
export function directSourceKey(raw) {
  const parsed = parseLink(raw)
  if (!parsed || parsed.kind === 'short' || parsed.kind === 'profile') return ''
  return linkKey(parsed.url)
}

/**
 * 拿到稳定的源素材 key。解析失败时退回原链接的清理结果，避免一条素材完全失去身份。
 * @returns {Promise<string>}
 */
export async function resolveSourceKey(raw, { fetchImpl = fetch, checkUrl } = {}) {
  const input = String(raw ?? '').trim()
  if (!input) return ''
  const direct = parseLink(input)
  if (direct && direct.kind !== 'short' && direct.kind !== 'profile') return linkKey(direct.url)
  try {
    const resolved = await resolveSharedLink(input, { fetchImpl, ...(checkUrl ? { checkUrl } : {}) })
    if (resolved && resolved.kind !== 'profile') return linkKey(resolved.url)
  } catch {}
  return linkKey(input)
}
