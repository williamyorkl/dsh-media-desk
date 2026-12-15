// 剪辑执行卡（Chat Card）解析：把一张人写的中文卡片拆成「片段 → 镜头」的结构。
// 这一层不调模型：卡片格式是稳定的（[片段 01｜标题] + - 口播/- 画面/- 字幕音效），
// 拆不准的地方记进 warnings，界面上标出来让人改。
//
// 时间只是估算（按字数 ÷ 语速），等口播音频生成后换成真实时长（marks）。
import { SPEAK_RATE, spokenLength } from './duration.js'
import { assetFor, recordFor, segmentKey, segmentPrompt, slotKey, withKindOverrides } from './segment-visual.js'

/** 卡片里的分隔写法：全角竖线、半角竖线都认。 */
const SEGMENT_HEAD = /^\s*(?:#{1,4}\s*)?[【[]?\s*片段\s*(\d+)\s*[｜|]\s*([^】\]]*?)\s*[】\]]?\s*$/
// 「- 口播：」「口播：」两种写法都认
const FIELD = /^\s*[-*]?\s*(口播|画面|字幕[/／]?音效|字幕|音效)\s*[:：]\s*([\s\S]*)$/
// 行内混排写法：「[画面：...]」或「【画面：...】」后紧跟口播正文
const INLINE_PICTURE = /^\s*[【[]\s*画面\s*[:：]\s*([\s\S]+?)\s*[】\]]\s*$/
// Antigravity 导出的分镜稿：## 第 1 段 · 标题 / ### 第 1 段 · 标题
const MD_SEGMENT_HEAD = /^\s*#{2,4}\s*(?:第\s*(\d+)\s*段|(?:视频)?片段\s*(\d+))\s*(?:[·•・:：\-—|｜]\s*|\s+)?(.*)$/
// Markdown 粗体字段：「- **口播正文**：」「**画面拆分建议**：」
const MD_BOLD_FIELD = /^(\s*)(?:[-*+]\s+)?\*\*([^*]+?)\*\*\s*[:：]\s*(.*)$/

/** 去掉 Markdown 包裹，只留下手机上、稿子里能直接读的文字。 */
function markdownText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
}

/** Antigravity 的口播正文会在句尾带（素材 1 · 原文），那不是要念出口的字。 */
function withoutCitationNotes(value) {
  return String(value ?? '').replace(/[（(]\s*素材\s*\d+[^）)\n]*[）)]/g, '')
}

/** 分镜稿字段名 → parseCard 统一字段。 */
function markdownFieldKey(label) {
  const name = String(label ?? '').replace(/[（(].*$/u, '').replace(/[\s*_]/g, '')
  if (/^口播/.test(name)) return 'voice'
  // 「画面拆分建议」「出镜与画面安排」「出镜与穿插彩蛋分镜」都是画面栏
  if (/画面|分镜|镜头|出镜/.test(name)) return 'picture'
  if (/^字幕/.test(name)) return 'caption'
  if (/^音效/.test(name)) return 'sfx'
  if (/^是否(?:适合)?口播/.test(name)) return 'fit'
  if (/微调句?$/.test(name) || /人设/.test(name)) return 'alt'
  return ''
}

/** 从 Markdown 分镜块的粗体字段里读口播 / 画面。 */
function readMarkdownFields(block) {
  const out = {}
  let current = ''
  for (const line of String(block ?? '').split('\n')) {
    // 段与段之间的分割线不是画面内容
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue
    const bold = MD_BOLD_FIELD.exec(line)
    if (bold) {
      const key = markdownFieldKey(bold[2])
      if (key) {
        current = key
        out[key] = bold[3] ?? ''
        continue
      }
      // 顶格的另一个粗体栏目不是这一栏的正文；缩进的子项才是
      if (!bold[1]) {
        current = ''
        continue
      }
    }
    const plain = FIELD.exec(line)
    if (plain) {
      const key = markdownFieldKey(plain[1].replace(/／/g, '/'))
      if (key) {
        current = key
        out[key] = plain[2] ?? ''
        continue
      }
    }
    if (current && line.trim()) out[current] = `${out[current] ?? ''}\n${line.trim()}`
  }
  return out
}

/** Antigravity 分镜稿的「第 N 段 → 口播正文 / 画面拆分建议」。 */
function parseMarkdownSegments(lines) {
  const heads = []
  lines.forEach((line, index) => {
    const hit = MD_SEGMENT_HEAD.exec(line)
    if (hit) heads.push({ index, no: Number(hit[1] ?? hit[2]) || heads.length + 1, title: (hit[3] ?? '').trim() })
  })
  if (!heads.length) return null
  const segments = heads.map((head, i) => {
    // Antigravity 的导出稿常在最后一段后面继续写「开拍清单 / 速查清单」。
    // 这些是交付附录，不是最后一段的画面，不能混进该段镜头。
    const next = heads[i + 1]?.index ?? lines.length
    let stop = next
    const headLevel = (lines[head.index].match(/^#+/)?.[0]?.length) ?? 3
    for (let j = head.index + 1; j < next; j += 1) {
      const level = (lines[j].match(/^(#{1,6})\s+/)?.[1]?.length) ?? 0
      if (level && level <= headLevel && !MD_SEGMENT_HEAD.test(lines[j])) {
        stop = j
        break
      }
    }
    const block = lines.slice(head.index + 1, stop).join('\n')
    const fields = readMarkdownFields(block)
    const caption = markdownText(fields.caption ?? '').trim()
    const sfx = markdownText(fields.sfx ?? '').trim()
    return {
      no: head.no,
      title: markdownText(head.title).trim() || `第 ${head.no} 段`,
      voice: withoutCitationNotes(markdownText(fields.voice ?? '')).replace(/[ \t]*\n+[ \t]*/g, ' ').replace(/[ \t]+/g, ' ').trim(),
      picture: markdownText(fields.picture ?? '').trim(),
      caption,
      sfx,
      highlights: extractHighlights(caption),
      sfxCues: extractSfxCues(`${caption} ${sfx}`),
    }
  })
  return { index: heads[0].index, segments }
}

/** 导出稿的 H1 可能是《标题》口播视频分镜与素材规划，标题只取书名号里那段。 */
function cardTitleOf(text) {
  const explicit = (text.match(/^\s*#\s*【?剪辑卡】?\s*(.+)$/m) ?? [])[1]?.trim()
  if (explicit) return explicit
  const heading = (text.match(/^\s*#\s+(.+)$/m) ?? [])[1]
  if (!heading) return ''
  return markdownText(heading)
    .replace(/^《([^》]+)》\s*/, '$1')
    .replace(/[：:]\s*(?:口播)?(?:视频)?分(?:镜|镜头)(?:与素材规划|脚本|稿)?\s*$/, '')
    .replace(/\s*(?:口播)?(?:视频)?分(?:镜|镜头)(?:与素材规划|脚本|稿)?\s*$/, '')
    .trim()
}

/** 提取字幕/音效栏里用【...】标出的高亮关键词。 */
export function extractHighlights(text) {
  const out = []
  for (const match of String(text ?? '').matchAll(/【([^】]{1,24})】/g)) {
    const word = match[1].trim()
    if (word && !out.includes(word)) out.push(word)
  }
  return out
}

/** 提取音效提示词（用于自动配对 ChatCut 免费音效库）。 */
export function extractSfxCues(text) {
  const s = String(text ?? '')
  const cues = []
  if (/boom|撞击|重低音|低频冲击/i.test(s)) cues.push('boom')
  if (/whoosh|划过|嗖|转场音/i.test(s)) cues.push('whoosh')
  if (/滴答|时钟|tick/i.test(s)) cues.push('tick')
  if (/鼓点|重鼓|drum/i.test(s)) cues.push('drum')
  if (/打字机|定音|typewriter/i.test(s)) cues.push('typewriter')
  return cues
}

/** 兼容数字秒数（老格式）与结构化语义匹配对象（新格式）。 */
export function pickStartSec(pick) {
  if (pick === null || pick === undefined) return 0
  if (typeof pick === 'object') return Math.max(0, Number(pick.start ?? pick.t ?? 0) || 0)
  return Math.max(0, Number(pick) || 0)
}

/** 把行内「[画面：...] + 正文」格式转成标准片段列表。 */
function parseInlineBlocks(lines) {
  const blocks = []
  let current = null
  for (const line of lines) {
    const hit = INLINE_PICTURE.exec(line)
    if (hit) {
      if (current) blocks.push(current)
      const picture = hit[1].trim()
      const firstTitle = picture.replace(/《([^》]+)》/g, '$1').slice(0, 14)
      current = { no: blocks.length + 1, title: firstTitle || `片段 ${blocks.length + 1}`, picture, voiceLines: [] }
      continue
    }
    if (current) current.voiceLines.push(line)
  }
  if (current) blocks.push(current)
  return blocks
    .map(b => ({
      no: b.no,
      title: b.title,
      voice: b.voiceLines.join('\n').trim(),
      picture: b.picture,
      caption: '',
      sfx: '',
      highlights: [],
      sfxCues: extractSfxCues(b.picture),
    }))
    .filter(b => b.picture || b.voice)
}

/**
 * 把卡片原文拆成全局设定 + 片段。
 * 支持标准「[片段 01｜标题]」格式，也兼容行内「[画面：...] + 口播正文」格式。
 * @param {string} raw - 粘贴进来的卡片原文。
 * @returns {{title: string, global: object, segments: object[], warnings: string[]}} 解析结果。
 */
export function parseCard(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n')
  const warnings = []
  const title = cardTitleOf(text)

  const lines = text.split('\n')
  const heads = []
  lines.forEach((line, index) => {
    const hit = SEGMENT_HEAD.exec(line)
    if (hit) heads.push({ index, no: Number(hit[1]), title: hit[2].trim() })
  })

  let segments = []
  let globalBlock = ''
  if (heads.length) {
    globalBlock = lines.slice(0, heads[0].index).join('\n')
    segments = heads.map((head, i) => {
      const block = lines.slice(head.index + 1, heads[i + 1]?.index ?? lines.length).join('\n')
      const fields = readFields(block)
      const caption = (fields['字幕/音效'] ?? fields.字幕 ?? '').trim()
      const sfx = (fields.音效 ?? '').trim()
      return {
        no: head.no,
        title: head.title,
        voice: (fields.口播 ?? '').trim(),
        picture: (fields.画面 ?? '').trim(),
        caption,
        sfx,
        highlights: extractHighlights(caption),
        sfxCues: extractSfxCues(`${caption} ${sfx}`),
      }
    })
  } else {
    const markdown = parseMarkdownSegments(lines)
    const inline = parseInlineBlocks(lines)
    if (markdown) {
      segments = markdown.segments
      globalBlock = lines.slice(0, markdown.index).join('\n')
    } else if (inline.length) {
      segments = inline
      const firstIdx = lines.findIndex(line => INLINE_PICTURE.test(line))
      globalBlock = firstIdx > 0 ? lines.slice(0, firstIdx).join('\n') : ''
    } else {
      warnings.push('没有找到「[片段 01｜标题]」这样的片段头')
      globalBlock = text
    }
  }

  for (const segment of segments) {
    if (!segment.voice) warnings.push(`片段 ${pad(segment.no)} 没有口播`)
    if (!segment.picture) warnings.push(`片段 ${pad(segment.no)} 没有画面`)
  }

  return { title, global: readGlobal(globalBlock), segments, warnings }
}

/** 全局设定：原样留着，另外抽出画幅、节奏、BGM 分段。 */
function readGlobal(block) {
  const fields = readBullets(block)
  const raw = block.trim()
  const form = (raw.match(/\*\*适用形式\*\*\s*[:：]\s*([^\n]+)/) ?? [])[1] ?? ''
  const persona = (raw.match(/\*\*出镜人设\*\*\s*[:：]\s*([^\n]+)/) ?? [])[1] ?? ''
  const explicitAspect = (raw.match(/\b(\d{1,2}\s*:\s*\d{1,2})\b/) ?? [])[1]?.replace(/\s/g, '') ?? ''
  const formAspect = /竖屏/.test(form) && !/横屏/.test(form) ? '9:16' : /横屏/.test(form) && !/竖屏/.test(form) ? '16:9' : ''
  const aspect = explicitAspect || formAspect
  const bgm = []
  for (const line of block.split('\n')) {
    const hit = /\[\s*片段\s*0*(\d+)\s*[-–—~～至]\s*0*(\d+)\s*\]\s*[:：]\s*(.+)$/.exec(line)
    if (hit) bgm.push({ from: Number(hit[1]), to: Number(hit[2]), mood: hit[3].trim() })
  }
  return {
    style: (fields.视频风格 ?? fields.风格 ?? [form && `适用形式：${form}`, persona && `出镜人设：${persona}`].filter(Boolean).join('；')).trim(),
    aspect,
    pace: (fields.剪辑节奏 ?? fields.节奏 ?? '').trim(),
    caption: (fields.字幕规范 ?? fields.字幕 ?? '').trim(),
    bgmNote: (fields['BGM 情绪曲线'] ?? fields.BGM ?? '').trim(),
    bgm,
    form: form.trim(),
    persona: persona.trim(),
    raw,
  }
}

/** 全局区块的通用读法：「- 名称：值」，名称不限。 */
function readBullets(block) {
  const out = {}
  let current = null
  for (const line of String(block ?? '').split('\n')) {
    const hit = /^\s*[-*]\s*([^:：]{1,20})\s*[:：]\s*([\s\S]*)$/.exec(line)
    if (hit && !/^\d+$/.test(hit[1].trim())) {
      current = hit[1].trim()
      out[current] = hit[2]
      continue
    }
    // 缩进的续行并进上一条；但「1. [片段 01-02]：…」这种编号行不算续行
    if (current && line.trim() && /^\s{2,}\S/.test(line) && !/^\s*\d+[.、]/.test(line)) out[current] = `${out[current]}\n${line.trim()}`
  }
  return out
}

/** 按「- 口播：」「- 画面：」这样的行首字段切块；续行（不以上面的字段开头）并进上一条。 */
function readFields(block) {
  const out = {}
  let current = null
  for (const line of String(block ?? '').split('\n')) {
    const hit = FIELD.exec(line)
    if (hit) {
      current = hit[1].replace(/／/g, '/')
      if (current === '字幕/音效') current = '字幕/音效'
      out[current] = hit[2]
      continue
    }
    if (current && line.trim()) out[current] = `${out[current] ?? ''}\n${line.trim()}`
  }
  return out
}

/**
 * 把片段的画面文字切成镜头。
 * 按句号/分号切，① ② ③ 这类序号也当分隔。
 * @param {string} picture - 画面那一栏。
 * @returns {object[]} 镜头数组：{ text, material, trigger, flashMs, durationMs, effect }。
 */
export function parseShots(picture) {
  const text = String(picture ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return []
  const raw = text
    .split(/[；;。]|(?=\s*[①②③④⑤⑥⑦⑧⑨⑩])/u)
    .map(piece => piece.trim())
    .filter(Boolean)
  // 「依次切入三组空镜——」这种起头句并到第一个镜头里，不要单独成镜
  const pieces = []
  let lead = ''
  for (const piece of raw) {
    if (/[—\-：:]$/.test(piece)) {
      lead += piece
      continue
    }
    const body = piece.replace(/^\s*[①②③④⑤⑥⑦⑧⑨⑩][、.．]?\s*/u, '')
    pieces.push((lead + body).trim())
    lead = ''
  }
  if (lead) pieces.push(lead)
  return pieces.map((piece, index) => {
    const imgHit = piece.match(/[【[]\s*(?:生图|空镜图|插画|静帧)\s*[:：]\s*([^】\]]+?)\s*[】\]]/)
    const motionHit = piece.match(/[【[]\s*(?:SVG动画|SVG动效|动画|动效|MG)\s*[:：]\s*([^】\]]+?)\s*[】\]]/i)
    const kind = motionHit ? 'motion' : imgHit ? 'image' : 'clip'
    const prompt = (motionHit?.[1] ?? imgHit?.[1] ?? '').trim()
    const material = kind === 'clip' ? ((piece.match(/《([^》]+)》/) ?? piece.match(/@([^\s|，,。；;]+)/) ?? [])[1] ?? '') : ''
    const trigger = (piece.match(/念到[“"「]([^”"」]+)[”"」]/) ?? piece.match(/念到(.+?)(?:时|的时候)/) ?? [])[1] ?? ''
    const seconds = Number((piece.match(/([\d.]+)\s*秒/) ?? [])[1]) || 0
    const effect = [
      /快闪/.test(piece) ? '快闪' : '',
      /定格/.test(piece) ? '定格' : '',
      /慢推|缓推/.test(piece) ? '慢推' : '',
      /分屏/.test(piece) ? '分屏' : '',
      /硬切/.test(piece) ? '硬切' : '',
    ].filter(Boolean).join('·')
    const keepAudio = kind === 'clip' && /(\[原声\]|保留.*原声|原片台词|原声气口|原声留白)/.test(piece) && !/(无原声|去原声|不要原声)/.test(piece)
    return {
      index,
      kind,
      prompt,
      text: piece,
      material,
      trigger: trigger.trim(),
      flashMs: /快闪/.test(piece) && seconds ? Math.round(seconds * 1000) : 0,
      durationMs: seconds ? Math.round(seconds * 1000) : 0,
      effect,
      keepAudio,
    }
  })
}

/**
 * 把片段对到稿子上：每个片段是一段连续的字符区间。
 * @param {string} draft - 帖子正文。
 * @param {object[]} segments - parseCard 出来的片段。
 * @returns {object[]} 带 start/end 的片段（对不上的 start/end 为 null）。
 */
export function alignSegments(draft, segments) {
  const body = String(draft ?? '')
  let cursor = 0
  return (segments ?? []).map((segment) => {
    const voice = String(segment.voice ?? '').trim()
    if (!voice) return { ...segment, start: null, end: null, exact: false, gap: null }
    const exactAt = body.indexOf(voice, cursor)
    const looseAt = exactAt >= 0 ? null : locateLoose(body, voice, cursor)
    const start = exactAt >= 0 ? exactAt : looseAt
    if (start === null || start === undefined) return { ...segment, start: null, end: null, exact: false, gap: null }
    const end = start + voice.length
    const gap = start - cursor
    cursor = end
    return { ...segment, start, end, exact: exactAt >= 0, gap }
  })
}

/** 忽略标点/空白再找一遍，返回原文里的起点。 */
function locateLoose(body, voice, from) {
  const strip = value => String(value).replace(/[\s\u3000“”"'‘’`，,。.、；;：:！!？?（）()【】\[\]…—–\-·《》<>]/gu, '')
  const hay = strip(body.slice(from))
  const needle = strip(voice)
  if (!needle) return null
  const index = hay.indexOf(needle)
  if (index < 0) return null
  // 反推原文偏移：重走一遍，数到第 index 个有效字符
  let count = 0
  for (let i = 0; i < body.length - from; i += 1) {
    if (strip(body[from + i])) {
      if (count === index) return from + i
      count += 1
    }
  }
  return null
}

/**
 * 估算每段的时间：先算整篇，再按字数比例分。
 * @param {object[]} segments - 已经对齐的片段。
 * @param {number} [rate] - 每分钟字数。
 * @returns {{totalMs: number, segments: object[]}} 带 startMs/endMs 的片段。
 */
export function estimateTimeline(segments, rate = SPEAK_RATE) {
  const weights = (segments ?? []).map(segment => Math.max(1, spokenLength(segment.voice)))
  const sum = weights.reduce((a, b) => a + b, 0)
  const totalMs = Math.round((sum / rate) * 60_000)
  let acc = 0
  const timed = (segments ?? []).map((segment, i) => {
    const startMs = Math.round((acc / sum) * totalMs)
    acc += weights[i]
    const endMs = i === (segments.length - 1) ? totalMs : Math.round((acc / sum) * totalMs)
    return { ...segment, startMs, endMs, durationMs: endMs - startMs }
  })
  return { totalMs, segments: timed }
}

/**
 * 在片段里找触发词的位置，换成绝对毫秒。
 * @param {object} segment - 带 startMs/endMs 的片段。
 * @param {string} trigger - 「念到 X 时」里的 X。
 * @returns {number|null} 触发点毫秒；找不到就用片段中点。
 */
export function triggerMs(segment, trigger) {
  const voice = String(segment.voice ?? '')
  const needle = String(trigger ?? '').trim()
  if (!needle) return null
  const at = findInVoice(voice, needle)
  if (at < 0) return null
  const ratio = at / Math.max(1, voice.length)
  return Math.round(segment.startMs + ratio * (segment.endMs - segment.startMs))
}

/**
 * 触发词在原句里的位置：先精确，忽略标点再试一次，还不行就找最长的可匹配片段。
 * 「念到'地理和气候塑造人'时」这种转述，靠最后一步也能落到大概位置。
 * @param {string} voice - 片段口播。
 * @param {string} needle - 触发词。
 * @returns {number} 原文里的下标，找不到 -1。
 */
export function findInVoice(voice, needle) {
  const exact = voice.indexOf(needle)
  if (exact >= 0) return exact
  const strip = value => String(value).replace(/[\s\u3000“”"'‘’`，,。.、；;：:！!？?（）()【】\[\]…—–\-·《》<>]/gu, '')
  const hay = strip(voice)
  const target = strip(needle)
  if (!target) return -1
  const index = hay.indexOf(target)
  if (index >= 0) {
    let count = 0
    for (let i = 0; i < voice.length; i += 1) {
      if (strip(voice[i])) {
        if (count === index) return i
        count += 1
      }
    }
  }
  // 转述：从长到短找 needle 里能在原文出现的片段
  for (let len = needle.length - 1; len >= 4; len -= 1) {
    for (let i = 0; i + len <= needle.length; i += 1) {
      const at = voice.indexOf(needle.slice(i, i + len))
      if (at >= 0) return at
    }
  }
  return -1
}

/** 去掉标点空白后的字符表，以及「原文第 i 个字 → 压缩后的下标」。 */
function normalizeDraft(draft) {
  const text = String(draft ?? '')
  const chars = []
  const idx = new Array(text.length + 1).fill(0)
  for (let i = 0; i < text.length; i += 1) {
    idx[i] = chars.length
    if (!/^[\s\u3000“”"'‘’`，,。.、；;：:！!？?（）()【】\[\]…—–\-·《》<>]$/u.test(text[i])) chars.push(text[i].toLowerCase())
  }
  idx[text.length] = chars.length
  return { text: chars.join(''), idx }
}

/**
 * 用真实配音时长替换估算：把稿子上的字符位置换算成音轨上的毫秒。
 * 配音文稿和稿子逐字一致（TTS 只是重新分段），所以按字符数走就对得上。
 * @param {object[]} segments - buildVideoPlan 里已对齐的片段（带 start/end 字符位置）。
 * @param {string} draft - 帖子正文。
 * @param {object[]} marks - voiceMarks 算出来的段落时间表。
 * @returns {object[]} 换过时间的片段（镜头也重算触发点）。
 */
export function retimeSegments(segments, draft, marks) {
  if (!marks?.length) return segments
  const norm = normalizeDraft(draft)
  const spans = []
  let acc = 0
  for (const mark of marks) {
    const len = normalizeDraft(mark.text ?? '').text.length
    spans.push({ from: acc, to: acc + len, startMs: mark.startMs, endMs: mark.endMs })
    acc += len
  }
  const msAt = (offset) => {
    if (offset <= 0) return spans[0]?.startMs ?? 0
    for (const span of spans) {
      if (offset <= span.to) {
        const ratio = span.to === span.from ? 0 : (offset - span.from) / (span.to - span.from)
        return Math.round(span.startMs + ratio * (span.endMs - span.startMs))
      }
    }
    return spans.at(-1)?.endMs ?? 0
  }
  return segments.map((segment) => {
    if (segment.start === null || segment.end === null) return segment
    const startMs = msAt(norm.idx[segment.start])
    const endMs = Math.max(startMs + 400, msAt(norm.idx[segment.end]))
    const timed = { ...segment, startMs, endMs, durationMs: endMs - startMs }
    let cursor = startMs
    const shots = (segment.shots ?? []).map((shot) => {
      let atMs = shot.trigger ? triggerMs(timed, shot.trigger) : null
      if (atMs === null || atMs === undefined || atMs < cursor || atMs > endMs) atMs = cursor
      cursor = atMs
      return { ...shot, atMs }
    })
    timed.shots = shots
    return timed
  })
}

/**
 * 同一段里几个镜头落在同一时刻（触发词没写或没对上）时，把它们按顺序摊开，
 * 否则每个只能分到十几帧，成片里就是一连串 0.5 秒的闪。
 * @param {object[]} shots - 已经算过 atMs 的镜头。
 * @param {number} startMs - 片段起点。
 * @param {number} endMs - 片段终点。
 * @returns {object[]} 摊开后的镜头。
 */
export function spreadShots(shots, startMs, endMs) {
  const list = (shots ?? []).map(shot => ({ ...shot }))
  let i = 0
  while (i < list.length) {
    let j = i
    while (j + 1 < list.length && Math.abs(list[j + 1].atMs - list[i].atMs) < 1) j += 1
    if (j > i) {
      const from = Math.max(startMs, list[i].atMs)
      const next = list[j + 1]?.atMs ?? endMs
      const span = Math.max(0, next - from)
      const step = span / (j - i + 1)
      for (let k = i; k <= j; k += 1) list[k].atMs = Math.round(from + step * (k - i))
    }
    i = j + 1
  }
  return list
}

/** 一条素材的关键词：用它自己的 tags（用户可以在素材详情里改）。 */
function keywordsOf(item) {
  return (Array.isArray(item?.tags) ? item.tags : []).map(tag => String(tag).trim()).filter(Boolean)
}

/**
 * 同一片名底下有两条以上素材时（教父_葬礼搭肩 / 教父_只是生意），
 * 用「这条素材独有的关键词」去对镜头描述：描述里出现"葬礼、搭肩"就用葬礼那条，
 * 出现"教堂、洗礼"就用只是生意那条。都没中就沿用同段上一个镜头。
 * @param {object[]} family - 同一片名的素材。
 * @param {object} item - 候选。
 * @param {string} text - 镜头描述。
 * @returns {number} 独有关键词命中数。
 */
export function distinctScore(family, item, text) {
  const others = new Set(family.filter(row => row.id !== item.id).flatMap(keywordsOf))
  const own = keywordsOf(item).filter(word => !others.has(word) && word.length >= 2)
  return own.filter(word => String(text ?? '').includes(word)).length
}

/**
 * 给镜头挑素材：精确别名 > 独有关键词 > 同段上一镜 > 手动绑定 > 片名第一条。
 * @param {object[]} items - 全部素材。
 * @param {object} bindings - post.videoRefs。
 * @returns {(shot: object, previous: object|null) => object|null} 解析函数。
 */
export function materialResolver(items, bindings = {}) {
  const list = items ?? []
  return (shot, previous = null) => {
    const title = String(shot?.material ?? '')
    if (!title) return previous
    const exact = list.find(item => String(item?.alias ?? '') === title)
    if (exact) return exact
    const family = list.filter(item => item?.alias && (item.alias === title || item.alias.startsWith(`${title}_`)))
    if (family.length) {
      const ranked = family.map(item => ({ item, score: distinctScore(family, item, shot.text) })).sort((a, b) => b.score - a.score)
      if (ranked[0].score > 0) return ranked[0].item
      if (previous && family.some(item => item.id === previous.id)) return previous
    }
    const manual = bindings[title] ? list.find(item => item.id === bindings[title]) : null
    return manual ?? family[0] ?? list.find(item => String(item?.title ?? '').includes(title) || String(item?.clip?.title ?? '').includes(title)) ?? null
  }
}

/**
 * 卡片 + 稿子 + 素材 → 一份可以直接看的镜头表。
 * @param {{raw: string, draft: string, items: object[], filmSpecs?: object[]}} input - 卡片原文、正文、素材、电影选片决定。
 * @returns {object} plan（含 warnings）。
 */
export function buildVideoPlan({ raw, draft, items = [], marks = [], bindings = {}, visualAssets = {}, segmentVisuals = {}, filmSpecs = [] }) {
  const card = parseCard(raw)
  const warnings = [...card.warnings]
  const aligned = alignSegments(draft, card.segments)
  const { totalMs, segments } = estimateTimeline(aligned)

  const covered = segments.filter(segment => segment.start !== null).length
  if (covered < segments.length) warnings.push(`有 ${segments.length - covered} 个片段在稿子里找不到对应文字`)

  const retimed = retimeSegments(segments, draft, marks)
  const bound = retimed.map((segment) => {
    // 同一段里后面的电影镜头没写片名时，跟着前面那条走；生图/SVG动画镜头不继承电影片名
    const record = recordFor(segmentVisuals, segment)
    const visualKey = record?.key || segmentKey(segment)
    let carried = ''
    const shots = parseShots(segment.picture).map((shot, i) => {
      if (shot.kind !== 'clip') return { ...shot, material: '', inherited: false }
      const material = shot.material || (i > 0 ? carried : '')
      if (shot.material) carried = shot.material
      return { ...shot, material, inherited: !shot.material && Boolean(material) }
    })
    // 用户在界面上把某一镜改成「生图 / 动画」的，以界面为准
    const shaped = withKindOverrides(shots, record).map((shot) => ({
      ...shot,
      atMs: shot.trigger ? triggerMs(segment, shot.trigger) ?? segment.startMs : segment.startMs,
    }))
    // 触发点落在片段外面的，退回到片段开头；同一段里的镜头按出现顺序往后排
    let cursor = segment.startMs
    for (const shot of shaped) {
      if (shot.atMs < cursor || shot.atMs > segment.endMs) shot.atMs = cursor
      cursor = shot.atMs
    }
    // Antigravity 已经为这一段裁定了一部电影（filmSpec 带 segmentKey）：
    // 这一段的画面必须以电影切片为准，旧的生图/动效整段卡不能覆盖它。
    const filmSpec = (Array.isArray(filmSpecs) ? filmSpecs : []).find(
      spec => spec?.segmentKey && String(spec.segmentKey) === visualKey && String(spec.alias || '').trim(),
    ) ?? null
    // Antigravity 的段落级视觉卡（visualAssets 的 key 是段落 key，而不是「段号-镜号」）：
    // 一张图/一段动效盖住整段，就不再铺这段里的分镜；清掉资产后会回到原来的分镜。
    const segmentAsset = filmSpec ? null : (visualAssets?.[visualKey] ?? null)
    const segmentShots = filmSpec
      ? [{
        index: 0,
        kind: 'clip',
        prompt: '',
        text: filmSpec.scene || filmSpec.alias || segment.title,
        material: String(filmSpec.alias || '').trim().replace(/[《》]/g, ''),
        trigger: '',
        flashMs: 0,
        durationMs: Math.max(1500, segment.endMs - segment.startMs),
        effect: '',
        keepAudio: false,
        atMs: segment.startMs,
        filmSpec,
        segmentWide: true,
      }]
      : segmentAsset?.file
      ? [{
        index: 0,
        kind: segmentAsset.kind === 'image' ? 'image' : 'motion',
        prompt: segmentAsset.prompt || segmentPrompt(segment, record) || segment.title,
        text: segmentAsset.prompt || segmentPrompt(segment, record) || segment.title,
        material: '',
        trigger: '',
        flashMs: 0,
        durationMs: Math.max(1500, segment.endMs - segment.startMs),
        effect: '',
        keepAudio: false,
        atMs: segment.startMs,
        visualAsset: segmentAsset,
        segmentWide: true,
      }]
      : spreadShots(shaped, segment.startMs, segment.endMs)
    // 几个镜头挤在同一时刻的，按顺序摊开，别在成片里变成一串 0.5 秒闪
    return {
      ...segment,
      visualKey,
      visualPrompt: segmentPrompt(segment, record),
      ...(segmentAsset?.file ? { visualAsset: segmentAsset } : {}),
      shots: segmentShots,
    }
  })

  // 素材：卡片里提到的片名 → 素材库里的标题（只收集电影切片）
  const refs = new Map()
  for (const segment of bound) {
    for (const shot of segment.shots) {
      if (shot.kind !== 'clip' || !shot.material) continue
      const entry = refs.get(shot.material) ?? { title: shot.material, count: 0, itemId: null, itemTitle: '' }
      entry.count += 1
      refs.set(shot.material, entry)
    }
  }
  for (const entry of refs.values()) {
    // 手动绑的优先（post.videoRefs）；其次按素材名别名精确对，再按标题/别名包含
    const manual = bindings[entry.title] ? (items ?? []).find(item => item.id === bindings[entry.title]) : null
    const exact = (items ?? []).find(item => String(item?.alias ?? '') === entry.title)
    const hit = manual || exact || (items ?? []).find(item => String(item?.title ?? '').includes(entry.title) || String(item?.clip?.title ?? '').includes(entry.title) || String(item?.alias ?? '').includes(entry.title))
    if (hit) {
      entry.itemId = hit.id
      entry.itemTitle = hit.title
    } else {
      warnings.push(`素材库里没有《${entry.title}》`)
    }
  }

  const total = marks?.length ? Math.max(...marks.map(mark => mark.endMs)) : totalMs
  // 把素材 id 落到每个电影镜头上，同时把已生成的生图/SVG动画资产挂到对应镜头
  const resolve = materialResolver(items, bindings)
  const visualNeeds = []
  for (const segment of bound) {
    let previous = null
    const record = recordFor(segmentVisuals, segment)
    for (let i = 0; i < segment.shots.length; i += 1) {
      const shot = segment.shots[i]
      const key = `${segment.no}-${shot.index}`
      // 段落卡是新的归属，老格式的扁平表当兜底
      const asset = shot.visualAsset ?? assetFor(record, shot, i) ?? visualAssets?.[key] ?? null
      if (asset?.file) shot.visualAsset = asset
      if (shot.kind === 'clip') {
        const hit = resolve(shot, previous)
        if (hit) {
          shot.materialItemId = hit.id
          previous = hit
        }
      } else {
        const nextAt = segment.shots[i + 1]?.atMs ?? segment.endMs
        visualNeeds.push({
          key,
          segmentKey: segment.visualKey,
          slot: slotKey(shot),
          index: i,
          kind: shot.kind,
          segmentNo: segment.no,
          segmentTitle: segment.title,
          voice: String(segment.voice || '').slice(0, 180),
          prompt: shot.prompt || shot.text,
          atMs: shot.atMs,
          durationMs: Math.max(1500, nextAt - shot.atMs),
          ready: Boolean(asset?.file),
          asset,
        })
      }
    }
  }

  return {
    version: 1,
    at: new Date().toISOString(),
    timing: marks?.length ? 'voice' : 'estimated',
    title: card.title || '',
    global: card.global,
    totalMs: total,
    segments: bound,
    refs: [...refs.values()],
    visualNeeds,
    warnings,
  }
}

/** 片段号补零：1 → 01。 */
function pad(n) {
  return String(n).padStart(2, '0')
}

/** 只有计划生成时间不同就算同一份计划；反复解析/同步不应让干净的成片变成“改稿前剪的”。 */
export function sameVideoPlan(a, b) {
  if (!a || !b) return false
  const content = (plan) => {
    const { at, ...rest } = plan
    // 这个文件也会被 UI 测试的浏览器包引用，不能 import node:util。
    return JSON.stringify(rest)
  }
  return content(a) === content(b)
}
