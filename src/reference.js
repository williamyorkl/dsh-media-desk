// 参考素材：把当前稿子和同项目素材做匹配，交给模型挑「这一句能用在哪里」。
// 本地只做粗排（把候选压到几十条），最终取舍由模型判断。
/** 当前稿子的文本：优先成稿正文，其次 AI 草稿、脚本文本、正文。 */
export function draftOf(item) {
  const production = item.production ?? {}
  for (const value of [production.article, production.aiArticle, item.script, item.clip?.text, item.body]) {
    if (typeof value === 'string' && value.trim().length >= 12) return value.trim()
  }
  return ''
}

/** 素材的可引用片段：有逐字稿用逐字稿（带时间戳），否则按句切。 */
export function segmentsOf(material, limit = 60) {
  const transcript = material.clip?.transcript
  if (transcript?.segments?.length) {
    const rows = []
    for (const seg of transcript.segments) {
      if (!seg?.text) continue
      rows.push({ start: Number.isFinite(seg.start) ? seg.start : null, end: Number.isFinite(seg.end) ? seg.end : null, text: String(seg.text).slice(0, 220) })
      if (rows.length >= limit) break
    }
    return rows
  }
  const text = String(material.clip?.ocr?.text || material.clip?.text || material.body || '').trim()
  if (!text) return []
  return splitSentences(text).slice(0, limit).map(chunk => ({ start: null, end: null, text: chunk }))
}

export function splitSentences(text, max = 180) {
  const parts = String(text).split(/(?<=[。！？!?；;\n])|(?<=[.]\s)/).map(part => part.trim()).filter(Boolean)
  const out = []
  for (const part of parts) {
    if (part.length <= max) {
      if (part.length >= 8) out.push(part)
      continue
    }
    for (let i = 0; i < part.length; i += max) {
      const chunk = part.slice(i, i + max)
      if (chunk.length >= 8) out.push(chunk)
    }
  }
  return out
}

/** 中文字二元组 + 英文长词，用来做粗略相似度。 */
export function grams(text) {
  const clean = String(text).toLowerCase().replace(/[^\p{Script=Han}a-z0-9]+/gu, ' ').trim()
  const set = new Set()
  for (const run of clean.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i += 1) set.add(run.slice(i, i + 2))
  }
  for (const word of clean.split(/\s+/)) {
    if (word.length >= 3 && !/\p{Script=Han}/u.test(word)) set.add(word)
  }
  return set
}

export function scoreAgainst(draftGrams, text) {
  if (!draftGrams.size) return 0
  const own = grams(text)
  if (!own.size) return 0
  let hit = 0
  for (const gram of own) if (draftGrams.has(gram)) hit += 1
  return hit / Math.sqrt(own.size)
}

/**
 * 粗排候选：每份素材取最相关的若干段，按分数取前 total 条，编号给模型引用。
 * @returns {Array<{n:number,start:number|null,end:number|null,text:string,score:number,itemId:string,title:string}>}
 */
export function pickCandidates(draft, materials, { perMaterial = 8, total = 36 } = {}) {
  const draftGrams = grams(draft)
  const picked = []
  for (const material of materials) {
    const rows = segmentsOf(material)
      .map(seg => ({ ...seg, score: Number(scoreAgainst(draftGrams, seg.text).toFixed(4)) }))
      .filter(seg => seg.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, perMaterial)
    for (const row of rows) {
      picked.push({ ...row, itemId: material.id, title: material.title || '' })
    }
  }
  return picked
    .sort((a, b) => b.score - a.score)
    .slice(0, total)
    .map((row, index) => ({ ...row, n: index + 1 }))
}

export function referencePrompts(draft, candidates) {
  const system = '你在帮一个内容创作者写稿：从项目素材里挑出能直接支撑当前稿子的原句。只返回 JSON，不要解释。'
  const user = `<draft>${draft.slice(0, 4000)}</draft>
<candidates>${JSON.stringify(candidates.map(row => ({
    n: row.n,
    title: row.title,
    ...(row.start !== null ? { time: `${Math.floor(row.start / 60)}:${String(Math.round(row.start % 60)).padStart(2, '0')}` } : {}),
    text: row.text,
  })))}</candidates>
返回 {"quotes":[{"n":候选编号,"why":"这句话能怎么支撑稿子，40 字内"}]}
规则：
- 只挑 3 到 8 条，宁缺毋滥；只填 <candidates> 里真实存在的编号
- 优先挑能当作证据、例子、反例、具体数据的句子；空话不要
- 按对稿子的帮助从大到小排；一条都挑不出来就返回 {"quotes":[]}`
  return { system, user }
}

/** 把模型选的编号还原成素材分组。 */
export function normalizeQuotes(parsed, candidates) {
  const byN = new Map(candidates.map(row => [row.n, row]))
  const groups = new Map()
  for (const quote of Array.isArray(parsed?.quotes) ? parsed.quotes : []) {
    const picked = byN.get(Number(quote?.n))
    if (!picked) continue
    const group = groups.get(picked.itemId) ?? { itemId: picked.itemId, title: picked.title, quotes: [] }
    group.quotes.push({
      start: picked.start,
      end: picked.end,
      text: picked.text,
      why: String(quote?.why || '').slice(0, 80),
    })
    groups.set(picked.itemId, group)
  }
  return [...groups.values()]
}
