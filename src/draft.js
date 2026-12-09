// 生成初稿：把关联的灵感压成素材摘要，让模型写成一篇带出处的初稿。
// 出处用「素材编号 + 秒数区间」表达，服务端负责换算成正文里的字符区间。

export function digestOf(item, maxSegments = 30) {
  const segments = []
  const transcript = item.clip?.transcript
  if (transcript?.segments?.length) {
    for (const seg of transcript.segments) {
      if (!seg?.text) continue
      segments.push({
        start: Number.isFinite(Number(seg.start)) ? Number(seg.start) : null,
        end: Number.isFinite(Number(seg.end)) ? Number(seg.end) : null,
        text: String(seg.text).slice(0, 200),
      })
      if (segments.length >= maxSegments) break
    }
  }
  if (!segments.length) {
    const text = String(item.clip?.text || item.body || '').trim()
    const chunks = text.split(/(?<=[。！？!?；;\n])/).map(part => part.trim()).filter(Boolean).slice(0, maxSegments)
    for (const chunk of chunks) segments.push({ start: null, end: null, text: chunk.slice(0, 200) })
  }
  return {
    id: item.id,
    title: item.title || '',
    kind: item.kind || '',
    platform: item.clip?.platform || '',
    segments,
  }
}

export function draftPrompt(post, materials) {
  const system = '你是中文内容编辑。把多条素材里的事实、观点和金句重新组织成一篇能直接开写的初稿，并标注每段引用了哪条素材的哪个时间段。只返回 JSON。'
  const user = `<task>围绕一个中心主题，写一篇 800–1200 字的初稿，口语化演讲稿风格，一段一个意思。</task>
<subject>${post.title && !/^未命名/.test(post.title) ? post.title : '自己提炼一个中心主题'}</subject>
<materials>${JSON.stringify(materials.map((material, index) => ({
    m: index + 1,
    title: material.title,
    kind: material.kind,
    segments: material.segments.map(seg => ({ t: seg.start === null ? null : Math.round(seg.start), text: seg.text })),
  })))}</materials>
输出 JSON：{"title":"可选的新标题","blocks":[{"text":"一段正文","quotes":[{"text":"正文里引用素材原话的精确片段","source":{"m":1,"from":23,"to":31}}]}]}
规则：
- blocks 5–10 段，合计 800–1200 字；不要小标题、不要列表符号
- quotes 是可选的，只标真正引用/转述素材原话的**短句**：必须是 text 的连续子串，
  20–60 字，一段最多 1 处，全文 3–6 处、最多不超过 8 处
- 不要整段引用；纯观点归纳、自己的判断、过渡句、总结都不标
- source 只能引用上面给出的素材编号和秒数；拿不准就不标
- 不要编造素材里没有的事实、数字、人名；可以组织、衔接、下判断
- 中文输出，不要解释`
  return { system, user }
}

/** 把模型返回的 blocks 拼成正文，并换算成字符区间形式的引用。 */
export function composeDraft(parsed, materials) {
  const blocks = Array.isArray(parsed?.blocks) ? parsed.blocks : []
  const text = blocks.map(block => String(block?.text ?? '').trim()).filter(Boolean).join('\n\n')
  const citations = []
  let offset = 0
  for (const block of blocks) {
    const body = String(block?.text ?? '').trim()
    if (!body) continue
    const quotes = Array.isArray(block?.quotes) ? block.quotes : []
    for (const quote of quotes.slice(0, 2)) {
      const snippet = String(quote?.text ?? '').trim()
      if (snippet.length < 6 || snippet.length > 120) continue
      // 只接受段落的连续子串，且不超过段落一半，避免整段糊成高亮
      const index = body.indexOf(snippet)
      if (index < 0) continue
      if (snippet.length > 80) continue
      if (snippet.length >= body.length * 0.9) continue
      const source = quote?.source
      const material = source ? materials[Number(source.m) - 1] : null
      const from = Number(source?.from)
      const to = Number(source?.to)
      if (!material || !Number.isFinite(from) || !Number.isFinite(to) || to < from) continue
      const start = offset + index
      const end = start + snippet.length
      if (citations.some(range => range.start < end && range.end > start)) continue
      const hit = material.segments.filter(seg => seg.start !== null && seg.end !== null && seg.end > from && seg.start < to)
      citations.push({
        start,
        end,
        inspirationId: material.id,
        segmentStart: from,
        segmentEnd: to,
        segmentText: hit.map(seg => seg.text).join('').slice(0, 240),
      })
    }
    offset += body.length + 2
  }
  return {
    title: typeof parsed?.title === 'string' ? parsed.title.slice(0, 80) : '',
    text,
    citations,
  }
}

/**
 * 正文被编辑后，把引用区间挪到新位置。
 * 前缀之外的区间整体位移；跨过编辑点的区间保留起点、按增删伸缩。
 */
export function rebaseRanges(prev, next, ranges) {
  if (prev === next || !ranges?.length) return ranges ?? []
  let prefix = 0
  while (prefix < prev.length && prefix < next.length && prev[prefix] === next[prefix]) prefix += 1
  let suffix = 0
  while (suffix < prev.length - prefix && suffix < next.length - prefix && prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix += 1
  const tail = prev.length - suffix
  const delta = next.length - prev.length
  return ranges
    .map(range => {
      if (range.end <= prefix) return range
      if (range.start >= tail) return { ...range, start: range.start + delta, end: range.end + delta }
      const start = Math.min(range.start, prefix)
      const end = Math.max(start + 1, Math.min(next.length, range.end + delta))
      return { ...range, start, end }
    })
    .filter(range => range.end > range.start && range.start < next.length)
}
