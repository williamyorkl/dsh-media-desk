// 帖子里的讨论会话：每次点开一段话就是一个独立会话（thread），
// 历史按帖子（Collection）收着，每条记录标着它讨论的那一段（Section）。
// 这个模块只处理数据形状，不碰模型，前端也能直接用。
import { locateQuote, paragraphBounds, sectionOf } from './draft.js'

/** 老数据（post.chat）迁过来时用的会话 id，同一篇只建一次。 */
export const LEGACY_THREAD_ID = 'th_legacy'
const MAX_MESSAGES = 100
const MAX_THREADS = 60

/**
 * 一篇帖子里的一段话（节）：讨论用它归组。
 * @typedef {{id: string, index: number, start: number, end: number, quote: string}} Section
 */

/**
 * 把一个会话归一成可存的形状，字段都截断，防止模型或客户端塞进来太大的东西。
 * @param {{id?: string, section?: Section|null, selection?: object|null, at?: string}} input
 * @returns {{id: string, sectionId: string|null, section: Section|null, selection: object|null, createdAt: string, updatedAt: string, messages: object[]}}
 */
export function normalizeThread({ id, section = null, selection = null, at } = {}) {
  const time = typeof at === 'string' && at ? at : new Date().toISOString()
  const clean = section && typeof section === 'object'
    ? {
        id: String(section.id ?? '').slice(0, 40),
        index: Number(section.index) || 0,
        start: Number(section.start) || 0,
        end: Number(section.end) || 0,
        quote: String(section.quote ?? '').slice(0, 120),
      }
    : null
  return {
    id: String(id ?? '').slice(0, 48) || threadId(),
    sectionId: clean?.id || null,
    section: clean,
    selection: normalizeSelection(selection),
    createdAt: time,
    updatedAt: time,
    messages: [],
  }
}

/** 生成一个新会话 id。 */
export function threadId() {
  return `th_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 选中句：只留文本和还能用的区间。
 * @param {object|null} selection - 客户端传的选区。
 * @returns {{start: number|null, end: number|null, text: string}|null}
 */
export function normalizeSelection(selection) {
  if (!selection || typeof selection !== 'object') return null
  const text = String(selection.text ?? '').trim().slice(0, 600)
  if (!text) return null
  const start = Number(selection.start)
  const end = Number(selection.end)
  return {
    start: Number.isFinite(start) && start >= 0 ? start : null,
    end: Number.isFinite(end) && end >= 0 ? end : null,
    text,
  }
}

/** 老版本的帖子对话：一个帖子一条，没有分节。 */
function legacyThread(post) {
  const messages = (Array.isArray(post?.chat) ? post.chat : []).map(row => ({ ...row, sectionId: null }))
  const first = messages[0]?.at
  const last = messages[messages.length - 1]?.at
  const thread = normalizeThread({ id: LEGACY_THREAD_ID, at: first || last })
  thread.createdAt = first || thread.createdAt
  thread.updatedAt = last || first || thread.updatedAt
  thread.messages = messages
  return thread
}

/**
 * 把老数据（post.chat）就地迁成 post.threads，可重复调用。
 * @param {object} post - 帖子。
 * @returns {object[]} 迁完之后的所有会话。
 */
export function ensureThreads(post) {
  if (!post || typeof post !== 'object') return []
  if (!Array.isArray(post.threads)) post.threads = []
  if (Array.isArray(post.chat) && post.chat.length) {
    if (!post.threads.some(row => row.id === LEGACY_THREAD_ID)) post.threads.push(legacyThread(post))
    else {
      const target = post.threads.find(row => row.id === LEGACY_THREAD_ID)
      const known = new Set((target.messages ?? []).map(row => row.id))
      target.messages = [...(target.messages ?? []), ...post.chat.filter(row => !known.has(row.id)).map(row => ({ ...row, sectionId: null }))]
    }
    post.chat = []
  }
  post.threads = post.threads.map(row => (Array.isArray(row.messages) ? row : { ...row, messages: [] }))
  return post.threads
}

/**
 * 一篇帖子的会话，最近的在前。只读，不会改 post。
 * @param {object} post - 帖子。
 * @returns {object[]} 会话列表。
 */
export function threadsOf(post) {
  const list = (Array.isArray(post?.threads) ? post.threads : []).slice()
  if (Array.isArray(post?.chat) && post.chat.length && !list.some(row => row.id === LEGACY_THREAD_ID)) list.push(legacyThread(post))
  return list.sort((a, b) => Date.parse(b.updatedAt ?? b.createdAt ?? 0) - Date.parse(a.updatedAt ?? a.createdAt ?? 0))
}

/** 按 id 找一个会话。 */
export function threadOf(post, id) {
  if (!id) return null
  return threadsOf(post).find(row => row.id === id) ?? null
}

/** 某一段讨论过几次（不含当前会话）。 */
export function sectionThreads(post, sectionId, excludeId = null) {
  if (!sectionId) return []
  return threadsOf(post).filter(row => row.sectionId === sectionId && row.id !== excludeId)
}

/**
 * 作者改过这一段之后，会话跟着挪到现在的这一段：下次提问带进模型的才是当前正文。
 * 段落没变时什么都不动。
 * @param {object} thread - 已存在的会话。
 * @param {Section|null} section - 重新对过草稿的节。
 * @returns {object} 同一个会话。
 */
export function alignThread(thread, section) {
  if (!thread || !section) return thread
  const same = thread.sectionId === section.id
    && thread.section?.start === section.start
    && thread.section?.end === section.end
    && thread.section?.quote === section.quote
  if (same) return thread
  thread.section = section
  thread.sectionId = section.id
  return thread
}

/**
 * 一条 AI 标记对应哪次讨论：先认标记上留的会话 id，再按这一段身份；
 * 老标记（改版前写的、没有 id）拿改写原文去对会话里的【改写】。
 * @param {object} post - 帖子。
 * @param {object} mark - AI 标记。
 * @param {Section|null} [section] - 这条标记现在落在的节。
 * @returns {object|null} 那次讨论；找不到时为 null。
 */
export function threadForMark(post, mark, section = null) {
  const threads = threadsOf(post)
  const wanted = String(mark?.threadId ?? '')
  if (wanted) {
    const found = threads.find(row => row.id === wanted)
    if (found) return found
  }
  const bySection = String(mark?.sectionId ?? '')
  if (bySection) {
    const found = threads.find(row => row.sectionId === bySection)
    if (found) return found
  }
  const answer = String(mark?.answer ?? '').trim()
  if (answer.length >= 8) {
    const head = answer.slice(0, 80)
    const found = threads.find(row => (row.messages ?? []).some(message => message.role === 'assistant' && String(message.text ?? '').includes(head)))
    if (found) return found
  }
  if (section && section.index > 0) return threads.find(row => row.sectionId === section.id) ?? null
  return null
}

/** 这条讨论里作者最后问的一句话：应用改写时记到标记上。 */
export function lastQuestion(post, threadId = null) {
  const threads = threadsOf(post)
  const pick = threadId ? threads.find(row => row.id === threadId) : threads[0]
  const found = [...(pick?.messages ?? [])].reverse().find(row => row.role === 'user' && String(row.text ?? '').trim())
  return String(found?.text ?? '').slice(0, 200)
}

/**
 * 把客户端传来的节对上草稿：区间落到自然段里重新算 id/index。
 * 作者刚打的字可能还没存到服务端，区间对不上就按句子重新定位；还是对不上就当整篇。
 * @param {object|null} section - 客户端传的节。
 * @param {string} draft - 帖子草稿。
 * @returns {Section|null}
 */
export function normalizeSection(section, draft) {
  if (!section || typeof section !== 'object') return null
  const body = String(draft ?? '')
  const quoted = String(section.quote ?? '').replace(/…$/, '').trim()
  let from = Number(section.start)
  if (!Number.isFinite(from) || from < 0 || from > body.length) from = null
  // 偏移量对不上（草稿刚改过）时，按那一段的开头在原稿里重新找
  if (from !== null && quoted && !body.startsWith(quoted, from)) from = null
  if (from === null) {
    if (!quoted) return null
    const found = locateQuote(body, quoted)
    if (!found) return null
    from = found.start
  }
  const end = Math.min(body.length, from + Math.max(1, quoted.length || Number(section.end) - from || 1))
  const bounds = paragraphBounds(body, from, end)
  if (!String(bounds.text ?? '').trim()) return null
  return sectionOf(body, from, end)
}

/** 往会话里追加消息，只留最近的 MAX_MESSAGES 条。 */
export function pushMessages(thread, messages) {
  thread.messages = [...(thread.messages ?? []), ...messages].slice(-MAX_MESSAGES)
  thread.updatedAt = messages[messages.length - 1]?.at ?? new Date().toISOString()
  return thread
}

/** 会话太多时丢掉最老的那些，只留最近的。 */
export function pruneThreads(post, max = MAX_THREADS) {
  if (!Array.isArray(post?.threads) || post.threads.length <= max) return post?.threads ?? []
  const keep = threadsOf(post).slice(0, max).map(row => row.id)
  post.threads = post.threads.filter(row => keep.includes(row.id))
  return post.threads
}
