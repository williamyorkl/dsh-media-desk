// 段落级视觉卡：把「空镜生图 / SVG 动画」的生成单位从单个镜头提升到整段。
//
// 为什么不再按镜头挂：资产 key 原来是「段号-镜号」，卡片里前面任何一段增删一个镜头，
// 后面所有编号整体位移，已生成的图和已选好的电影入点就会错位到别的段落上。
//
// 现在分两层：
//   段落 → 用「口播文本」的哈希定位（改标题、挪段落都不影响）；
//   段内镜头 → 用「这一镜自己的画面描述」的哈希定位（不要在它前面插镜头，插了也不会串）。
// 只有真的改写某一镜的描述，才等于换了一个镜头，资产才跟着脱开——这是预期的。
//
// 本模块只做纯计算，不碰文件、不碰 store，方便单测。

/** 卡里镜头的三种去向。 */
export const KINDS = ['clip', 'image', 'motion']

/** 稳定的 8 位短哈希（FNV-1a），只用来区分段落/镜头，不做加密。 */
export function segHash(text) {
  const body = String(text ?? '')
  let hash = 0x811c9dc5
  for (let i = 0; i < body.length; i += 1) {
    hash ^= body.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0').slice(0, 8)
}

/** 段落的身份文本：口播是它的实名，标题只是标签。稿子一字不动，key 就不动。 */
function identityOf(segment) {
  const voice = String(segment?.voice ?? '').replace(/\s+/g, '').trim()
  if (voice) return voice
  return String(segment?.title ?? '').replace(/\s+/g, '').trim()
}

/**
 * 段落 key：`s3-9f2a1b7c`。跟着口播文本走，跟镜号无关。
 * @param {object} segment - plan 里的片段。
 * @returns {string} 稳定 key。
 */
export function segmentKey(segment) {
  const no = Number(segment?.no) || 0
  return `s${no}-${segHash(identityOf(segment))}`
}

/** 镜头自己的身份文本：哪一镜长什么样，就写在它的描述里。 */
function shotTextOf(shot) {
  return String(shot?.prompt || shot?.text || '').replace(/\s+/g, ' ').trim()
}

/**
 * 段内镜头 key：`h1a2b3c`。在它前面插一个镜头，不会把它顶走。
 * @param {object} shot - parseShots 出来的镜头。
 * @returns {string} 镜头 key。
 */
export function slotKey(shot) {
  return `h${segHash(shotTextOf(shot)).slice(0, 6)}`
}

/** 镜头种类只认三种，其余退回电影切片。 */
export function normalizeKind(kind) {
  return KINDS.includes(String(kind)) ? String(kind) : 'clip'
}

/** 新建一张空卡（还没有任何生成需求时）。 */
export function emptyRecord(segment) {
  return {
    key: segmentKey(segment),
    no: Number(segment?.no) || 0,
    hash: segHash(identityOf(segment)),
    title: String(segment?.title ?? ''),
    prompt: '',
    slots: {},
    at: '',
  }
}

/**
 * 段落 → 已存的卡。
 * 精确 key 优先；找不到再按「段号 + 同哈希」「段号 + 同标题」兜底，最后才按段号认领。
 * 这样改个错别字不会把整段素材丢掉，但换了内容也不会硬套到别的段落上。
 * @param {object} records - post.segmentVisuals。
 * @param {object} segment - plan 里的片段。
 * @returns {object|null} 段落卡或 null。
 */
export function recordFor(records, segment) {
  if (!records || typeof records !== 'object') return null
  const key = segmentKey(segment)
  if (records[key]) return records[key]
  const no = Number(segment?.no) || 0
  const title = String(segment?.title ?? '').trim()
  const sameNo = Object.values(records).filter(record => Number(record?.no) === no)
  if (!sameNo.length) return null
  const hash = segHash(identityOf(segment))
  const sameHash = sameNo.find(record => String(record?.hash ?? '') === hash)
  if (sameHash) return sameHash
  if (title) {
    const sameTitle = sameNo.find(record => String(record?.title ?? '').trim() === title)
    if (sameTitle) return sameTitle
  }
  return sameNo[0]
}

/**
 * 段内某一镜的卡槽。
 * 先按镜头自己的哈希找；老格式（数字键、或换了描述）再退回按位置认领。
 * @param {object} record - 段落卡。
 * @param {object} shot - 这一镜。
 * @param {number} index - 在段内的位置。
 * @returns {object|null} 卡槽。
 */
export function slotFor(record, shot, index) {
  const slots = record?.slots
  if (!slots) return null
  const key = slotKey(shot)
  if (slots[key]) return slots[key]
  const byIndex = slots[String(index)] ?? Object.values(slots).find(slot => Number(slot?.index) === Number(index))
  if (!byIndex) return null
  // 老数据（清单里只有数字键）没记描述，只能按位置认；记了描述却对不上，
  // 说明这一镜已经换过内容，不能硬把上一镜的图套上来。
  if (!byIndex.text) return byIndex
  return String(byIndex.text).replace(/\s+/g, ' ').trim() === shotTextOf(shot) ? byIndex : null
}

/** 用户在这一镜上手动改过的种类（没改过就是 null，用卡片原文里的判断）。 */
export function kindFor(record, shot, index) {
  const slot = slotFor(record, shot, index)
  return slot?.kind ? normalizeKind(slot.kind) : null
}

/** 这一镜已生成的资产。 */
export function assetFor(record, shot, index) {
  const slot = slotFor(record, shot, index)
  return slot?.asset?.file ? slot.asset : null
}

/** 段落这一句提示词：用户改过就用用户的，否则用画面原文（去掉标记符号）。 */
export function segmentPrompt(segment, record) {
  const saved = String(record?.prompt ?? '').trim()
  if (saved) return saved
  return String(segment?.picture ?? '')
    .replace(/[【[]\s*(?:生图|空镜图|插画|静帧|SVG动画|SVG动效|动画|动效|MG)\s*[:：]\s*([^】\]]*)[】\]]/gi, '$1')
    .replace(/[【】[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

/** 段落里是否真的有要生成的东西。 */
export function needsGeneration(segment, record) {
  return (segment?.shots ?? []).some((shot, index) => normalizeKind(kindFor(record, shot, index) ?? shot.kind) !== 'clip')
}

/**
 * 改一张卡：只认 prompt / 某一镜的 kind、挂资产、清资产。
 * @param {object} record - 原卡（可为 null）。
 * @param {object} segment - 对应片段。
 * @param {object} patch - {prompt?, style?, slot?: number, kind?, asset?, clearAsset?}
 * @returns {object} 新卡；不认识的内容原样保留。
 */
export function patchRecord(record, segment, patch) {
  const base = record ? { ...record, slots: { ...(record.slots ?? {}) } } : emptyRecord(segment)
  if (!base.key) base.key = segmentKey(segment)
  if (!base.no) base.no = Number(segment?.no) || 0
  if (!base.hash) base.hash = segHash(identityOf(segment))
  if (!base.title) base.title = String(segment?.title ?? '')
  if (typeof patch?.prompt === 'string') base.prompt = patch.prompt.slice(0, 600)
  if (typeof patch?.style === 'string') base.style = patch.style.slice(0, 300)
  const index = Number.isInteger(patch?.slot) ? patch.slot : null
  if (index !== null) {
    const shot = (segment?.shots ?? [])[index] ?? { text: `slot-${index}` }
    const key = slotKey(shot)
    // 换了描述时，把老位置上那份资产一并搬过来，不然界面上一改字图就没了
    const legacy = Object.entries(base.slots).find(([slotId, slot]) => Number(slot?.index) === index && slotId !== key)
    const slot = { ...(base.slots[key] ?? {}), ...(legacy?.[1] ?? {}) }
    if (legacy) delete base.slots[legacy[0]]
    slot.index = index
    slot.text = shotTextOf(shot).slice(0, 200)
    if (patch.kind !== undefined) slot.kind = normalizeKind(patch.kind)
    if (patch.clearAsset) delete slot.asset
    if (patch.asset && typeof patch.asset === 'object' && patch.asset.file) slot.asset = patch.asset
    base.slots[key] = slot
  }
  base.at = new Date().toISOString()
  return base
}

/**
 * 计划里的每个段落 + 它的卡 → 生成任务与界面都用这一份。
 * @param {object} plan - buildVideoPlan 的结果。
 * @param {object} records - post.segmentVisuals。
 * @returns {object[]} 段落视觉分组。
 */
export function groupSegments(plan, records) {
  return (plan?.segments ?? []).map((segment) => {
    const record = recordFor(records, segment)
    const shots = (segment.shots ?? []).map((shot, index) => {
      const kind = normalizeKind(kindFor(record, shot, index) ?? shot.kind)
      const asset = assetFor(record, shot, index) ?? (shot.visualAsset?.file ? shot.visualAsset : null)
      const nextAt = segment.shots[index + 1]?.atMs ?? segment.endMs
      return {
        slot: slotKey(shot),
        index,
        kind,
        prompt: kind === 'clip' ? '' : String(shot.prompt || shot.text || '').slice(0, 400),
        text: String(shot.text ?? '').slice(0, 400),
        material: String(shot.material ?? ''),
        atMs: Number(shot.atMs) || 0,
        durationMs: Math.max(1500, nextAt - (Number(shot.atMs) || 0)),
        effect: String(shot.effect ?? ''),
        asset,
        ready: Boolean(asset?.file),
      }
    })
    return {
      key: record?.key || segmentKey(segment),
      no: Number(segment.no) || 0,
      title: String(segment.title ?? ''),
      voice: String(segment.voice ?? '').slice(0, 200),
      atMs: Number(segment.startMs) || 0,
      endMs: Number(segment.endMs) || 0,
      prompt: segmentPrompt(segment, record),
      style: String(record?.style ?? ''),
      shots,
      needs: shots.filter(shot => shot.kind !== 'clip'),
    }
  })
}

/**
 * 卡片原文没有写生成标记、但用户在界面上把某一镜改成了生图/动效时，
 * 让 plan 带上这个改动，界面、出片、任务包才是一致的。
 * @param {object[]} shots - parseShots 的结果。
 * @param {object|null} record - 段落卡。
 * @returns {object[]} 覆盖过 kind 的镜头。
 */
export function withKindOverrides(shots, record) {
  return (shots ?? []).map((shot, index) => {
    const kind = kindFor(record, shot, index)
    if (!kind || kind === shot.kind) return shot
    // 从电影切成生成：片名不再成立，免得被当成缺素材
    if (kind !== 'clip') return { ...shot, kind, material: '', inherited: false }
    return { ...shot, kind }
  })
}

/**
 * 老格式兼容：把所有卡摊平成 `段号-镜号 → 资产` 的表，
 * 给还没改成读卡的地方（出片、旧任务包）用。
 * @param {object} records - post.segmentVisuals。
 * @returns {object} 扁平资产表。
 */
export function flattenAssets(records) {
  const out = {}
  for (const record of Object.values(records ?? {})) {
    if (!record?.no) continue
    for (const slot of Object.values(record.slots ?? {})) {
      if (!slot?.asset?.file) continue
      const index = Number.isInteger(slot.index) ? slot.index : 0
      out[`${record.no}-${index}`] = slot.asset
    }
  }
  return out
}

/**
 * 把 Antigravity 写回来的产物并进段落卡。
 * 键是 handoff 里发出去的 `slot`（镜头哈希），也认老的数字镜号。
 * @param {object} records - 当前 post.segmentVisuals。
 * @param {object} incoming - manifest 里的 segmentVisuals，资产已规范化。
 * @returns {object} 合并后的新表。
 */
export function mergeSegmentAssets(records, incoming) {
  const next = { ...(records ?? {}) }
  for (const [key, entry] of Object.entries(incoming ?? {})) {
    if (!entry || typeof entry !== 'object') continue
    const base = next[key]
      ? { ...next[key], slots: { ...(next[key].slots ?? {}) } }
      : { key, no: 0, hash: '', title: '', prompt: '', slots: {}, at: '' }
    const assets = entry.assets && typeof entry.assets === 'object' ? entry.assets : null
    const slots = entry.slots && typeof entry.slots === 'object' ? entry.slots : null
    if (assets) {
      for (const [slotId, asset] of Object.entries(assets)) {
        if (!asset?.file) continue
        base.slots[slotId] = { ...(base.slots[slotId] ?? {}), asset }
      }
    }
    if (slots) {
      for (const [slotId, slot] of Object.entries(slots)) {
        if (!slot || typeof slot !== 'object') continue
        const merged = { ...(base.slots[slotId] ?? {}) }
        if (slot.kind) merged.kind = normalizeKind(slot.kind)
        if (slot.asset?.file) merged.asset = slot.asset
        base.slots[slotId] = merged
      }
    }
    if (typeof entry.prompt === 'string' && entry.prompt.trim()) base.prompt = entry.prompt.slice(0, 600)
    if (entry.no) base.no = Number(entry.no) || base.no
    if (entry.hash) base.hash = String(entry.hash)
    if (entry.title) base.title = String(entry.title)
    base.at = String(entry.updatedAt || entry.at || new Date().toISOString())
    next[key] = base
  }
  return next
}
