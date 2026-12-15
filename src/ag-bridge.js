// Antigravity Pro（Gemini）视觉导演桥接层：
// 1) 生成结构化任务包（~/.dsh/media-desk/ag-handoff.json），供 Antigravity 里的视觉导演 Skill 零拷贝读取；
// 2) 自动同步 Antigravity 写入的视觉产物清单（~/.dsh/media-desk/ag-assets/<postId>.json），
//    无需重启 DeepSeek Harness、无 SQLite 锁冲突，刷新页面或出片时立刻生效。
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { projectOf } from './persona.js'
import { canvasOf } from './video-build.js'
import { buildVideoPlan } from './video-card.js'
import { groupSegments, mergeSegmentAssets, segmentKey, slotKey } from './segment-visual.js'
import { normalizeFilmSpecs } from './film-fetch.js'
import { normalizeCaptionSpec } from './caption-spec.js'
import { voiceMarks } from './voice.js'

export function agAssetsDir(root) {
  return join(root, 'ag-assets')
}

export function handoffFile(root) {
  return join(root, 'ag-handoff.json')
}

/**
 * 从镜头表里找“可能提到了电影/影视作品”的段落。
 * 这只是给视觉导演的线索：最终由 Antigravity 通读视频稿后判断是否真的是电影引用。
 * 判定故意保守，只认电影素材/影视作品/片名+电影语境，不把普通“电影感”画面都拦下来。
 * @param {object} plan - buildVideoPlan 的结果。
 * @returns {object[]} 疑似电影引用段落。
 */
export function filmReferenceHints(plan) {
  const FILM_TERM = /电影素材|电影片段|电影镜头|影视作品|影视剧|电影\s*[《「]|影片\s*[《「]|电影或影视|影视改编|电视剧|院线片|纪录片/
  return (plan?.segments ?? []).map((segment) => {
    const shots = segment.shots ?? []
    const context = [
      segment.title,
      segment.picture,
      segment.voice,
      segment.visualPrompt,
      ...shots.map(shot => `${shot.prompt || ''} ${shot.text || ''}`),
    ].filter(Boolean).join('\n')
    if (!context) return null
    const works = context.match(/《[^》]{1,40}》/g) ?? []
    const filmTerm = FILM_TERM.test(context)
    const filmish = /电影|影视|影片/.test(context)
    if (!filmTerm && !(works.length && filmish)) return null
    const evidence = context
      .match(/.{0,60}(?:电影素材|电影片段|电影镜头|影视作品|影视剧|电影\s*[《「]|影片\s*[《「]|电影或影视|电影感|影视|影片).{0,100}/)
      ?.[0]
      ?.replace(/\s+/g, ' ')
      ?.trim() || context.slice(0, 240)
    return {
      segmentKey: segment.visualKey || '',
      no: segment.no,
      title: segment.title || '',
      evidence,
    }
  }).filter(Boolean)
}

/** 规范化单条视觉资产（生图静帧 / SVG+GSAP 动效 / 渲染动画片段）。 */
export function normalizeVisualAsset(raw) {
  if (!raw || typeof raw !== 'object') return null
  const file = String(raw.file ?? '').trim()
  if (!file) return null
  const kind = ['image', 'motion', 'video', 'svg'].includes(String(raw.kind)) ? String(raw.kind) : 'image'
  return {
    kind,
    file: file.slice(0, 500),
    source: String(raw.source || 'antigravity').trim().slice(0, 40),
    model: String(raw.model || '').trim().slice(0, 60),
    prompt: String(raw.prompt || '').trim().slice(0, 500),
    width: Number.isFinite(Number(raw.width)) ? Math.round(Number(raw.width)) : 0,
    height: Number.isFinite(Number(raw.height)) ? Math.round(Number(raw.height)) : 0,
    durationMs: Number.isFinite(Number(raw.durationMs)) ? Math.round(Number(raw.durationMs)) : 0,
    at: String(raw.at || new Date().toISOString()),
  }
}

/**
 * 为当前帖子打包 Antigravity Pro 视觉导演任务单。
 * @param {{state: object, post: object, plan: object, root: string, filesDir: string}} input
 * @returns {object} 可落盘的 handoff 任务包与一键提示词。
 */
export function buildHandoffPayload({ state, post, plan, root, filesDir, segKey = '', reviewFrames = [], reviewOverride = null }) {
  const project = projectOf(state, post)
  const items = state?.items ?? []
  const byId = new Map(items.map(item => [item.id, item]))
  const canvas = canvasOf(plan?.global?.aspect)
  const records = post?.segmentVisuals ?? {}

  // 给每个生图/动画需求附带相邻电影镜头的缩略图路径，方便 Gemini / Nano Banana 3 对齐胶片色调
  const needs = []
  let lastThumb = ''
  for (const segment of plan?.segments ?? []) {
    for (let i = 0; i < (segment.shots ?? []).length; i += 1) {
      const shot = segment.shots[i]
      const key = `${segment.no}-${shot.index}`
      if (shot.kind === 'clip' && shot.materialItemId) {
        const item = byId.get(shot.materialItemId)
        const scene = item?.visualIndex?.scenes?.[0]
        const thumb = scene?.thumb || item?.clip?.video?.poster || ''
        if (thumb) lastThumb = thumb
        continue
      }
      if (shot.kind === 'image' || shot.kind === 'motion') {
        const nextAt = segment.shots[i + 1]?.atMs ?? segment.endMs
        // 段落级资产按段落 key 挂在 visualAssets 上，plan 已把它落到这一镜的 visualAsset
        const existing = shot.visualAsset ?? post?.visualAssets?.[key] ?? null
        needs.push({
          key,
          segmentKey: segment.visualKey || '',
          slot: slotKey(shot),
          index: i,
          kind: shot.kind,
          segmentNo: segment.no,
          segmentTitle: segment.title,
          voice: String(segment.voice || '').slice(0, 200),
          trigger: shot.trigger || '',
          prompt: shot.prompt || shot.text,
          atMs: shot.atMs,
          durationMs: Math.max(1800, nextAt - shot.atMs),
          referenceThumb: lastThumb,
          ready: Boolean(existing?.file),
          currentAsset: existing,
        })
      }
    }
  }

  const usedClipIds = [...new Set((plan?.segments ?? []).flatMap(s => (s.shots ?? []).filter(sh => sh.kind === 'clip' && sh.materialItemId).map(sh => sh.materialItemId)))]
  const movieClips = usedClipIds.map(id => {
    const item = byId.get(id)
    return {
      id,
      alias: item?.alias || '',
      title: item?.title || '',
      indexed: Boolean(item?.visualIndex?.scenes?.length),
      sceneCount: item?.visualIndex?.scenes?.length ?? 0,
      sampleThumbs: (item?.visualIndex?.scenes ?? []).slice(0, 6).map(s => ({ t: s.start, thumb: s.thumb, desc: s.desc || '' })),
    }
  })

  // 段落级任务：一段一张卡，用户可以只重做其中一段
  const grouped = groupSegments(plan, records)
  const planByKey = new Map((plan?.segments ?? []).map(segment => [segment.visualKey || segmentKey(segment), segment]))
  const filmHints = filmReferenceHints(plan)
  const scopedFilmHints = filmHints.filter(hint => !segKey || hint.segmentKey === segKey)
  const segments = grouped
    .filter(group => !segKey || group.key === segKey)
    .map(group => ({
      key: group.key,
      no: group.no,
      title: group.title,
      voice: group.voice,
      atMs: group.atMs,
      durationMs: Math.max(0, group.endMs - group.atMs),
      prompt: group.prompt,
      picture: String(planByKey.get(group.key)?.picture ?? ''),
      style: group.style || String(plan?.global?.style || ''),
      referenceThumb: needs.find(need => need.segmentNo === group.no)?.referenceThumb ?? lastThumb,
      shots: group.shots.map(shot => ({
        slot: shot.slot,
        kind: shot.kind,
        prompt: shot.prompt,
        text: shot.text,
        material: shot.material,
        atMs: shot.atMs,
        durationMs: shot.durationMs,
        ready: shot.ready,
        asset: shot.asset,
      })),
      needs: group.needs.map(shot => ({
        slot: shot.slot,
        kind: shot.kind,
        prompt: shot.prompt,
        atMs: shot.atMs,
        durationMs: shot.durationMs,
        ready: shot.ready,
      })),
    }))
  const scopedNeeds = needs.filter(need => !segKey || need.segmentKey === segKey)

  const imgCount = scopedNeeds.filter(n => n.kind === 'image').length
  const mgCount = scopedNeeds.filter(n => n.kind === 'motion').length
  const pendingImg = scopedNeeds.filter(n => n.kind === 'image' && !n.ready).length
  const pendingMg = scopedNeeds.filter(n => n.kind === 'motion' && !n.ready).length
  const only = segKey ? segments[0] : null

  const filmRule = '硬性规则：本片凡是提到任何电影/影视作品（片名、角色、桥段、改编作品都算），都必须作为电影切片并写入 filmSpecs；禁止用生图、SVG 或「电影感 AI 静帧」替代。版本/年份/桥段未定的，由你（视觉导演）先查证并选定最合适的影视版本，写清理由与检索词；不要把这个决定留给下游猜。优先找真正的正片具体桥段，不要用预告片、花絮、解说或混剪冒充桥段；如果所选版本只有预告片，由你换一个有正片场景的版本或明确报告缺片。工作台会在 filmSpecs 写回后据此搜索 YouTube 并下载。'
  const filmScan = scopedFilmHints.length
    ? `先处理 ${scopedFilmHints.length} 处疑似电影/影视引用（见 filmReferenceCandidates；它们只是线索，以你通读 videoDraft 和全部 segments 后的判断为准）。即使某段目前已有生图/动效，也必须先裁定电影并让电影切片优先。`
    : '先通读 videoDraft 和全部 segments，逐段扫描所有电影/影视作品引用（这次没有机器提示）；如有，必须先做电影裁定，再做其余生图/动效。'
  const globalReview = !segKey && post?.videoReview?.notes ? post.videoReview : null
  const review = reviewOverride?.notes ? reviewOverride : globalReview
  const segmentReview = Boolean(segKey && review)
  const captionSpec = normalizeCaptionSpec(post?.captionSpec)
  const captionRule = !segKey
    ? '并必须回传 captionSpec（字幕样式、位置、视觉安全区），这是成片审美的一部分。格式见 SKILL.md 的电影/动效之后的「captionSpec」小节，用 desk_bridge.py caption 写入。'
    : ''
  const reviewRule = review
    ? segmentReview
      ? `本轮是第 ${only?.no ?? '?'} 段的定向审片返工：只改这一段、只替换这一段的视觉，其余段不要动。先读 reviewFeedback.notes，再用 read_file 看 reviewFrames 里本段的成片样张（共 ${reviewFrames.length} 张），不要把 ready=true 当成不需要改。按反馈重做本段；本段要一屏一主体、9:16 不塞多列观点、动效覆盖本段时长并持续运动、素材避开字幕安全区。不用重交 captionSpec，也不要重做电影段或其他段。完成后用 desk_bridge.py reply --post ${post?.id || ''} --segment-key ${segKey} --notes "..." 写回本段修改说明。`
      : `本轮是成片审片返工，不是补缺：先读 reviewFeedback.notes 和 reviewFrames 里的成片样张（共 ${reviewFrames.length} 张，每段多个时间点，用 read_file 逐张看），不要把 visualNeeds.ready=true 当成不需要改。按反馈重做有问题的图片/动效；电影段如果没被点名就保留。每段要一屏一主体、9:16 不塞多列观点、动效必须持续运动到段落结束、素材避开 captionSpec.safeArea。完成后用 desk_bridge.py reply --post ${post?.id || ''} --notes "..." 把修改说明写回 manifest（哪些段替换、每段改了什么、captionSpec 为何这样定、哪些保留），工作台会一键导入并显示。`
    : ''
  const filmDirective = review
    ? '电影/影视裁定沿用 existingFilmSpecs，除非审片反馈点名电影段；不要无端改判或重做电影。'
    : `${filmScan}${filmRule}`
  const promptText = only
    ? segmentReview
      ? `请用 media-desk-visual-director 只改自媒体工作台帖子《${post?.title || '未命名'}》第 ${only.no} 段《${only.title}》的视觉，产物写回后我这边只替换这一段。${reviewRule}${filmDirective}`
      : `请用 media-desk-visual-director 只重做自媒体工作台帖子《${post?.title || '未命名'}》第 ${only.no} 段《${only.title}》的视觉（本段待生成：${pendingImg} 张空镜生图、${pendingMg} 段 SVG 过渡动画）。${filmScan}${filmRule}产物写回工作台后我这边会只替换这一段。`
    : `请用 media-desk-visual-director 处理自媒体工作台帖子《${post?.title || '未命名'}》的视觉任务包（共 ${segments.length} 段；待生成：${pendingImg} 张空镜生图、${pendingMg} 段 SVG 过渡动画；${movieClips.length} 条已下载电影切片可按需做 Gemini 审美复核）。${reviewRule}${filmDirective}${captionRule}电影裁定完成后，再按段落产出剩余生图/动效，每段单独一张卡，方便逐段验收和重做，产物直接写回工作台并准备进 ChatCut 剪辑。`

  return {
    version: 4,
    scope: segKey ? 'segment' : 'all',
    scopeKey: segKey || '',
    generatedAt: new Date().toISOString(),
    postId: post?.id || '',
    postTitle: post?.title || '',
    projectId: project?.id || '',
    projectName: project?.name || '',
    persona: project?.persona ?? null,
    aspect: plan?.global?.aspect || '9:16',
    canvas,
    styleNote: plan?.global?.style || '',
    filesDir,
    manifestPath: join(agAssetsDir(root), `${String(post?.id || 'post').replace(/[^\w-]/g, '')}.json`),
    counts: { segments: segments.length, images: imgCount, motions: mgCount, pendingImages: pendingImg, pendingMotions: pendingMg, movieClips: movieClips.length, filmCandidates: scopedFilmHints.length },
    videoDraft: String(post?.draft || '').slice(0, 20_000),
    existingFilmSpecs: Array.isArray(post?.filmSpecs) ? post.filmSpecs : [],
    filmReferenceCandidates: scopedFilmHints,
    reviewFeedback: review
      ? { notes: String(review.notes || '').slice(0, 4000), at: review.at || '', renderAt: review.renderAt || '', scope: segKey ? 'segment' : 'all', ...(segKey ? { segmentKey: segKey } : {}) }
      : null,
    reviewFrames: review ? reviewFrames : [],
    captionSpecRequired: !segKey,
    captionSpec: captionSpec || null,
    segments,
    visualNeeds: scopedNeeds,
    movieClips,
    promptText,
  }
}

/** 把任务包写到 ~/.dsh/media-desk/ag-handoff.json。 */
export async function writeHandoff(root, payload) {
  await mkdir(agAssetsDir(root), { recursive: true })
  const out = handoffFile(root)
  await writeFile(out, JSON.stringify(payload, null, 2), 'utf8')
  return out
}

/**
 * 扫描 ~/.dsh/media-desk/ag-assets/*.json，把 Antigravity Pro 写入的新图片/SVG动画/视觉选点
 * 合并进工作台 state（纯函数式探测 + 按需落库，没有更新时零写入）。
 * @param {string} root - ~/.dsh/media-desk 根目录。
 * @param {object} state - 当前工作台状态。
 * @returns {Promise<{changed: boolean, patches: object[]}>} 待合并的更新列表。
 */
export async function readPendingAgManifests(root, state) {
  const dir = agAssetsDir(root)
  let files = []
  try {
    files = (await readdir(dir)).filter(name => name.endsWith('.json'))
  } catch {
    return { changed: false, patches: [] }
  }
  const patches = []
  for (const name of files) {
    try {
      const data = JSON.parse(await readFile(join(dir, name), 'utf8'))
      const postId = String(data?.postId || name.replace(/\.json$/, ''))
      const post = (state?.posts ?? []).find(row => row.id === postId)
      if (!post) continue
      const updatedAt = String(data?.updatedAt || '')
      if (updatedAt && post.agSyncAt && Date.parse(updatedAt) <= Date.parse(post.agSyncAt)) continue
      const filmSpecs = normalizeFilmSpecs(data?.filmSpecs, [])
      const captionSpec = normalizeCaptionSpec(data?.captionSpec)
      const rawReply = data?.reviewReply
      const replyNotes = typeof rawReply === 'string'
        ? rawReply.trim()
        : String(rawReply?.notes ?? rawReply?.text ?? '').trim()
      const replyAt = rawReply && typeof rawReply === 'object' ? rawReply.at : ''
      const replySegmentKey = rawReply && typeof rawReply === 'object'
        ? String(rawReply.segmentKey || '').trim().slice(0, 60)
        : ''
      const reviewReply = replyNotes
        ? {
          notes: replyNotes.slice(0, 4000),
          at: String(replyAt || updatedAt || new Date().toISOString()),
          ...(replySegmentKey ? { segmentKey: replySegmentKey } : {}),
        }
        : null
      const assets = {}
      for (const [k, v] of Object.entries(data?.visualAssets ?? {})) {
        const norm = normalizeVisualAsset(v)
        if (norm) assets[k] = norm
      }
      // 电影裁定优先：被 Antigravity 指定了电影段落的旧生图/动效整段卡不能带回来。
      // 文件仍留在磁盘上可追溯，只是不再参与这一段的画面计划。
      for (const spec of filmSpecs) {
        if (spec.segmentKey) delete assets[spec.segmentKey]
      }
      // 段落卡格式：{ [segKey]: { prompt?, style?, assets: {slot: asset}, slots: {slot: {kind, asset}} } }
      const segmentVisuals = {}
      for (const [key, entry] of Object.entries(data?.segmentVisuals ?? {})) {
        if (!entry || typeof entry !== 'object') continue
        const normalized = { ...entry, assets: {}, slots: {} }
        for (const [slot, value] of Object.entries(entry.assets ?? {})) {
          const norm = normalizeVisualAsset(value)
          if (norm) normalized.assets[slot] = norm
        }
        for (const [slot, value] of Object.entries(entry.slots ?? {})) {
          if (!value || typeof value !== 'object') continue
          const slotAsset = value.asset ? normalizeVisualAsset(value.asset) : null
          normalized.slots[slot] = {
            ...(value.kind ? { kind: value.kind } : {}),
            ...(slotAsset ? { asset: slotAsset } : {}),
          }
        }
        if (!Object.keys(normalized.assets).length && !Object.keys(normalized.slots).length) continue
        segmentVisuals[key] = normalized
      }
      const picks = data?.videoPicks && typeof data.videoPicks === 'object' ? data.videoPicks : {}
      const visualIndexes = data?.visualIndexes && typeof data.visualIndexes === 'object' ? data.visualIndexes : {}
      if (!Object.keys(assets).length && !Object.keys(segmentVisuals).length && !Object.keys(picks).length && !Object.keys(visualIndexes).length && !filmSpecs.length && !captionSpec && !reviewReply) continue
      patches.push({ postId, updatedAt: updatedAt || new Date().toISOString(), assets, segmentVisuals, picks, visualIndexes, filmSpecs, captionSpec, reviewReply })
    } catch {}
  }
  return { changed: patches.length > 0, patches }
}

/** 把 readPendingAgManifests 读到的更新合并到 draftState（供 store.mutate 调用）。 */
export function applyAgPatches(draftState, patches) {
  for (const patch of patches ?? []) {
    for (const [itemId, vidx] of Object.entries(patch.visualIndexes ?? {})) {
      const item = (draftState.items ?? []).find(row => row.id === itemId)
      if (item && vidx?.scenes?.length) item.visualIndex = vidx
    }
    const post = (draftState.posts ?? []).find(row => row.id === patch.postId)
    if (!post) continue
    const visualStateBefore = {
      visualAssets: post.visualAssets,
      segmentVisuals: post.segmentVisuals,
      filmSpecs: post.filmSpecs,
    }
    if (Array.isArray(patch.filmSpecs) && patch.filmSpecs.length) {
      // 视觉导演可以原段改判（换版本、换桥段或换 alias）。同一段同一时间只能有一个决定，
      // 否则后续搜片/排镜头会同时保留新旧两个 filmSpec，旧决定还可能先匹配到这一段。
      const incomingKeys = new Set(patch.filmSpecs.map(spec => spec.segmentKey).filter(Boolean))
      const incomingAliases = new Set(patch.filmSpecs.map(spec => spec.alias).filter(Boolean))
      post.filmSpecs = [
        ...(post.filmSpecs ?? []).filter(
          spec => !incomingAliases.has(spec.alias) && !(spec.segmentKey && incomingKeys.has(spec.segmentKey)),
        ),
        ...patch.filmSpecs,
      ]
    }
    if (Object.keys(patch.assets).length) {
      post.visualAssets = { ...(post.visualAssets ?? {}), ...patch.assets }
    }
    // 电影是负责人选定的素材：清掉同一段旧的整段生图/动效，避免预览和后续任务再把它当成候选。
    for (const spec of patch.filmSpecs ?? []) {
      if (spec.segmentKey && post.visualAssets) delete post.visualAssets[spec.segmentKey]
    }
    if (Object.keys(patch.segmentVisuals ?? {}).length) {
      post.segmentVisuals = mergeSegmentAssets(post.segmentVisuals ?? {}, patch.segmentVisuals)
    }
    if (Object.keys(patch.picks).length) {
      post.videoPicks = { ...(post.videoPicks ?? {}), ...patch.picks }
    }
    if (patch.captionSpec) {
      post.captionSpec = patch.captionSpec
    }
    if (patch.reviewReply) {
      // Antigravity 这轮到底改了什么，跟着审片反馈一起落库；用户重新保存审片意见时会换掉整张
      // videoReview，旧回执自然清除，避免下一轮把上一轮的修改说明误当成新回复。
      if (patch.reviewReply.segmentKey) {
        const key = patch.reviewReply.segmentKey
        if (post.segmentReviews?.[key]) {
          post.segmentReviews = {
            ...post.segmentReviews,
            [key]: { ...post.segmentReviews[key], reply: patch.reviewReply },
          }
        }
      } else {
        post.videoReview = { ...(post.videoReview ?? {}), reply: patch.reviewReply }
      }
    }
    // 只有在视觉资产/电影裁定真的变了时才重排镜头；captionSpec、审片回执、选点或索引更新
    // 不应该把按真实配音排好的 plan 重建成“按字数估算”，否则界面会误报“成片是改稿前剪的”。
    // manifest 每次都会带上全部 visualAssets，必须比较前后内容，而不是看 patch 里有没有。
    const visualsChanged = !isDeepStrictEqual(visualStateBefore.visualAssets, post.visualAssets)
      || !isDeepStrictEqual(visualStateBefore.segmentVisuals, post.segmentVisuals)
      || !isDeepStrictEqual(visualStateBefore.filmSpecs, post.filmSpecs)
    if (visualsChanged && post.videoCard?.raw) {
      post.videoPlan = buildVideoPlan({
        raw: post.videoCard.raw,
        draft: post.draft ?? '',
        items: draftState.items ?? [],
        marks: voiceMarks(post.voiceScript),
        bindings: post.videoRefs ?? {},
        visualAssets: post.visualAssets ?? {},
        segmentVisuals: post.segmentVisuals ?? {},
        filmSpecs: post.filmSpecs ?? [],
      })
    }
    post.agSyncAt = patch.updatedAt
  }
  return draftState
}
