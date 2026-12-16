// 风格库：博主 → 视频 → REA Video 拆解。这里只放纯数据逻辑，不碰 Store、网络和子进程。
import { currentLang, tr } from './i18n.js'

const PLATFORM_LABELS = {
  xiaohongshu: ['小红书', 'RedNote'],
  douyin: ['抖音', 'Douyin'],
  bilibili: ['B站', 'Bilibili'],
  youtube: ['YouTube', 'YouTube'],
  tiktok: ['TikTok', 'TikTok'],
  instagram: ['Instagram', 'Instagram'],
  x: ['X', 'X'],
  wechat: ['公众号', 'WeChat'],
  channels: ['视频号', 'WeChat Channels'],
  web: ['网页', 'Web'],
}

const ROLE_LABELS = {
  hook: ['抓注意', 'Grab attention'],
  context: ['交代背景', 'Set the scene'],
  info: ['补信息', 'Add information'],
  proof: ['给证据', 'Show evidence'],
  turn: ['转折', 'Turn'],
  payoff: ['给结论', 'Pay off'],
  cta: ['引导行动', 'Call to action'],
  mood: ['渲染情绪', 'Set the mood'],
  other: ['其他', 'Other'],
}

const ROLE_ALIASES = {
  '抓注意': 'hook', 'grab attention': 'hook', '钩子': 'hook',
  '交代背景': 'context', 'set the scene': 'context', '背景': 'context', '铺垫': 'context',
  '补信息': 'info', 'add information': 'info', '信息': 'info',
  '给证据': 'proof', 'show evidence': 'proof', '证据': 'proof',
  '转折': 'turn', 'turn': 'turn', '反转': 'turn',
  '给结论': 'payoff', 'pay off': 'payoff', '结论': 'payoff', 'conclusion': 'payoff',
  '引导行动': 'cta', 'call to action': 'cta', '行动号召': 'cta',
  '渲染情绪': 'mood', 'set the mood': 'mood', '情绪': 'mood', '过渡': 'mood',
}

const RESERVED = {
  instagram: new Set(['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'direct', 'tv']),
  x: new Set(['i', 'home', 'search', 'explore', 'intent', 'share', 'settings', 'messages', 'notifications', 'hashtag', 'compose']),
}

const TRACKING = /^(utm_|share_|spm$|from$|is_from_webapp$|sender_device$|web_id$|timestamp$|xsec_|source$|ref$)/i

function pickLang(lang) {
  return lang === 'en' || (lang === undefined && currentLang() === 'en') ? 'en' : 'zh'
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function number(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function round(value, digits = 2) {
  const base = 10 ** digits
  return Math.round(number(value) * base) / base
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function platformLabel(platform, lang) {
  const entry = PLATFORM_LABELS[platform]
  if (!entry) return text(platform, 30)
  return pickLang(lang) === 'en' ? entry[1] : entry[0]
}

export function roleLabel(role, lang) {
  const entry = ROLE_LABELS[role] || ROLE_LABELS.other
  return pickLang(lang) === 'en' ? entry[1] : entry[0]
}

function hostIs(host, name) {
  return host === name || host.endsWith(`.${name}`)
}

function platformOfHost(host) {
  if (hostIs(host, 'xiaohongshu.com') || hostIs(host, 'xhslink.com') || hostIs(host, 'xhslink.cn')) return 'xiaohongshu'
  if (hostIs(host, 'douyin.com') || hostIs(host, 'iesdouyin.com')) return 'douyin'
  if (hostIs(host, 'bilibili.com') || host === 'b23.tv') return 'bilibili'
  if (hostIs(host, 'youtube.com') || host === 'youtu.be') return 'youtube'
  if (hostIs(host, 'tiktok.com')) return 'tiktok'
  if (hostIs(host, 'instagram.com')) return 'instagram'
  if (hostIs(host, 'x.com') || hostIs(host, 'twitter.com')) return 'x'
  if (hostIs(host, 'mp.weixin.qq.com')) return 'wechat'
  return 'web'
}

/** 小红书分享页把视频/主页 token 放在 query 里；去掉它经常会被送回登录页。 */
function withXhsAccess(base, source) {
  const out = new URL(base)
  for (const key of ['xsec_token', 'xsec_source']) {
    const value = source.searchParams.get(key)
    if (value) out.searchParams.set(key, value)
  }
  return out.toString()
}

function cleanUrl(raw) {
  try {
    const url = new URL(raw)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING.test(key)) url.searchParams.delete(key)
    }
    return url.toString()
  } catch {
    return ''
  }
}

/** 用于去重的稳定链接：去掉追踪参数和小红书的临时 token。 */
export function linkKey(raw) {
  return cleanUrl(String(raw ?? ''))
}

/**
 * 识别一条链接是博主主页还是单条 Post。认不出的网站返回 kind=link，仍可作为博主的外部链接保存。
 * @param {string} raw - 用户粘贴的链接。
 * @returns {{url: string, platform: string, kind: 'profile'|'post'|'short'|'link', handle: string}|null}
 */
export function parseLink(raw) {
  let url
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const fallback = () => ({ url: cleanUrl(url.toString()), platform: platformOfHost(host), kind: 'link', handle: '' })

  if (hostIs(host, 'youtube.com') || host === 'youtu.be') {
    if (host === 'youtu.be') {
      const id = path.slice(1).split('/')[0]
      return id ? { url: `https://www.youtube.com/watch?v=${id}`, platform: 'youtube', kind: 'post', handle: '' } : fallback()
    }
    const channel = /^\/channel\/([\w-]{6,})/.exec(path)?.[1]
    if (channel) return { url: `https://www.youtube.com/channel/${channel}`, platform: 'youtube', kind: 'profile', handle: channel }
    const at = /^\/@([^/]+)/.exec(path)?.[1]
    if (at) return { url: `https://www.youtube.com/@${at}`, platform: 'youtube', kind: 'profile', handle: `@${at}` }
    const named = /^\/(?:c|user)\/([^/]+)/.exec(path)?.[1]
    if (named) return { url: `https://www.youtube.com/${path.split('/')[1]}/${named}`, platform: 'youtube', kind: 'profile', handle: named }
    const id = url.searchParams.get('v') || /^\/(?:shorts|live)\/([\w-]{6,})/.exec(path)?.[1]
    if (id) return { url: `https://www.youtube.com/watch?v=${id}`, platform: 'youtube', kind: 'post', handle: '' }
    return fallback()
  }

  if (hostIs(host, 'xiaohongshu.com')) {
    const profile = /^\/user\/profile\/([0-9a-f]{24})/i.exec(path)?.[1]
    if (profile) return { url: withXhsAccess(`https://www.xiaohongshu.com/user/profile/${profile}`, url), platform: 'xiaohongshu', kind: 'profile', handle: profile }
    const note = /^\/(?:explore|discovery\/item)\/([0-9a-f]{24})/i.exec(path)?.[1]
    if (note) return { url: withXhsAccess(`https://www.xiaohongshu.com/explore/${note}`, url), platform: 'xiaohongshu', kind: 'post', handle: '' }
    return fallback()
  }
  if (hostIs(host, 'xhslink.com') || hostIs(host, 'xhslink.cn')) {
    return { url: cleanUrl(url.toString()), platform: 'xiaohongshu', kind: 'short', handle: '' }
  }

  if (hostIs(host, 'douyin.com') || hostIs(host, 'iesdouyin.com')) {
    const profile = /^\/(?:share\/)?user\/([\w-]{10,})/.exec(path)?.[1]
    if (profile) return { url: `https://www.douyin.com/user/${profile}`, platform: 'douyin', kind: 'profile', handle: profile }
    const video = /^\/(?:share\/)?video\/(\d{6,})/.exec(path)?.[1]
    if (video) return { url: `https://www.douyin.com/video/${video}`, platform: 'douyin', kind: 'post', handle: '' }
    if (hostIs(host, 'v.douyin.com')) return { url: cleanUrl(url.toString()), platform: 'douyin', kind: 'short', handle: '' }
    return fallback()
  }

  if (hostIs(host, 'bilibili.com') || host === 'b23.tv') {
    if (host === 'b23.tv') return { url: cleanUrl(url.toString()), platform: 'bilibili', kind: 'short', handle: '' }
    const uid = /^\/space\/(\d{1,20})/.exec(path)?.[1] || (host === 'space.bilibili.com' ? /^\/(\d{1,20})/.exec(path)?.[1] : '')
    if (uid) return { url: `https://space.bilibili.com/${uid}`, platform: 'bilibili', kind: 'profile', handle: uid }
    const video = /^\/video\/(BV[\w]+|av\d+)/i.exec(path)?.[1]
    if (video) return { url: `https://www.bilibili.com/video/${video}`, platform: 'bilibili', kind: 'post', handle: '' }
    return fallback()
  }

  if (hostIs(host, 'tiktok.com')) {
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return { url: cleanUrl(url.toString()), platform: 'tiktok', kind: 'short', handle: '' }
    const handle = /^\/@([\w.]{2,24})/.exec(path)?.[1]
    const video = /^\/@[\w.]{2,24}\/video\/(\d+)/.exec(path)?.[1]
    if (video) return { url: cleanUrl(url.toString()), platform: 'tiktok', kind: 'post', handle: handle || '' }
    if (handle) return { url: `https://www.tiktok.com/@${handle}`, platform: 'tiktok', kind: 'profile', handle: `@${handle}` }
    return fallback()
  }

  if (hostIs(host, 'instagram.com')) {
    const post = /^\/(?:p|reel|reels|tv)\/([\w-]+)/.exec(path)?.[1]
    if (post) return { url: cleanUrl(url.toString()), platform: 'instagram', kind: 'post', handle: '' }
    const handle = /^\/([\w.]{1,30})$/.exec(path)?.[1]
    if (handle && !RESERVED.instagram.has(handle.toLowerCase())) return { url: `https://www.instagram.com/${handle}/`, platform: 'instagram', kind: 'profile', handle }
    return fallback()
  }

  if (hostIs(host, 'x.com') || hostIs(host, 'twitter.com')) {
    const handle = /^\/([A-Za-z0-9_]{1,15})(?:\/|$)/.exec(path)?.[1]
    if (handle && /\/status\/\d+/.test(path)) return { url: cleanUrl(url.toString()), platform: 'x', kind: 'post', handle }
    if (handle && !RESERVED.x.has(handle.toLowerCase()) && /^\/[A-Za-z0-9_]{1,15}\/?$/.test(path)) return { url: `https://x.com/${handle}`, platform: 'x', kind: 'profile', handle }
    return fallback()
  }

  if (hostIs(host, 'mp.weixin.qq.com')) {
    if (path.startsWith('/s/')) return { url: cleanUrl(url.toString()), platform: 'wechat', kind: 'post', handle: '' }
    return fallback()
  }

  return fallback()
}

/**
 * 新建博主时的初始字段。名字优先用用户填的；没填就用主页 handle，再不行用平台名。
 */
export function creatorFromLink(raw, name = '') {
  const parsed = parseLink(raw)
  if (!parsed) return null
  const username = text(name, 80) || parsed.handle || platformLabel(parsed.platform)
  return {
    name: username,
    platform: parsed.platform,
    handle: parsed.handle || '',
    url: parsed.url,
    note: '',
  }
}

function sameCreator(row, parsed) {
  if (!row || !parsed) return false
  if (row.url && parsed.url && cleanUrl(row.url) === cleanUrl(parsed.url)) return true
  if (parsed.handle && row.handle && row.platform === parsed.platform && String(row.handle).toLowerCase() === parsed.handle.toLowerCase()) return true
  return false
}

function cleanRecord(value) {
  return JSON.parse(JSON.stringify(value ?? {}))
}

function roleCode(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()
  if (ROLE_LABELS[lower]) return lower
  if (ROLE_ALIASES[raw]) return ROLE_ALIASES[raw]
  if (ROLE_ALIASES[lower]) return ROLE_ALIASES[lower]
  return Object.keys(ROLE_LABELS).find(code => lower.startsWith(code)) || ''
}

function shotFromRea(shot, duration) {
  const base = shot?.base ?? {}
  const narrative = shot?.narrative ?? shot?.review?.narrative ?? shot?.vlm?.narrative ?? {}
  const start = clamp(number(shot?.start), 0, duration || number(shot?.start))
  const end = clamp(number(shot?.end, start), start, duration || number(shot?.end, start))
  return {
    index: number(shot?.index),
    start: round(start),
    end: round(end),
    role: roleCode(narrative.role),
    roleLabel: text(narrative.roleLabel ?? narrative.role_zh ?? '', 60) || roleLabel(roleCode(narrative.role)),
    point: text(narrative.point, 300),
    label: text(base.label, 40),
    labelLabel: text(base.label_zh, 60),
    confidence: round(clamp(number(base.confidence), 0, 1), 3),
    description: text(shot?.review?.description ?? shot?.vlm?.description ?? base.description ?? '', 400),
    evidence: Array.isArray(base.evidence) ? base.evidence.map(row => text(String(row), 200)).filter(Boolean).slice(0, 5) : [],
  }
}

function narrativeFromShots(shots) {
  const beats = []
  for (const shot of shots) {
    if (!shot.role && !shot.point) continue
    const last = beats[beats.length - 1]
    if (last && last.role === shot.role && Math.abs(last.end - shot.start) < 0.05) {
      last.end = shot.end
      last.shots.push(shot.index)
      if (shot.point && !last.points.includes(shot.point)) last.points.push(shot.point)
    } else {
      beats.push({ start: shot.start, end: shot.end, shots: [shot.index], role: shot.role, points: shot.point ? [shot.point] : [] })
    }
  }
  return beats
}

/**
 * 把很长的 breakdown.json 裁成界面和模型都用得上的结构。原始数字不改写，缺字段时留空。
 */
export function extractReaBreakdown(breakdown) {
  const raw = cleanRecord(breakdown)
  const source = raw.source ?? {}
  const summary = raw.summary ?? {}
  const duration = Math.max(0, number(source.duration, number(summary.duration)))
  const storySource = raw.review_story ?? raw.whole_video_vlm ?? {}
  const story = {
    summary: text(storySource.summary, 800),
    hook: text(storySource.hook, 500),
    highlights: Array.isArray(storySource.highlights)
      ? storySource.highlights.map(row => text(String(row), 300)).filter(Boolean).slice(0, 6)
      : [],
  }
  const shots = (Array.isArray(raw.shots) ? raw.shots : []).slice(0, 300).map(shot => shotFromRea(shot, duration))
  let narrative = (Array.isArray(raw.narrative) ? raw.narrative : []).slice(0, 80).map((beat) => {
    const role = roleCode(beat?.role)
    return {
      start: round(clamp(number(beat?.start), 0, duration)),
      end: round(clamp(number(beat?.end, number(beat?.start)), number(beat?.start), duration)),
      role,
      roleLabel: roleLabel(role),
      points: Array.isArray(beat?.points) ? beat.points.map(row => text(String(row), 300)).filter(Boolean).slice(0, 5) : [],
      shots: Array.isArray(beat?.shots) ? beat.shots.map(row => number(row)).slice(0, 40) : [],
    }
  })
  if (!narrative.length) {
    narrative = narrativeFromShots(shots).map(beat => ({
      ...beat,
      roleLabel: roleLabel(beat.role),
      points: beat.points.slice(0, 5),
    }))
  }
  narrative.sort((a, b) => a.start - b.start)
  const speechSource = raw.speech ?? {}
  const speech = (Array.isArray(speechSource.lines) ? speechSource.lines : []).slice(0, 400).map(line => ({
    start: round(number(line?.start)),
    end: round(number(line?.end, number(line?.start))),
    text: text(line?.text, 500),
    ...(line?.speaker ? { speaker: text(String(line.speaker), 40) } : {}),
  })).filter(line => line.text)
  const pack = raw.packaging ?? {}
  const packSummary = Array.isArray(pack.summary_zh)
    ? pack.summary_zh.map(row => text(String(row), 400)).filter(Boolean).slice(0, 12)
    : text(pack.summary_zh ?? pack.summary ?? '', 1200) ? [text(pack.summary_zh ?? pack.summary, 1200)] : []
  const audio = raw.audio ?? {}
  const audioPlan = raw.audio_plan ?? {}
  const voice = audio.voice ?? {}
  const music = audio.music ?? {}
  const sfx = audioPlan.sfx_merged ?? audio.sfx?.events ?? []
  const aspects = Array.isArray(summary.aspects) ? summary.aspects.map(row => text(String(row), 400)).filter(Boolean) : []
  const vlmState = raw.analysis?.vlm ?? {}
  const shortVlm = ['ok', 'partial', 'off', 'failed', 'not_configured'].includes(summary.vlm) ? summary.vlm : ''
  const vlm = text(vlmState.status, 20) || shortVlm || (vlmState.used ? 'ok' : 'off')
  return {
    schema: text(raw.schema, 80),
    toolVersion: text(raw.tool?.version, 30),
    source: {
      filename: text(source.filename, 200),
      duration: round(duration),
      width: number(source.width),
      height: number(source.height),
      fps: number(source.fps),
      aspectRatio: text(source.aspect_ratio, 20),
      hasAudio: Boolean(source.has_audio),
    },
    summary: {
      verdict: text(summary.verdict, 1200),
      confidence: round(clamp(number(summary.confidence), 0, 1), 3),
      shots: number(summary.shots, shots.length),
      avgShotS: round(number(summary.avg_shot_s), 2),
      vlm,
      aspects,
      productionMix: Array.isArray(summary.production_mix)
        ? summary.production_mix.slice(0, 12).map(row => ({
          label: text(row?.label, 40),
          labelLabel: text(row?.label_zh, 60),
          seconds: round(number(row?.seconds)),
          ratio: round(number(row?.ratio), 3),
        }))
        : [],
    },
    story,
    narrative,
    shots,
    speech,
    packaging: { summary: packSummary },
    audio: {
      hasAudio: Boolean(audio.has_audio ?? source.has_audio),
      voice: Boolean(voice.present),
      voiceRatio: round(number(voice.ratio), 3),
      music: Boolean(music.present),
      tempoBpm: music.tempo_bpm === null || music.tempo_bpm === undefined ? null : round(number(music.tempo_bpm), 1),
      beatSynced: Boolean(audio.beat_synced_edit),
      sfxCount: Array.isArray(sfx) ? sfx.length : 0,
    },
  }
}

function transcriptText(rea, limit = 12000) {
  const lines = rea.speech.map((line) => {
    const from = mmss(line.start)
    const to = mmss(line.end)
    const who = line.speaker ? `${line.speaker}: ` : ''
    return `[${from}-${to}] ${who}${line.text}`
  })
  return lines.join('\n').slice(0, limit)
}

function mmss(seconds) {
  const total = Math.max(0, Math.round(number(seconds)))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function safeJson(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

/**
 * 第二轮模型只做用户要的「内容策略归纳」：爆点、共鸣、结构、表达方式。
 * 第一轮 REA Video 负责镜头、字幕、包装、声音等事实。
 */
export function creatorInsightPrompts(video, creator, rea) {
  const system = `你是短视频内容策略分析师。你会拿到一条视频由 REA Video 做的逆向拆解：镜头、叙事线、字幕、剪辑包装、声音和整体判断，以及博主和视频信息。
你的任务不是复刻画面，而是回答：这条视频哪一段最能抓人、为什么；哪一段会让观众产生共鸣；整条视频的结构是什么；博主的表达方式有什么特点。
只依据材料，不补充材料里没有的数据。不要编造播放量、点赞量、评论内容或观众反馈。材料不足时明确写「待确认」。时间必须来自材料，单位是秒，start < end。
只输出一个 JSON 对象，不要 Markdown、不要代码块、不要解释：
{"summary":"用 1–2 句话说清这条视频怎么起效，不超过 120 字","viral":[{"start":0,"end":3,"label":"爆点类型（如：强钩子 / 反转 / 情绪爆点 / 信息差）","quote":"这一段的关键台词或画面描述，没有就留空","why":"为什么这里容易爆：具体到注意力、情绪、认同或分享动机，不超过 160 字","evidence":"依据：引用字幕、镜头、包装或叙事线里的具体事实"}],"resonance":[{"start":0,"end":3,"label":"共鸣类型（如：被说中 / 身份认同 / 共同经历）","quote":"让观众共鸣的那句话，尽量原样引用","why":"为什么会让观众觉得说的是自己，不超过 160 字"}],"structure":[{"start":0,"end":3,"label":"阶段名（如：钩子 / 背景 / 论证 / 反转 / 收束 / CTA）","description":"这一段在做什么、怎么推进"}],"expression":[{"aspect":"语气 / 句式 / 节奏 / 镜头 / 包装 / 互动，至少 3 项","detail":"具体特点，尽量带例子"}]}
viral 写 2–4 条，resonance 写 1–3 条，structure 用 3–6 段覆盖全片，expression 至少 3 项。没有把握的条目宁可不写，不要凑数。`
  const transcript = transcriptText(rea)
  const structure = rea.narrative.map(beat => ({
    start: beat.start,
    end: beat.end,
    role: beat.role,
    roleLabel: beat.roleLabel,
    points: beat.points,
  }))
  const shots = rea.shots.slice(0, 80).map(shot => ({
    index: shot.index,
    start: shot.start,
    end: shot.end,
    label: shot.labelLabel || shot.label,
    role: shot.role,
    point: shot.point,
    description: shot.description,
  }))
  const user = [
    `<creator>${safeJson({ name: creator?.name ?? '', platform: creator?.platform ?? '', handle: creator?.handle ?? '', note: creator?.note ?? '' })}</creator>`,
    `<video>${safeJson({ title: video?.title ?? '', url: video?.url ?? '', metrics: video?.metrics ?? null })}</video>`,
    `<rea_verdict>${rea.summary.verdict || '（没有）'}</rea_verdict>`,
    `<story>${safeJson(rea.story)}</story>`,
    `<narrative>${safeJson(structure)}</narrative>`,
    `<transcript>${transcript || '（没有逐字稿）'}</transcript>`,
    `<packaging>${safeJson(rea.packaging.summary)}</packaging>`,
    `<aspects>${safeJson(rea.summary.aspects)}</aspects>`,
    `<shots>${safeJson(shots)}</shots>`,
  ].join('\n')
  return { system, user }
}

function parseTimeRange(value) {
  const raw = String(value ?? '')
  const span = /(\d+(?:\.\d+)?)\s*(?:[-–—~至到])\s*(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i.exec(raw)
  if (span) return { start: number(span[1]), end: number(span[2]) }
  const at = /(?:第\s*)?(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i.exec(raw)
  if (at) {
    const start = number(at[1])
    return { start, end: start + 1 }
  }
  const clock = /(\d{1,2}):(\d{2})/.exec(raw)
  if (clock) {
    const start = number(clock[1]) * 60 + number(clock[2])
    return { start, end: start + 1 }
  }
  return null
}

function normalizeViral(items, duration) {
  return (Array.isArray(items) ? items : []).slice(0, 6).map((item) => {
    const start = number(item?.start)
    const end = number(item?.end, start + 1)
    return {
      start: round(start),
      end: round(end),
      label: text(item?.label, 40) || tr('爆点'),
      quote: text(item?.quote ?? item?.text, 300),
      why: text(item?.why, 600),
      evidence: text(item?.evidence, 400),
    }
  }).filter(item => item.why || item.quote || item.label)
}

function normalizeResonance(items, duration) {
  return (Array.isArray(items) ? items : []).slice(0, 4).map((item) => {
    const start = number(item?.start)
    const end = number(item?.end, start + 1)
    return {
      start: round(start),
      end: round(end),
      label: text(item?.label, 40) || tr('共鸣'),
      quote: text(item?.quote ?? item?.text, 300),
      why: text(item?.why, 600),
    }
  }).filter(item => item.why || item.quote || item.label)
}

function normalizeStructure(items, duration) {
  return (Array.isArray(items) ? items : []).slice(0, 8).map((item) => ({
    start: round(number(item?.start)),
    end: round(number(item?.end, number(item?.start) + 1)),
    label: text(item?.label, 40) || tr('段落'),
    description: text(item?.description ?? item?.why, 500),
  })).filter(item => item.description || item.label)
}

function normalizeExpression(items) {
  return (Array.isArray(items) ? items : []).slice(0, 8).map(item => ({
    aspect: text(item?.aspect, 40) || tr('特点'),
    detail: text(item?.detail ?? item?.description, 500),
  })).filter(item => item.detail)
}

function fixRanges(items, duration) {
  const total = duration > 0 ? duration : Math.max(0, ...items.map(item => number(item.end)), 1)
  return items.map((item) => {
    let start = clamp(number(item.start), 0, duration > 0 ? duration : total)
    let end = clamp(number(item.end), 0, duration > 0 ? duration : total)
    if (!(end > start)) {
      end = duration > 0 ? clamp(start + Math.min(5, Math.max(1, duration * 0.2)), start, duration) : start + 1
    }
    return { ...item, start: round(start), end: round(end) }
  }).filter(item => item.end > item.start)
}

/**
 * 模型输出和 REA 数据都可能残缺：统一裁字段、夹时间、保底。
 */
export function normalizeCreatorInsights(raw, rea, { lang } = {}) {
  const total = number(rea?.source?.duration)
  const fallback = fallbackCreatorInsights(rea, lang)
  const viral = fixRanges(normalizeViral(raw?.viral, total), total)
  const resonance = fixRanges(normalizeResonance(raw?.resonance, total), total)
  const structure = fixRanges(normalizeStructure(raw?.structure, total), total).sort((a, b) => a.start - b.start)
  const expression = normalizeExpression(raw?.expression)
  return {
    summary: text(raw?.summary, 800) || fallback.summary,
    viral: viral.length ? viral : fallback.viral,
    resonance: resonance.length ? resonance : fallback.resonance,
    structure: structure.length ? structure : fallback.structure,
    expression: expression.length ? expression : fallback.expression,
  }
}

/**
 * 模型不可用时的保底：只从 REA 已经量出来/看出来的叙事、字幕、包装里提取，并标明是自动提取。
 */
export function fallbackCreatorInsights(rea, lang) {
  const en = pickLang(lang) === 'en'
  const total = number(rea?.source?.duration)
  const beats = Array.isArray(rea?.narrative) ? rea.narrative : []
  const speech = Array.isArray(rea?.speech) ? rea.speech : []
  const story = rea?.story ?? {}
  const viral = []
  const viralLabels = { hook: en ? 'Strong opening' : '强钩子', turn: en ? 'Turn' : '反转', payoff: en ? 'Payoff' : '结论落点' }
  if (story.hook) {
    viral.push({
      start: 0,
      end: total > 0 ? Math.min(total, 5) : 5,
      label: viralLabels.hook,
      quote: '',
      why: story.hook,
      evidence: en ? 'REA Video: opening hook' : 'REA Video：开头钩子',
    })
  }
  for (const beat of beats) {
    if (!['hook', 'turn', 'payoff'].includes(beat.role)) continue
    const why = (beat.points || []).join(en ? ' ' : '；')
    if (!why) continue
    if (viral.some(row => row.why === why)) continue
    viral.push({
      start: beat.start,
      end: beat.end,
      label: viralLabels[beat.role],
      quote: '',
      why,
      evidence: en ? 'REA Video narrative line' : 'REA Video 叙事线',
    })
  }
  for (const highlight of story.highlights || []) {
    const range = parseTimeRange(highlight)
    if (!range) continue
    if (viral.some(row => Math.abs(row.start - range.start) < 0.2 && Math.abs(row.end - range.end) < 0.2)) continue
    viral.push({
      start: range.start,
      end: range.end,
      label: en ? 'Highlight' : '高光手法',
      quote: '',
      why: highlight,
      evidence: en ? 'REA Video: highlights' : 'REA Video：核心看点',
    })
  }
  if (!viral.length && story.summary) {
    viral.push({
      start: 0,
      end: total > 0 ? Math.min(total, 5) : 5,
      label: en ? 'Opening' : '开头',
      quote: '',
      why: story.summary,
      evidence: en ? 'REA Video: summary' : 'REA Video：一句话概括',
    })
  }
  const resonance = []
  const marker = /(你|我|我们|谁懂|其实|有没有|是不是|原来|终于|孤独|焦虑|难过|开心|害怕|累了|委屈|共鸣|感同身受|you|your|we |our |i |me |finally|actually|lonely|anxious|scared|tired)/i
  const candidates = speech
    .filter(line => marker.test(line.text))
    .map(line => ({ line, score: (line.text.match(new RegExp(marker.source, 'gi')) || []).length * 2 + Math.min(3, line.text.length / 25) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
  for (const { line } of candidates) {
    resonance.push({
      start: line.start,
      end: line.end,
      label: en ? 'Recognition' : '被说中',
      quote: line.text,
      why: en ? 'First/second-person wording names a situation the viewer knows; it invites “that’s me” recognition.' : '用第一 / 第二人称直接说中观众的处境，容易触发「这就是我」的认同。',
    })
  }
  if (!resonance.length) {
    for (const beat of beats.filter(row => row.role === 'mood' || row.role === 'cta').slice(0, 2)) {
      const why = (beat.points || []).join(en ? ' ' : '；')
      if (why) resonance.push({ start: beat.start, end: beat.end, label: beat.roleLabel || roleLabel(beat.role, lang), quote: '', why })
    }
  }
  const structure = beats.length
    ? beats.map(beat => ({
      start: beat.start,
      end: beat.end,
      label: beat.roleLabel || roleLabel(beat.role, lang),
      description: (beat.points || []).join(en ? ' ' : '；') || beat.roleLabel || '',
    })).filter(row => row.description)
    : [{
      start: 0,
      end: total > 0 ? total : 1,
      label: en ? 'Whole video' : '全片',
      description: story.summary || rea?.summary?.verdict || '',
    }].filter(row => row.description)
  const expression = []
  if (rea?.summary?.shots) {
    expression.push({
      aspect: en ? 'Editing pace' : '剪辑节奏',
      detail: en
        ? `${rea.summary.shots} shots, ${number(rea.summary.avgShotS)}s each on average.`
        : `${rea.summary.shots} 个镜头，平均 ${number(rea.summary.avgShotS)} 秒一个。`,
    })
  }
  for (const line of (rea?.packaging?.summary || []).slice(0, 2)) {
    expression.push({ aspect: en ? 'Packaging' : '包装', detail: line })
  }
  for (const line of (rea?.story?.highlights || []).slice(0, 2)) {
    expression.push({ aspect: en ? 'What works' : '可学的手法', detail: line })
  }
  const audio = rea?.audio
  if (audio?.hasAudio) {
    const bits = []
    if (audio.voice) bits.push(en ? 'voice present' : '有人声')
    if (audio.music) bits.push(audio.tempoBpm ? `${audio.tempoBpm} BPM` : (en ? 'music present' : '有配乐'))
    if (audio.beatSynced) bits.push(en ? 'cuts land on beats' : '切镜卡在节拍上')
    if (bits.length) expression.push({ aspect: en ? 'Sound' : '声音', detail: bits.join(en ? ', ' : '，') })
  }
  return {
    summary: story.summary || rea?.summary?.verdict || '',
    viral: viral.slice(0, 4),
    resonance: resonance.slice(0, 3),
    structure,
    expression: expression.slice(0, 6),
  }
}

/**
 * 只保留博主的展示字段；链接和平台在写库前由调用方重新解析。
 */
export function creatorPatch(raw) {
  const patch = {}
  if (typeof raw?.name === 'string') patch.name = text(raw.name, 80)
  if (typeof raw?.note === 'string') patch.note = text(raw.note, 600)
  if (typeof raw?.url === 'string') patch.url = text(raw.url, 2000)
  if (typeof raw?.avatar === 'string') patch.avatar = text(raw.avatar, 2000)
  return patch
}

export { sameCreator }
