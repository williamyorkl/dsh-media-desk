// 自动关联：把「选中的草稿句子」和某条灵感的逐字稿交给模型，判断能不能引，
// 并按哲学视角说明为什么能关联（只在真的贴切时点名，不硬套）。

/** 给模型看的素材片段：带编号和时间。 */
export function candidateSegments(item, limit = 40) {
  const rows = []
  const transcript = item.clip?.transcript?.segments ?? []
  if (transcript.length) {
    for (const seg of transcript) {
      if (!seg?.text) continue
      rows.push({
        n: rows.length + 1,
        start: Number.isFinite(Number(seg.start)) ? Number(seg.start) : null,
        end: Number.isFinite(Number(seg.end)) ? Number(seg.end) : null,
        text: String(seg.text).slice(0, 220),
      })
      if (rows.length >= limit) break
    }
    return rows
  }
  const text = String(item.clip?.text || item.body || '').trim()
  const chunks = text.split(/(?<=[。！？!?；;\n])/).map(part => part.trim()).filter(part => part.length >= 6).slice(0, limit)
  chunks.forEach((chunk, index) => rows.push({ n: index + 1, start: null, end: null, text: chunk.slice(0, 220) }))
  return rows
}

export function autolinkPrompt(quote, item, segments) {
  const system = '你在帮作者做「引经据典」式的素材关联判断：这段素材到底能不能支撑选中的那句草稿。只返回 JSON。'
  const user = `<selected>${String(quote).slice(0, 400)}</selected>
<material>${JSON.stringify({ title: item.title || '', kind: item.kind || '', segments })}</material>
判断这条素材里有没有一段，和选中的句子在**观点层面**能构成支撑、对照或延伸：
- 看观点结构是否同构，不要只看字面词是否相同
- 通用观点也算：时间、自由、身份、自我、技术与人、欲望、秩序、孤独、意义这类母题，
  哪怕题材不同也能关联
- 需要的话可以用西方哲学的概念来理解，例如：亚里士多德的目的论与德性、卢梭的自然与文明、
  柏拉图洞穴、康德的自律、尼采的重估价值、海德格尔的常人（das Man）、斯多葛的控制二分；
  只有真的贴切才点名，不要为了显得深刻硬套
- 只是词面相似、观点无关，或只是同题材复述，都判为不合适
- 宁缺毋滥：拿不准就返回 null
输出 JSON：
{"match":{"n":片段编号,"why":"为什么能关联，可点名哲学概念或哲学家，70 字内"}}
或 {"match":null}`
  return { system, user }
}

/** 把模型给的编号还原成片段。 */
export function normalizeMatch(parsed, segments) {
  const no = Number(parsed?.match?.n)
  const hit = segments.find(row => row.n === no)
  if (!hit) return null
  return {
    segmentStart: hit.start,
    segmentEnd: hit.end,
    segmentText: hit.text,
    why: String(parsed?.match?.why || '').slice(0, 120),
  }
}
