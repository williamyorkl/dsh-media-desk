// 生成初稿：把关联的灵感压成素材摘要，让模型写成一篇带出处的初稿。
// 出处用「素材编号 + 秒数区间」表达，服务端负责换算成正文里的字符区间。

/**
 * 自定义标签 + 平台话题，给提示词用的人话标签。
 * @param {object} item - 灵感。
 * @param {object} [state] - 用来把 customTags 的 id 换成名字。
 * @returns {string[]} 去重后的标签。
 */
export function tagNamesOf(item, state = null) {
  const custom = (item.customTags ?? [])
    .map(id => (state?.customTags ?? []).find(tag => tag.id === id)?.name)
    .filter(Boolean)
  const social = Array.isArray(item.clip?.socialTags) ? item.clip.socialTags : []
  return [...new Set([...custom, ...social])].slice(0, 12)
}

/**
 * 拆解里对写作最有用的部分：核心结论、观点、知识点、可做选题。
 * 初稿要拿它定角度、补事实，所以不做过度截断：观点连同「为什么吸引人」一起给。
 * @param {object|null} insight - 思维拆解。
 * @returns {{core: string, viewpoints: object[], knowledge: object[], ideas: object[]}|null}
 */
function insightBrief(insight) {
  if (!insight) return null
  const brief = {
    core: String(insight.core || '').slice(0, 800),
    viewpoints: (insight.viewpoints ?? []).slice(0, 10).map(row => ({ point: String(row.point || '').slice(0, 240), why: String(row.why || '').slice(0, 400) })),
    knowledge: (insight.knowledge ?? []).slice(0, 12).map(row => ({ title: String(row.title || '').slice(0, 120), detail: String(row.detail || '').slice(0, 400) })),
    ideas: (insight.ideas ?? []).slice(0, 10).map(row => ({ title: String(row.title || '').slice(0, 120), hook: String(row.hook || '').slice(0, 200) })),
  }
  return brief.core || brief.viewpoints.length || brief.knowledge.length || brief.ideas.length ? brief : null
}

/** 文章类素材：正文有时只存在 blocks 里，没同步到 clip.text。 */
function articleTextOf(clip) {
  const blocks = clip?.article?.blocks
  if (!Array.isArray(blocks) || !blocks.length) return ''
  return blocks
    .filter(block => (block?.type ?? block?.kind) === 'text' && block?.text)
    .map(block => String(block.text).trim())
    .filter(Boolean)
    .join('\n')
}

/**
 * 一条素材的完整摘要：逐字稿（可引用）+ 原话 / 原帖 / 图片文字 + 拆解。
 * @param {object} item - 灵感。
 * @param {number} [maxSegments] - 逐字稿最多几段。
 * @param {string[]|null} [tags] - 已经解析好的标签；不传就用平台话题。
 * @param {{body?: number, clip?: number, ocr?: number, segment?: number}} [limits] - 各类材料的截断上限（字数）。
 * @returns {object} 摘要。
 */
export function digestOf(item, maxSegments = 30, tags = null, limits = {}) {
  const cap = {
    body: limits.body ?? 1200,
    clip: limits.clip ?? 1600,
    ocr: limits.ocr ?? 2000,
    segment: limits.segment ?? 200,
  }
  const segments = []
  const transcript = item.clip?.transcript
  if (transcript?.segments?.length) {
    for (const seg of transcript.segments) {
      if (!seg?.text) continue
      segments.push({
        start: Number.isFinite(Number(seg.start)) ? Number(seg.start) : null,
        end: Number.isFinite(Number(seg.end)) ? Number(seg.end) : null,
        text: String(seg.text).slice(0, cap.segment),
      })
      if (segments.length >= maxSegments) break
    }
  }
  if (!segments.length) {
    const text = String(item.clip?.ocr?.text || item.clip?.text || item.body || '').trim()
    const chunks = text.split(/(?<=[。！？!?；;\n])/).map(part => part.trim()).filter(Boolean).slice(0, maxSegments)
    for (const chunk of chunks) segments.push({ start: null, end: null, text: chunk.slice(0, cap.segment) })
  }
  const clip = item.clip ?? {}
  const body = String(item.body || '').trim()
  const clipText = String(clip.text || '').trim() || articleTextOf(clip)
  const ocr = String(clip.ocr?.text || '').trim()
  return {
    id: item.id,
    title: item.title || '',
    kind: item.kind || '',
    platform: clip.platform || '',
    tags: Array.isArray(tags) ? tags : tagNamesOf(item),
    // 作者自己写的原话、原帖正文、图片里识别出的文字：都是生成时要读懂的一手材料
    body: body.slice(0, cap.body),
    clipText: clipText && clipText !== body ? clipText.slice(0, cap.clip) : '',
    ocr: ocr.slice(0, cap.ocr),
    insight: insightBrief(item.insight),
    segments,
  }
}

/**
 * 把一条素材的全部材料压成一段文字，给对话和策划案当上下文。
 * @param {object} item - 灵感。
 * @param {{limit?: number, maxSegments?: number, tags?: string[]|null}} [options] - 截断长度等。
 * @returns {string} 人话摘要，最多 limit 字。
 */
export function digestText(item, { limit = 1400, maxSegments = 60, tags = null } = {}) {
  const digest = digestOf(item, maxSegments, tags)
  const parts = []
  if (digest.body) parts.push(`原话：${digest.body}`)
  if (digest.clipText) parts.push(`原帖：${digest.clipText}`)
  if (digest.ocr) parts.push(`图片文字：${digest.ocr}`)
  if (digest.segments.length) parts.push(`逐字稿：${digest.segments.map(seg => seg.text).join(' ').slice(0, 1200)}`)
  const insight = digest.insight
  if (insight) {
    if (insight.core) parts.push(`拆解：${insight.core}`)
    if (insight.viewpoints.length) parts.push(`观点：${insight.viewpoints.map(row => row.point).join('；')}`)
    if (insight.knowledge.length) parts.push(`知识点：${insight.knowledge.map(row => row.title).join('；')}`)
    if (insight.ideas.length) parts.push(`可做选题：${insight.ideas.map(row => row.title).join('；')}`)
  }
  return parts.join('\n').slice(0, limit)
}

/**
 * 这次初稿到底用了哪些材料：给界面一个可核对的凭据。
 * @param {object[]} materials - digestOf 出来的素材。
 * @param {{promptChars?: number, model?: string, provider?: string, modelId?: string, effort?: string, at?: string}} [meta] - 请求信息。
 * @returns {{at: string, model: string, promptChars: number, refs: object[]}} 生成依据。
 */
export function draftSourcesOf(materials, { promptChars = 0, model = '', provider = '', modelId = '', effort = '', at = new Date().toISOString() } = {}) {
  return {
    at,
    model,
    ...(provider ? { provider } : {}),
    ...(modelId ? { modelId } : {}),
    ...(effort ? { effort } : {}),
    promptChars,
    refs: materials.map(material => ({
      id: material.id,
      title: String(material.title || '').slice(0, 40),
      transcript: (material.segments ?? []).filter(seg => seg.start !== null && seg.start !== undefined).length,
      textSegments: (material.segments ?? []).filter(seg => seg.start === null || seg.start === undefined).length,
      ocr: String(material.ocr || '').length,
      clipText: String(material.clipText || '').length,
      body: String(material.body || '').length,
      tags: (material.tags ?? []).length,
      insight: material.insight
        ? {
            viewpoints: material.insight.viewpoints.length,
            knowledge: material.insight.knowledge.length,
            ideas: material.insight.ideas.length,
          }
        : null,
    })),
  }
}

export function draftPrompt(post, materials, channelContext = '') {
  const system = '你是中文内容编辑与导演编剧。严格遵循频道人设（若有），把多条素材里的事实、观点和金句重新组织成一篇能直接开写的初稿，并标注每段引用了哪条素材的哪个时间段。只返回 JSON。'
  const thesis = String(post?.thesis ?? '').trim().slice(0, 2000)
  const user = `${channelContext ? `${channelContext}\n\n` : ''}<task>围绕一个中心主题，写一篇 800–1200 字的初稿，口语化演讲稿风格，一段一个意思。${channelContext ? '严格对齐 <channel_persona> 的定位、选材边界与节奏，不要引入违背频道定位或无画面载体的段落。' : ''}</task>
<subject>${post.title && !/^未命名/.test(post.title) ? post.title : '自己提炼一个中心主题'}</subject>
${thesis ? `<author_thesis>${thesis}</author_thesis>\n` : ''}<materials>${JSON.stringify(materials.map((material, index) => ({
    m: index + 1,
    title: material.title,
    kind: material.kind,
    tags: material.tags?.length ? material.tags : undefined,
    body: material.body || undefined,
    clipText: material.clipText || undefined,
    ocr: material.ocr || undefined,
    insight: material.insight || undefined,
    segments: material.segments.map(seg => ({ t: seg.start === null ? null : Math.round(seg.start), text: seg.text })),
  })))}</materials>
输出 JSON：{"title":"可选的新标题","blocks":[{"text":"一段正文","quotes":[{"text":"正文里引用素材原话的精确片段","source":{"m":1,"from":23,"to":31}}]}]}
规则：
- 每条素材里：segments 是逐字稿（带秒数，quotes 只能引这里）；body 是作者自己写的原话；clipText 是原帖正文/文章全文；ocr 是图片里识别出的全部文字；insight 是已经拆解过的核心结论、观点（含「为什么这个观点吸引人」的 why）、知识点和可做选题
- 把这些放在一起读懂：用 insight.core 定全篇中心，用 insight.viewpoints[].why 沿用原帖的钩子，用 ocr / clipText / body 补事实、细节和例子，用 segments 引原话；不要只挑其中一类
- 如果给了 <author_thesis>，全篇必须围绕作者自己写下的核心命题展开：取舍材料、组织段落都以它为准，不要写成素材综述，也不要把作者的观点改成泛泛而谈
- 材料给的是全文，可能是几千字的文章或几十段逐字稿：先读完再动笔，不要只取开头，也不要把没读到的内容编出来
- blocks 5–10 段，合计 800–1200 字；不要小标题、不要列表符号
- quotes 是可选的，只标真正引用/转述素材原话的**短句**：必须从 text 里逐字复制
  （标点、空格都要和 text 一致），20–60 字，一段最多 1 处，全文 3–6 处、最多 8 处
- 示例：{"text":"…中世纪已经结束了几百年。这提示我们…","quotes":[{"text":"中世纪已经结束了几百年","source":{"m":1,"from":23,"to":31}}]}
- 不要整段引用；纯观点归纳、自己的判断、过渡句、总结都不标
- source 只能引用上面给出的素材编号和秒数；拿不准就不标
- 不要编造素材里没有的事实、数字、人名；可以组织、衔接、下判断
- 中文输出，不要解释`
  return { system, user }
}

/**
 * 模型没按 JSON 回话时的补救提示词：把它已经写出来的内容整理成初稿结构。
 * 只整理格式，不另写内容——原稿已经花过一次钱了。
 * @param {string} raw - 模型上一次的原始输出。
 * @returns {{system: string, user: string}} 提示词。
 */
export function draftRepairPrompt(raw) {
  const system = '你是 JSON 修复器。把用户给出的初稿内容整理成严格 JSON，只输出一个 JSON 对象：不要解释、不要 Markdown、不要代码块。'
  const user = `<schema>{"title":"可选的新标题","blocks":[{"text":"一段正文","quotes":[{"text":"正文里引用素材原话的精确片段","source":{"m":1,"from":23,"to":31}}]}]}</schema>
规则：
- 把 <raw> 里的正文按原来的段落顺序放进 blocks[].text，一段一块；不要重写、不要删减、不要补写
- quotes 只保留 <raw> 里明确标出来的引用和出处；拿不准就留空数组
- title 只有 <raw> 里明确给出时才填，否则不要这个字段
<raw>${String(raw ?? '').slice(0, 12000)}</raw>`
  return { system, user }
}

const PUNCT = /[\s\u3000“”"'‘’'`，,。.、；;：:！!？?（）()【】\[\]…—–\-·《》<>]/u

/** 去掉标点和空白，返回压缩后的字符串和到原文本的映射。 */
function plainOf(text) {
  let plain = ''
  const map = []
  for (let i = 0; i < String(text).length; i += 1) {
    const ch = String(text)[i]
    if (PUNCT.test(ch)) continue
    plain += ch.toLowerCase()
    map.push(i)
  }
  return { plain, map }
}

/** 在段落里定位引用句：先精确匹配，再忽略标点/空格匹配。 */
export function locateQuote(body, snippet) {
  const text = String(body ?? '')
  const quote = String(snippet ?? '').trim()
  if (!text || !quote) return null
  const exact = text.indexOf(quote)
  if (exact >= 0) return { start: exact, end: exact + quote.length }
  const haystack = plainOf(text)
  const needle = plainOf(quote)
  if (!needle.plain) return null
  const index = haystack.plain.indexOf(needle.plain)
  if (index < 0) return null
  return { start: haystack.map[index], end: haystack.map[index + needle.plain.length - 1] + 1 }
}

function sentenceRanges(body) {
  const ranges = []
  let start = 0
  for (let i = 0; i < body.length; i += 1) {
    if ('。！？!?；;\n'.includes(body[i])) {
      ranges.push({ start, end: i + 1 })
      start = i + 1
    }
  }
  if (start < body.length) ranges.push({ start, end: body.length })
  return ranges
    .map(range => ({ ...range, text: body.slice(range.start, range.end).trim() }))
    .filter(range => range.text.length >= 6 && range.text.length <= 120)
}

function gramsOf(text) {
  const clean = String(text).replace(/[^\p{Script=Han}a-z0-9]+/gu, '')
  const set = new Set()
  for (const run of clean.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i += 1) set.add(run.slice(i, i + 2))
  }
  return set
}

/** 兜底：段落只给了 source、没给引用句时，挑和素材原文最像的一句。 */
export function bestSentenceFor(body, sourceText) {
  const target = gramsOf(sourceText)
  if (!target.size) return null
  let best = null
  for (const range of sentenceRanges(body)) {
    const own = gramsOf(range.text)
    if (!own.size) continue
    let hit = 0
    for (const gram of own) if (target.has(gram)) hit += 1
    const score = hit / Math.sqrt(own.size)
    if (!best || score > best.score) best = { ...range, score }
  }
  return best && best.score >= 0.22 ? best : null
}

/** 把模型返回的 blocks 拼成正文，并换算成字符区间形式的引用。 */
export function composeDraft(parsed, materials) {
  const blocks = Array.isArray(parsed?.blocks) ? parsed.blocks : []
  const text = blocks.map(block => String(block?.text ?? '').trim()).filter(Boolean).join('\n\n')
  const citations = []
  const stats = { blocks: 0, quotesSeen: 0, quotesUsed: 0, missing: 0, tooLong: 0, noSource: 0, fallback: 0 }
  let offset = 0
  for (const block of blocks) {
    const body = String(block?.text ?? '').trim()
    if (!body) continue
    stats.blocks += 1
    const quotes = Array.isArray(block?.quotes) ? block.quotes : []
    stats.quotesSeen += quotes.length
    let used = 0

    const add = (range, source, material) => {
      const start = offset + range.start
      const end = offset + range.end
      if (citations.some(row => row.start < end && row.end > start)) return
      const from = Number(source?.from)
      const to = Number(source?.to)
      const hit = material.segments.filter(seg => seg.start !== null && seg.end !== null && seg.end > from && seg.start < to)
      citations.push({
        start,
        end,
        inspirationId: material.id,
        segmentStart: from,
        segmentEnd: to,
        segmentText: hit.map(seg => seg.text).join('').slice(0, 240),
      })
      used += 1
    }

    for (const quote of quotes.slice(0, 2)) {
      const snippet = String(quote?.text ?? '').trim()
      if (snippet.length > 80) {
        stats.tooLong += 1
        continue
      }
      const located = locateQuote(body, snippet)
      if (!located) {
        stats.missing += 1
        continue
      }
      if (located.end - located.start >= Math.max(6, body.length * 0.9)) {
        stats.tooLong += 1
        continue
      }
      const source = quote?.source
      const material = source ? materials[Number(source.m) - 1] : null
      if (!material || !Number.isFinite(Number(source?.from)) || !Number.isFinite(Number(source?.to))) {
        stats.noSource += 1
        continue
      }
      add(located, source, material)
    }

    // 兜底：整段给了 source 但没给（可定位的）引用句
    if (!used && block?.source) {
      const source = block.source
      const material = materials[Number(source.m) - 1]
      if (material) {
        const from = Number(source.from)
        const to = Number(source.to)
        const original = material.segments
          .filter(seg => seg.start !== null && seg.end !== null && seg.end > from && seg.start < to)
          .map(seg => seg.text)
          .join('')
        const sentence = original ? bestSentenceFor(body, original) : null
        if (sentence) {
          add(sentence, source, material)
          stats.fallback += 1
        }
      }
    }
    offset += body.length + 2
  }
  stats.quotesUsed = citations.length
  return {
    title: typeof parsed?.title === 'string' ? parsed.title.slice(0, 80) : '',
    text,
    citations,
    stats,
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

/** 给定一句草稿文字，在这条素材的片段里找最匹配的一句。 */
export function bestSegmentFor(quote, segments) {
  const target = gramsOf(quote)
  if (!target.size) return null
  let best = null
  for (const seg of segments ?? []) {
    const text = String(seg?.text ?? '')
    if (!text) continue
    const own = gramsOf(text)
    if (!own.size) continue
    let hit = 0
    for (const gram of own) if (target.has(gram)) hit += 1
    const score = hit / Math.sqrt(own.size)
    if (!best || score > best.score) best = { ...seg, score }
  }
  return best && best.score >= 0.2 ? best : null
}

/** 找出选区所在的自然段边界（按空行/换行切）。 */
export function paragraphBounds(text, start, end) {
  const body = String(text ?? '')
  const from = Math.max(0, Math.min(Number(start) || 0, body.length))
  const to = Math.max(from, Math.min(Number(end) || 0, body.length))
  let pStart = body.lastIndexOf('\n', from - 1)
  pStart = pStart === -1 ? 0 : pStart + 1
  let pEnd = body.indexOf('\n', to)
  pEnd = pEnd === -1 ? body.length : pEnd
  return { start: pStart, end: pEnd, text: body.slice(pStart, pEnd) }
}

/** 段落级重写：把改写建议揉进整段，保证篇幅完整、衔接流畅并贴合频道人设。 */
export function applyRewritePrompt({ paragraph, selected, replacement, prev = '', next = '', channelContext = '' }) {
  const system = '你是中文写作编辑。把改写建议自然融入所在的段落并对齐频道定位，重写整段。只返回 JSON。'
  const user = `${channelContext ? `${channelContext}\n\n` : ''}<paragraph>${paragraph}</paragraph>
<selected>${selected}</selected>
<replacement>${replacement}</replacement>
<prev>${prev}</prev>
<next>${next}</next>
要求：
- 以段落为单位重写：把 replacement 的意思融进去，不要原样粘贴在句子里
- 贴合 <channel_persona>（若有）和上下文叙述人称；如果 replacement 明确要求删减冗余举例或替换为电影意象，坚决执行，不要硬留旧例
- 保证这一段读起来完整：有起句、有落点，句与句衔接自然，承接 <prev> 并引出 <next>
- 不要加入无依据的具体数字或虚构事实
- 只返回 {"paragraph":"重写后的整段"}`
  return { system, user }
}

export function normalizeParagraph(parsed) {
  return String(parsed?.paragraph ?? '').replace(/^\n+|\n+$/g, '').trim()
}

/** 按空行/换行切出自然段及其区间。 */
export function paragraphList(text) {
  const body = String(text ?? '')
  const list = []
  let start = 0
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] !== '\n') continue
    const chunk = body.slice(start, i)
    if (chunk.trim()) list.push({ start, end: i, text: chunk })
    start = i + 1
  }
  if (start < body.length) {
    const chunk = body.slice(start)
    if (chunk.trim()) list.push({ start, end: body.length, text: chunk })
  }
  return list
}

/** 没有选区时，找和改写文本最相近的段落作为替换目标。 */
export function bestParagraphFor(text, target) {
  const wanted = gramsOf(target)
  if (!wanted.size) return null
  let best = null
  for (const paragraph of paragraphList(text)) {
    const own = gramsOf(paragraph.text)
    if (!own.size) continue
    let hit = 0
    for (const gram of own) if (wanted.has(gram)) hit += 1
    const score = hit / Math.sqrt(own.size)
    if (!best || score > best.score) best = { ...paragraph, score }
  }
  return best && best.score >= 0.18 ? best : null
}

/** 应用段落改写：替换区间、重定位引用与已有 AI 标记、追加这次讨论的标记。 */
export function applyParagraphRewrite({ draft, citations = [], aiMarks = [], start, end, paragraph, at, question = '', answer = '', sectionId = null, threadId = null }) {
  const next = String(draft ?? '').slice(0, start) + paragraph + String(draft ?? '').slice(end)
  const applied = String(paragraph ?? '')
  return {
    draft: next,
    citations: rebaseRanges(String(draft ?? ''), next, citations),
    aiMarks: [
      ...rebaseRanges(String(draft ?? ''), next, aiMarks),
      {
        start,
        end: start + applied.length,
        at,
        question: String(question || '').slice(0, 200),
        answer: String(answer || '').slice(0, 400),
        // 这段身份（改写前）和这次讨论：点标记要能回到那次对话
        ...(sectionId ? { sectionId } : {}),
        ...(threadId ? { threadId } : {}),
        // 改写后的段落开头：整篇重写过、区间对不上段落时，按它重新找这一段
        ...(applied ? { paragraph: applied.slice(0, 80) } : {}),
      },
    ],
  }
}

/**
 * 一条 AI 标记落在当前草稿的哪一段。
 * 标记的区间优先；整篇重写过、区间已经对不上段落时，按改写后那段话的开头重新找。
 * @param {string} text - 整篇草稿。
 * @param {{start?: number, end?: number, paragraph?: string}} mark - AI 标记。
 * @returns {{id: string, index: number, start: number, end: number, quote: string}} 节信息；index 从 1 开始，对不上段落时为 0。
 */
export function sectionForMark(text, mark) {
  const body = String(text ?? '')
  const start = Math.max(0, Number(mark?.start) || 0)
  const end = Math.max(start, Number.isFinite(Number(mark?.end)) ? Number(mark.end) : start)
  const own = sectionOf(body, start, end)
  if (own.index > 0) return own
  const found = locateQuote(body, mark?.paragraph)
  return found ? sectionOf(body, found.start, found.end) : own
}

/**
 * 「关联的灵感」里还能加进来的素材：所有还没关联的灵感。
 * 本项目的排前面（列表要贴着这篇稿子），同一组里新加的在前。
 * 不按有没有逐字稿筛：文字灵感/截图也能当素材，生成时 digestOf 会退回正文。
 * @param {object[]} items - 全部灵感。
 * @param {string} projectId - 这篇稿子所在的项目。
 * @param {string[]} [linkedIds] - 已经关联的灵感 id。
 * @returns {object[]} 可以加的灵感。
 */
export function candidateMaterials(items, projectId, linkedIds = []) {
  const linked = new Set(linkedIds)
  return (Array.isArray(items) ? items : [])
    .filter(row => row && row.id && !linked.has(row.id))
    .map((row, index) => ({ row, index, own: (row.projectIds ?? []).includes(projectId) }))
    .sort((a, b) => Number(b.own) - Number(a.own)
      || String(b.row.createdAt ?? '').localeCompare(String(a.row.createdAt ?? ''))
      || a.index - b.index)
    .map(entry => entry.row)
}

/**
 * 客户端存回来的 AI 标记：区间和这次讨论的线索都要留下。
 * 整篇保存会把标记原样写回，少留一个字段，点标记就找不到原来的会话了。
 * @param {object[]} marks - 客户端传来的标记。
 * @returns {object[]} 可以落库的标记。
 */
export function normalizeMarks(marks) {
  return (Array.isArray(marks) ? marks : []).slice(0, 200).map(row => ({
    start: Math.max(0, Math.round(Number(row?.start) || 0)),
    end: Math.max(0, Math.round(Number(row?.end) || 0)),
    at: String(row?.at || new Date().toISOString()),
    question: String(row?.question || '').slice(0, 200),
    answer: String(row?.answer || '').slice(0, 400),
    ...(row?.sectionId ? { sectionId: String(row.sectionId).slice(0, 40) } : {}),
    ...(row?.threadId ? { threadId: String(row.threadId).slice(0, 48) } : {}),
    ...(row?.paragraph ? { paragraph: String(row.paragraph).slice(0, 80) } : {}),
  })).filter(row => row.end > row.start)
}

/**
 * 段落指纹：同一段文字算出同一个 id，作者把这段改写掉之后自然变成新的一段。
 * @param {string} text - 段落正文。
 * @returns {string} 形如 sec_1a2b3c4d 的节 id。
 */
export function sectionIdOf(text) {
  const body = String(text ?? '').replace(/\s+/g, ' ').trim()
  let hash = 0x811c9dc5
  for (let i = 0; i < body.length; i += 1) {
    hash ^= body.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `sec_${hash.toString(36).slice(0, 8)}`
}

/**
 * 草稿里某一段的「节」：讨论按它归组，记录上带着同一个 sectionId。
 * 传进来的区间会扩到所在的自然段，跟「应用改写」替换的区间一致。
 * @param {string} text - 整篇草稿。
 * @param {number} start - 选中的起点。
 * @param {number} [end] - 选中的终点。
 * @returns {{id: string, index: number, start: number, end: number, quote: string}} 节信息；index 从 1 开始，找不到段落时为 0。
 */
export function sectionOf(text, start, end) {
  const body = String(text ?? '')
  const from = Math.max(0, Math.min(Number(start) || 0, body.length))
  const bounds = paragraphBounds(body, from, Number.isFinite(Number(end)) ? Number(end) : from)
  const found = paragraphList(body).findIndex(row => row.start === bounds.start && row.end === bounds.end)
  const clean = String(bounds.text ?? '').trim()
  return {
    id: sectionIdOf(clean),
    index: found < 0 ? 0 : found + 1,
    start: bounds.start,
    end: bounds.end,
    quote: clean.length > 48 ? `${clean.slice(0, 48)}…` : clean,
  }
}

/**
 * 整篇重写：正文和引用换成新的一版，锚在旧正文上的记录一起清掉。
 * AI 标记、标注、分节讨论存的都是旧正文的字符区间，整篇换过之后它们只会指向
 * 已经不存在（或者完全错位）的段落——留着就是「覆盖了但没真覆盖」。
 * @param {object} post - 帖子（只看标题，用来判断要不要换成模型给的新标题）。
 * @param {{text: string, citations?: object[], stats?: object, title?: string}} composed - composeDraft 的结果。
 * @param {{at?: string, model?: string}} [meta] - 落库时间和模型。
 * @returns {object} 要合并进帖子的字段。
 */
export function overwriteDraft(post, composed, { at, model } = {}) {
  const now = at || new Date().toISOString()
  const next = {
    draft: String(composed?.text ?? ''),
    citations: Array.isArray(composed?.citations) ? composed.citations : [],
    draftStats: composed?.stats ?? null,
    draftedAt: now,
    updatedAt: now,
    aiMarks: [],
    annotations: [],
    threads: [],
    chat: [],
  }
  if (model) next.draftModel = model
  if (composed?.title && /^未命名/.test(String(post?.title ?? ''))) next.title = composed.title
  return next
}
