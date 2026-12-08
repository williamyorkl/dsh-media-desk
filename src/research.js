// 联网检索：围绕一条素材到论坛/平台/百科里找相关知识，供拆解引用。
// 走宿主注册的 web 服务（ctx.web.search），不自己抓搜索引擎 HTML。

/** 从标题、平台话题、正文里拼 2-3 条检索词。 */
export function buildQueries(item, socialTags = []) {
  const title = String(item.title || '').replace(/\s*-\s*(小红书|YouTube|X|微博|B站)\s*$/i, '').trim()
  const text = String(item.clip?.text || item.body || '').replace(/#[^#\s]+\[话题\]#?/g, ' ').replace(/\s+/g, ' ').trim()
  const tags = socialTags.filter(Boolean).slice(0, 3)
  const queries = []
  if (title) queries.push(title.slice(0, 40))
  if (tags.length) queries.push(tags.join(' ').slice(0, 40))
  if (text) queries.push(text.slice(0, 36))
  return [...new Set(queries.filter(Boolean))].slice(0, 3)
}

/** 逐个查询检索并去重；单条失败不影响其它。 */
export async function collectSources(web, queries, { maxResults = 6, limit = 12, llmProvider, signal } = {}) {
  if (!web || typeof web.search !== 'function') return []
  const seen = new Set()
  const out = []
  for (const query of queries) {
    let result = null
    try {
      result = await web.search({ query, maxResults, ...(llmProvider ? { llmProvider } : {}) }, signal)
    } catch {
      continue
    }
    for (const source of result?.sources ?? []) {
      const url = String(source?.url || '')
      if (!/^https?:\/\//.test(url) || seen.has(url)) continue
      seen.add(url)
      out.push({
        url,
        title: String(source.title || hostOf(url)).slice(0, 120),
        snippet: String(source.snippet || source.summary || '').replace(/\s+/g, ' ').slice(0, 200),
        host: hostOf(url),
      })
      if (out.length >= limit) return out
    }
  }
  return out
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** 给提示词用的紧凑列表：编号 + 标题 + 域名 + 摘要。 */
export function sourcesForPrompt(sources) {
  return sources.map((source, index) => ({ no: index + 1, title: source.title, host: source.host, snippet: source.snippet }))
}

/**
 * 把模型给的 source 编号对回真实 URL；只接受给定列表里的编号。
 * 返回 knowledge（带 url）和最终引用列表。
 */
export function attachSources(knowledge, sources) {
  const used = new Map()
  const items = (knowledge ?? []).map(row => {
    const no = Number(row?.source)
    const picked = Number.isInteger(no) && no >= 1 && no <= sources.length ? sources[no - 1] : null
    if (picked) used.set(picked.url, picked)
    return { title: row.title, detail: row.detail, ...(picked ? { url: picked.url } : {}) }
  })
  // 没有一条被引用时，把检索到的前几条作为参考保留，方便用户自己查
  const refs = used.size ? [...used.values()] : sources.slice(0, 4)
  return { knowledge: items, sources: refs }
}
