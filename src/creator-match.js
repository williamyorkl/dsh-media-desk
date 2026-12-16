// 把已有灵感关联到博主：先比内容里出现的名字/账号，再给小红书、YouTube 补作者信息。
import { extractUrl } from './url.js'
import { parseLink } from './creator.js'
import { fetchXhsPostAuthor, fetchYouTubeAuthor } from './creator-profile.js'
import { tr } from './i18n.js'

const MAX_HYDRATE = 30
const HYDRATE_CONCURRENCY = 4
const HYDRATE_BUDGET_MS = 12_000

function normName(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s@._\-·•'’"]+/g, '')
}

function normHandle(value) {
  return String(value ?? '').trim().toLowerCase().replace(/^@+/, '')
}

function transcriptText(transcript) {
  if (!transcript) return ''
  if (typeof transcript === 'string') return transcript
  const parts = [transcript.text]
  for (const key of ['segments', 'lines']) {
    for (const row of Array.isArray(transcript[key]) ? transcript[key] : []) {
      if (row?.text) parts.push(row.text)
    }
  }
  return parts.filter(Boolean).join('\n')
}

function articleText(article) {
  if (!article) return ''
  const parts = [article.title, article.author, article.summary]
  for (const block of Array.isArray(article.blocks) ? article.blocks : []) {
    if (block?.text) parts.push(block.text)
  }
  return parts.filter(Boolean).join('\n')
}

function insightText(insight) {
  if (!insight) return ''
  const parts = [insight.core]
  for (const row of insight.viewpoints ?? []) parts.push(row?.point, row?.why)
  for (const row of insight.knowledge ?? []) parts.push(row?.title, row?.detail)
  for (const row of insight.ideas ?? []) parts.push(row?.title, row?.hook)
  return parts.filter(Boolean).join('\n')
}

/** 一条灵感里所有可供匹配的文字。 */
export function itemMatchText(item) {
  const parts = [
    item.title, item.body, item.url, item.source,
    ...(Array.isArray(item.tags) ? item.tags : []),
    item.clip?.title, item.clip?.text, item.clip?.summary, item.clip?.sourceUrl,
    item.clip?.ocr?.text, transcriptText(item.clip?.transcript), articleText(item.clip?.article),
    item.author?.name, item.author?.handle, insightText(item.insight),
  ]
  return parts.filter(Boolean).join('\n')
}

export function itemSourceUrl(item) {
  const fromFields = [item.url, item.clip?.sourceUrl].filter(Boolean)
  if (fromFields.length) return fromFields[0]
  return extractUrl(`${item.title ?? ''}\n${item.body ?? ''}`)
}

export function itemPlatform(item, url = itemSourceUrl(item)) {
  const fromLink = url ? parseLink(url)?.platform : ''
  if (fromLink && fromLink !== 'web') return fromLink
  return item.clip?.platform || item.platform || fromLink || 'web'
}

/** 已知道的作者：剪藏存下来的 author，或公众号文章的作者。 */
export function knownAuthor(item) {
  if (item?.author && (item.author.name || item.author.id || item.author.handle)) return item.author
  const author = String(item?.clip?.article?.author ?? '').trim()
  if (author) return { platform: 'wechat', id: '', handle: '', name: author, url: '' }
  return null
}

function creatorNameSet(creator) {
  return new Set([creator?.name, creator?.profileName].map(normName).filter(name => name.length >= 2))
}

function authorMatchesCreator(author, creator) {
  if (!author || !creator) return false
  const names = creatorNameSet(creator)
  const authorName = normName(author.name)
  if (authorName && names.has(authorName)) return true
  const samePlatform = !author.platform || !creator.platform || author.platform === creator.platform
  if (!samePlatform) return false
  const creatorHandle = normHandle(creator.handle)
  if (!creatorHandle) return false
  return [author.id, author.handle].some(value => normHandle(value) === creatorHandle)
}

/**
 * 找到这条灵感和这个博主的依据。
 * @returns {'author'|'text'|'handle'|null}
 */
export function matchItemCreator(item, creator, author = knownAuthor(item)) {
  if (!item || !creator) return null
  if (author && authorMatchesCreator(author, creator)) return 'author'
  const rawText = itemMatchText(item).normalize('NFKC').toLowerCase()
  const compact = rawText.replace(/[\s@._\-·•'’"]+/g, '')
  for (const name of creatorNameSet(creator)) {
    if (name.length >= 2 && compact.includes(name)) return 'text'
  }
  const handle = String(creator.handle ?? '').trim()
  const plain = normHandle(handle)
  if (handle && plain && !/^[0-9a-f]{16,}$/i.test(plain) && !/^\d+$/.test(plain)) {
    if (rawText.includes(`@${plain}`)) return 'handle'
  }
  return null
}

function hydratable(platform) {
  return platform === 'xiaohongshu' || platform === 'youtube'
}

async function hydrateAuthor(item, url, platform) {
  if (platform === 'xiaohongshu') return fetchXhsPostAuthor(url)
  if (platform === 'youtube') return fetchYouTubeAuthor(url)
  return null
}

async function mapLimit(candidates, limit, fn, deadline) {
  const results = []
  let next = 0
  const workers = Array.from({ length: Math.min(limit, candidates.length) }, async () => {
    while (next < candidates.length) {
      if (Date.now() > deadline) break
      const candidate = candidates[next]
      next += 1
      try {
        results.push({ itemId: candidate.item.id, author: await fn(candidate.item, candidate.url, candidate.platform) })
      } catch {
        results.push({ itemId: candidate.item.id, author: null })
      }
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * 扫描现有灵感，把能对上的灵感挂到博主下；返回把作者补回来的条数。
 * 不会移除已经存在的关联；重复调用是幂等的。
 */
export async function reconcileCreatorMatches(store, creatorId, {
  hydrate = true,
  maxHydrate = MAX_HYDRATE,
  budgetMs = HYDRATE_BUDGET_MS,
  hydrateImpl = hydrateAuthor,
} = {}) {
  const state = await store.read()
  const creator = (state.creators ?? []).find(row => row.id === creatorId)
  if (!creator) return { linked: 0, hydrated: 0, state }
  const items = state.items ?? []
  const linkedAlready = new Set(items.filter(item => (item.creatorIds ?? []).includes(creator.id)).map(item => item.id))
  const candidates = []
  for (const item of items) {
    if (linkedAlready.has(item.id)) continue
    if (knownAuthor(item)) continue
    if (matchItemCreator(item, creator, null)) continue
    const url = itemSourceUrl(item)
    if (!url) continue
    const platform = itemPlatform(item, url)
    if (!hydratable(platform)) continue
    if (!parseLink(url)) continue
    candidates.push({ item, url, platform })
  }
  candidates.sort((a, b) => {
    const sameA = a.platform === creator.platform ? 0 : 1
    const sameB = b.platform === creator.platform ? 0 : 1
    if (sameA !== sameB) return sameA - sameB
    return String(b.item.createdAt ?? '').localeCompare(String(a.item.createdAt ?? ''))
  })
  const picked = candidates.slice(0, maxHydrate)
  const authors = new Map()
  let hydrated = 0
  if (hydrate && picked.length) {
    const results = await mapLimit(picked, HYDRATE_CONCURRENCY, hydrateImpl, Date.now() + budgetMs)
    for (const row of results) {
      if (row.author) {
        authors.set(row.itemId, row.author)
        hydrated += 1
      }
    }
  }
  const now = new Date().toISOString()
  const result = await store.mutate(tr('匹配博主「{name}」的灵感', { name: creator.name }), (draft) => {
    const liveCreator = (draft.creators ?? []).find(row => row.id === creatorId)
    if (!liveCreator) return { linked: 0, state: draft }
    let linked = 0
    for (const item of draft.items ?? []) {
      const author = authors.get(item.id) || knownAuthor(item)
      if (author && !item.author) item.author = author
      if (!matchItemCreator(item, liveCreator, author)) continue
      item.creatorIds = Array.isArray(item.creatorIds) ? item.creatorIds : []
      if (!item.creatorIds.includes(creatorId)) {
        item.creatorIds.push(creatorId)
        linked += 1
      }
    }
    liveCreator.lastMatchedAt = now
    return { linked, state: draft }
  }, { undoable: false })
  return { linked: result.linked, hydrated, state: result.state }
}

/** 解除一条灵感与一个博主的关联。 */
export async function unlinkCreatorInspiration(store, creatorId, itemId) {
  const state = await store.read()
  const creator = (state.creators ?? []).find(row => row.id === creatorId)
  const item = (state.items ?? []).find(row => row.id === itemId)
  if (!creator) throw Object.assign(new Error(tr('找不到这个博主')), { status: 404 })
  if (!item) throw Object.assign(new Error(tr('找不到这条灵感')), { status: 404 })
  const next = await store.mutate(tr('解除灵感与「{name}」的关联', { name: creator.name }), (draft) => {
    const row = (draft.items ?? []).find(entry => entry.id === itemId)
    if (row) row.creatorIds = (row.creatorIds ?? []).filter(id => id !== creatorId)
    return draft
  })
  return { state: next }
}
