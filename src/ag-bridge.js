// Antigravity Pro（Gemini）视觉导演桥接层：
// 1) 生成结构化任务包（~/.dsh/media-desk/ag-handoff.json），供 Antigravity 里的视觉导演 Skill 零拷贝读取；
// 2) 自动同步 Antigravity 写入的视觉产物清单（~/.dsh/media-desk/ag-assets/<postId>.json），
//    无需重启 DeepSeek Harness、无 SQLite 锁冲突，刷新页面或出片时立刻生效。
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { projectOf } from './persona.js'
import { canvasOf } from './video-build.js'
import { buildVideoPlan } from './video-card.js'
import { groupSegments, mergeSegmentAssets, slotKey } from './segment-visual.js'

export function agAssetsDir(root) {
  return join(root, 'ag-assets')
}

export function handoffFile(root) {
  return join(root, 'ag-handoff.json')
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
export function buildHandoffPayload({ state, post, plan, root, filesDir, segKey = '' }) {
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

  const promptText = only
    ? `请用 media-desk-visual-director 只重做自媒体工作台帖子《${post?.title || '未命名'}》第 ${only.no} 段《${only.title}》的视觉（本段待生成：${pendingImg} 张空镜生图、${pendingMg} 段 SVG 过渡动画），产物写回工作台后我这边会只替换这一段。`
    : `请用 media-desk-visual-director 处理自媒体工作台帖子《${post?.title || '未命名'}》的视觉任务包（共 ${segments.length} 段；待生成：${pendingImg} 张空镜生图、${pendingMg} 段 SVG 过渡动画；${movieClips.length} 条电影切片可按需做 Gemini 审美复核）。请按段落逐段产出，每段单独一张卡，方便我逐段验收和重做，产物直接写回工作台并准备进 ChatCut 剪辑。`

  return {
    version: 2,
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
    counts: { segments: segments.length, images: imgCount, motions: mgCount, pendingImages: pendingImg, pendingMotions: pendingMg, movieClips: movieClips.length },
    segments,
    visualNeeds: needs,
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
      const assets = {}
      for (const [k, v] of Object.entries(data?.visualAssets ?? {})) {
        const norm = normalizeVisualAsset(v)
        if (norm) assets[k] = norm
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
      if (!Object.keys(assets).length && !Object.keys(segmentVisuals).length && !Object.keys(picks).length && !Object.keys(visualIndexes).length) continue
      patches.push({ postId, updatedAt: updatedAt || new Date().toISOString(), assets, segmentVisuals, picks, visualIndexes })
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
    if (Object.keys(patch.assets).length) {
      post.visualAssets = { ...(post.visualAssets ?? {}), ...patch.assets }
    }
    if (Object.keys(patch.segmentVisuals ?? {}).length) {
      post.segmentVisuals = mergeSegmentAssets(post.segmentVisuals ?? {}, patch.segmentVisuals)
    }
    if (Object.keys(patch.picks).length) {
      post.videoPicks = { ...(post.videoPicks ?? {}), ...patch.picks }
    }
    if (post.videoCard?.raw) {
      post.videoPlan = buildVideoPlan({
        raw: post.videoCard.raw,
        draft: post.draft ?? '',
        items: draftState.items ?? [],
        bindings: post.videoRefs ?? {},
        visualAssets: post.visualAssets ?? {},
        segmentVisuals: post.segmentVisuals ?? {},
      })
    }
    post.agSyncAt = patch.updatedAt
  }
  return draftState
}
