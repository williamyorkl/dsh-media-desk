// Antigravity 成果导入：把导出目录里的 Markdown 分回两个功能区——
// 视频稿 → 帖子正文；视频镜头分镜稿 → 「视频稿」面板（剪辑卡，继续解析成镜头表）。
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { parseCard } from './video-card.js'
import { AG_BACKGROUND_FILE, AG_PROMPT_FILE } from './antigravity.js'

export const AG_IMPORT_MAX_BYTES = 2_000_000
const MAX_DEPTH = 3
const MAX_FILES = 200
const INPUT_FILES = new Set([AG_PROMPT_FILE, AG_BACKGROUND_FILE])

/** 导出时自己写进去的任务书 / 背景材料不是 Antigravity 的成果。 */
export function isAgInputFile(name) {
  return INPUT_FILES.has(basename(String(name ?? '')))
}

/** Markdown 行内格式转成稿子里的纯文本。 */
export function markdownText(value) {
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

/** Antigravity 在引用句后标的（素材 1 · 原文 / 00:23–00:31）不是口播正文。 */
export function withoutCitationNotes(value) {
  return String(value ?? '').replace(/[（(]\s*素材\s*\d+[^）)\n]*[）)]/g, '')
}

function cleanTitle(value) {
  return markdownText(value)
    .replace(/^《([^》]+)》\s*/, '$1')
    .replace(/[：:]\s*(?:口播)?(?:视频)?分(?:镜|镜头)(?:与素材规划|脚本|稿)?\s*$/, '')
    .replace(/\s*(?:口播)?(?:视频)?分(?:镜|镜头)(?:与素材规划|脚本|稿)?\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

/** 去掉 Markdown 里的「引用清单」附录，正文只留能直接念的稿子。 */
function withoutCitationSection(text) {
  const lines = String(text ?? '').split('\n')
  const kept = []
  for (const line of lines) {
    if (/^\s*(?:#{1,6}\s*)?(?:引用清单|引用来源|参考引用|参考来源|素材引用|引文清单)\s*[:：]?\s*$/.test(line)) break
    kept.push(line)
  }
  return kept.join('\n')
}

/** 把稿子的空行收一收：段落之间只留一个空行。 */
function normalizeParagraphs(text) {
  return String(text ?? '')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 解析「视频稿」：
 * 1) 分镜稿里每段的「口播正文」拼起来；
 * 2) 初稿 Markdown 去掉标题、引用清单和素材标注。
 * @param {string} markdown - Antigravity 写出来的 Markdown。
 * @returns {{title: string, text: string, source: 'segments'|'body'}} 标题、纯文本口播稿和来源。
 */
export function parseVideoScriptMarkdown(markdown) {
  const raw = String(markdown ?? '').replace(/\r\n?/g, '\n')
  const card = parseCard(raw)
  const heading = (raw.match(/^\s*#\s+(.+)$/m) ?? [])[1] ?? ''
  const title = cleanTitle(card.title || heading)

  if (card.segments.length) {
    const voices = card.segments
      .map(segment => withoutCitationNotes(markdownText(segment.voice ?? '')).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    if (voices.length) return { title, text: normalizeParagraphs(voices.join('\n\n')), source: 'segments' }
  }

  let body = raw.replace(/^\s*#\s+[^\n]*(?:\n|$)/, '')
  body = withoutCitationSection(body)
  body = body.replace(/^\s*(?:---+|\*\*\*+)\s*$/gm, '')
  body = markdownText(body)
  body = withoutCitationNotes(body)
  body = body.replace(/^\s*(?:[-*+]\s+)/gm, '')
  return { title, text: normalizeParagraphs(body), source: 'body' }
}

/**
 * 解析「视频镜头分镜稿」：认标准剪辑卡，也认 Antigravity 的
 * 「### 第 N 段 · 标题 + - **口播正文** + - **画面拆分建议**」写法。
 * @param {string} markdown - 分镜 Markdown。
 * @returns {{markdown: string, card: object, hasStoryboard: boolean}} 原文、解析结果和是否识别到分镜。
 */
export function parseStoryboardMarkdown(markdown) {
  const raw = String(markdown ?? '')
  const card = parseCard(raw)
  return { markdown: raw, card, hasStoryboard: card.segments.length > 0 }
}

/** 导入面板里展示的一份 Markdown 及它能导入到哪些功能区。 */
export function inspectAgMarkdown(markdown) {
  const script = parseVideoScriptMarkdown(markdown)
  const storyboard = parseStoryboardMarkdown(markdown)
  const hasScript = Boolean(script.text)
  const hasStoryboard = storyboard.hasStoryboard
  return {
    title: script.title,
    hasScript,
    hasStoryboard,
    segments: storyboard.card.segments.length,
    kind: hasScript && hasStoryboard ? 'both' : hasStoryboard ? 'storyboard' : hasScript ? 'script' : 'empty',
  }
}

function manifestPath(value) {
  return String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * 从指引文件（Prompt）里读交付物清单：
 * `<!-- media-desk-deliverables {"draft":"初稿-Antigravity.md","storyboard":"视频口播分镜脚本-Antigravity.md"} -->`
 * @param {string} markdown - 指引文件内容。
 * @returns {{draft?: string, storyboard?: string}} 视频稿 / 口播稿（分镜稿）的文件名。
 */
export function parseGuideDeliverables(markdown) {
  const hit = String(markdown ?? '').match(/<!--\s*media-desk-deliverables\s*([\s\S]*?)-->/i)
  if (!hit) return {}
  try {
    const data = JSON.parse(hit[1].trim())
    const draft = manifestPath(data?.draft ?? data?.videoScript ?? data?.video)
    const storyboard = manifestPath(data?.storyboard ?? data?.voiceScript ?? data?.voice ?? data?.shotScript)
    return {
      ...(draft ? { draft } : {}),
      ...(storyboard ? { storyboard } : {}),
    }
  } catch {
    return {}
  }
}

/** 读这篇帖子导出目录里的指引文件（含自动导入需要的文件清单）。 */
export async function readAgGuide(dirs = []) {
  for (const dir of dirs ?? []) {
    if (!dir) continue
    const file = join(dir, AG_PROMPT_FILE)
    try {
      const markdown = await readFile(file, 'utf8')
      return { path: file, ...parseGuideDeliverables(markdown) }
    } catch {}
  }
  return { path: '', draft: '', storyboard: '' }
}

function sameGuideFile(file, wanted) {
  const target = manifestPath(wanted)
  if (!target) return false
  const rel = manifestPath(file?.rel ?? '')
  return rel === target || basename(rel) === basename(target) || file?.name === basename(target)
}

function newestFirst(a, b) {
  return (Number(b?.mtimeMs) || 0) - (Number(a?.mtimeMs) || 0) || String(a?.name ?? '').localeCompare(String(b?.name ?? ''))
}

function bestBy(files, scoreOf) {
  return files
    .map(file => ({ file, score: scoreOf(file) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || newestFirst(a.file, b.file))[0]?.file ?? null
}

function draftScore(file) {
  const name = String(file?.name ?? '')
  let score = 0
  if (/初稿/i.test(name)) score += 8
  if (/视频稿/.test(name)) score += 5
  if (/口播稿/.test(name) && !/分镜|镜头/.test(name)) score += 2
  if (/分镜|镜头/.test(name)) score -= 7
  if (file.kind === 'script') score += 5
  else if (file.kind === 'both') score += 1
  if (!String(file.rel ?? '').includes('/')) score += 1
  return score
}

function storyboardScore(file) {
  const name = String(file?.name ?? '')
  let score = 0
  if (/分镜|镜头/.test(name)) score += 8
  if (/视频口播分镜/.test(name)) score += 5
  if (/口播稿/.test(name)) score += 3
  if (/初稿/.test(name)) score -= 8
  if (/视频稿/.test(name) && !/分镜|镜头/.test(name)) score -= 4
  if (file.kind === 'storyboard') score += 4
  else if (file.kind === 'both') score += 2
  if (!String(file.rel ?? '').includes('/')) score += 1
  return score
}

/**
 * 自动导入时从导出目录的 Markdown 里挑出对应的两份：
 * 先认指引文件里写明的文件名，找不到再按文件名和内容识别。
 * @param {object[]} files - listAgMarkdownFiles 的结果。
 * @param {{draft?: string, storyboard?: string}} [guide] - parseGuideDeliverables 的结果。
 * @returns {{draft: object|null, storyboard: object|null}} 视频稿文件和口播稿（分镜稿）文件。
 */
export function pickAutoImportFiles(files, guide = {}) {
  const list = Array.isArray(files) ? files : []
  const prescribedDraft = guide.draft ? list.find(file => sameGuideFile(file, guide.draft) && file.hasScript) : null
  const prescribedStoryboard = guide.storyboard ? list.find(file => sameGuideFile(file, guide.storyboard) && file.hasStoryboard) : null
  return {
    draft: prescribedDraft ?? bestBy(list.filter(file => file.hasScript), draftScore),
    storyboard: prescribedStoryboard ?? bestBy(list.filter(file => file.hasStoryboard), storyboardScore),
  }
}

function isAllowedPath(base, target) {
  const root = resolve(base)
  const full = resolve(target)
  return full === root || full.startsWith(`${root}${sep}`)
}

/** 把前端传来的绝对路径限制在允许的导出目录内。 */
export function resolveInsideDirs(dirs, target) {
  for (const dir of dirs ?? []) {
    if (isAllowedPath(dir, target)) return resolve(target)
  }
  return null
}

async function walkMarkdown(root, dir, depth, out) {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
  let entries = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) break
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkMarkdown(root, full, depth + 1, out)
      continue
    }
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (ext !== '.md' && ext !== '.markdown') continue
    if (isAgInputFile(entry.name)) continue
    try {
      const info = await stat(full)
      if (info.size > AG_IMPORT_MAX_BYTES) continue
      const markdown = await readFile(full, 'utf8')
      const meta = inspectAgMarkdown(markdown)
      out.push({
        name: entry.name,
        rel: relative(root, full),
        path: full,
        size: info.size,
        mtimeMs: info.mtimeMs,
        updatedAt: new Date(info.mtimeMs).toISOString(),
        ...meta,
      })
    } catch {}
  }
}

/**
 * 列出这篇帖子导出目录（含 Antigravity 生成时放进来的子目录）里的 Markdown。
 * @param {{dirs: string[]}} options - 允许查找的目录，按优先级排列。
 * @returns {Promise<object[]>} 最近修改的排前面。
 */
export async function listAgMarkdownFiles({ dirs = [] } = {}) {
  const out = []
  const seen = new Set()
  for (const dir of dirs) {
    if (!dir || !existsSync(dir) || seen.has(resolve(dir))) continue
    seen.add(resolve(dir))
    await walkMarkdown(resolve(dir), resolve(dir), 0, out)
  }
  // 同一个文件可能在旧、新两个目录里各出现一次（改标题前 / 后）
  const byPath = new Map()
  for (const file of out) byPath.set(resolve(file.path), file)
  return [...byPath.values()].sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))
}
