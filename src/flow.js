// 帖子创作流程：六个阶段的状态推导与草稿切片。
// 纯函数，宿主、前端和测试共用；这里不拼界面文案，只给数据。

/** 一篇稿子从收集到出片的六个阶段，顺序就是界面里流程条的顺序。 */
export const FLOW_STAGES = [
  { id: 'collect', label: '收集', hint: '把短帖/片源关联到这篇稿子' },
  { id: 'decompose', label: '拆解', hint: '提炼观点，写下自己要说的核心命题' },
  { id: 'video', label: '视频稿', hint: '把命题拆成段落与画面：电影镜头 + 动效' },
  { id: 'voice', label: '配音', hint: '逐段配音，得到真实时长' },
  { id: 'revise', label: '修改', hint: '检查钩子/共情/爽点，按片段提修改' },
  { id: 'edit', label: '剪辑', hint: '交给 ChatCut 出片、审片' },
]

/** 逐段配音进度：ready 是有音频且不过期/未换版的段数。 */
export function voiceProgress(post) {
  const sections = post?.voiceScript?.sections
  if (!Array.isArray(sections)) return { total: 0, ready: 0 }
  let total = 0
  let ready = 0
  for (const section of sections) {
    for (const para of section?.paragraphs ?? []) {
      if (!String(para?.text ?? '').trim()) continue
      total += 1
      if (para.audio && !para.stale && !para.swapped) ready += 1
    }
  }
  return { total, ready }
}

/**
 * 六个阶段各自的完成状态，给流程条显示用。
 * done 是「这一步有产物」，不是质量评价。
 */
export function flowState(post) {
  const refs = Array.isArray(post?.inspirationIds) ? post.inspirationIds.length : 0
  const footage = Array.isArray(post?.footageIds) ? post.footageIds.length : 0
  const thesis = String(post?.thesis ?? '').trim()
  const draft = String(post?.draft ?? '').trim()
  const voice = voiceProgress(post)
  const segments = Array.isArray(post?.videoPlan?.segments) ? post.videoPlan.segments.length : 0
  const beats = Array.isArray(post?.lastPolish?.beats?.items) ? post.lastPolish.beats.items.length : 0
  return {
    collect: { done: refs > 0 || footage > 0, refs, footage },
    decompose: { done: Boolean(thesis || draft), thesis: Boolean(thesis), draft: Boolean(draft) },
    video: { done: Boolean(post?.videoCard?.raw) || segments > 0, segments },
    voice: { done: voice.total > 0 && voice.ready === voice.total, ...voice },
    revise: { done: Boolean(post?.lastPolish), beats },
    edit: { done: Boolean(post?.videoRender?.file), hasFilm: Boolean(post?.videoRender?.file) },
  }
}

/** 下一个该做的阶段：从前往后第一个没产物的步子；全都有产物时停在剪辑。 */
export function suggestedStage(post) {
  const state = flowState(post)
  for (const item of FLOW_STAGES) {
    if (!state[item.id]?.done) return item.id
  }
  return 'edit'
}

/**
 * 把稿子按非空行切成片段，返回原文区间，供「按片段修改」定位选区。
 * 行首行尾空白不包含在区间里；最多返回 80 段，避免超长稿子把面板撑爆。
 */
export function sliceDraft(text) {
  const source = String(text ?? '')
  const rows = []
  let offset = 0
  for (const raw of source.split('\n')) {
    const value = raw.trim()
    if (value) {
      const lead = raw.length - raw.trimStart().length
      rows.push({ no: rows.length + 1, start: offset + lead, end: offset + lead + value.length, text: value })
      if (rows.length >= 80) break
    }
    offset += raw.length + 1
  }
  return rows
}
