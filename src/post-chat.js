// 帖子内的一次讨论：上下文只有这一段、整篇草稿、关联素材和这个会话自己的历史。
import { callModel, modelStatus } from './ai.js'
import { digestText, tagNamesOf } from './draft.js'
import { tr } from './i18n.js'
import { newId } from './ops.js'
import { inPool } from './pools.js'
import { alignThread, ensureThreads, normalizeSection, normalizeThread, normalizeSelection, pruneThreads, pushMessages, threadId, threadOf, threadsOf } from './threads.js'

const MAX_HISTORY = 12

/**
 * 帖子内的一次讨论：只带这个会话自己的历史进模型，所以换一段就是干净的上下文。
 * @param {object} ctx - Cordis 上下文。
 * @param {object} store - 文档层。
 * @param {{postId: string, message: string, threadId?: string, section?: object|null, selection?: object|null}} body - 请求。
 * @returns {Promise<object>} 会话、整篇的会话列表和最新状态。
 */
export async function postChatTurn(ctx, store, { postId, message, threadId: wanted, section = null, selection = null }) {
  const text = String(message ?? '').trim()
  if (!text) throw Object.assign(new Error(tr('消息为空')), { status: 400 })
  const state = await store.read()
  const post = (state.posts ?? []).find(row => row.id === postId)
  if (!post) throw Object.assign(new Error(tr('找不到这个帖子')), { status: 404 })

  const id = String(wanted ?? '').trim().slice(0, 48) || threadId()
  const existing = threadOf(post, id)
  // 客户端带来的是现在的这一段：作者改过之后以它为准，旧会话跟着挪过去
  const sec = normalizeSection(section, post.draft) ?? existing?.section ?? null
  const picked = normalizeSelection(selection) ?? existing?.selection ?? null
  const history = (existing?.messages ?? []).slice(-MAX_HISTORY)

  // 讨论是写稿的事，片源不进来（它的逐字稿即使有，也只会干扰这一段的话境）
  const materials = (post.inspirationIds ?? [])
    .map(refId => state.items.find(item => item.id === refId))
    .filter(item => item && inPool(item, 'idea'))
    .map(item => ({ title: item.title, text: digestText(item, { tags: tagNamesOf(item, state) }) }))

  const draft = String(post.draft ?? '')
  const sectionText = sec ? draft.slice(Math.max(0, sec.start), Math.max(0, sec.end)).slice(0, 1200) : ''
  const system = [
    '你是作者这篇帖子的写作助手。',
    '这次对话只讨论这一篇草稿里的一段话：能用整篇草稿和它关联的素材，但不要提到别的段落、别的讨论或别的帖子。',
    '如果作者问的是别的事，简短回答，然后拉回到这一段。',
  ].join('')
  const user = `<post>${String(post.title || '').slice(0, 80)}</post>
<section>${sectionText || '（整篇）'}</section>
<draft>${draft.slice(0, 5000)}</draft>
<selected>${picked?.text || '（未选中）'}</selected>
<materials>${JSON.stringify(materials)}</materials>
<history>${JSON.stringify(history.map(row => ({ role: row.role, text: String(row.text || '').slice(0, 800) })))}</history>
<question>${text}</question>
要求：
- 中文，先给结论，再给 2–4 条可执行的拓展或引入点
- 贴着这一段说：先说这一段能怎么改、怎么展开，再说别的
- 如果选中的句子能和某条素材建立引用关系，说明是哪条、哪个观点、为什么成立
- 如果给出可直接替换这一段或选中句的改写，只给一版，并用 【改写】...【/改写】 包住；保持原意和语气，不要解释
- 不要输出 JSON，不要客套`

  let reply = ''
  let model = ''
  let failed = false
  try {
    const result = await callModel(ctx, { system, user, maxTokens: 1400, light: true, signal: AbortSignal.timeout(90_000) })
    reply = String(result.text || '').trim()
    model = result.model
  } catch {
    failed = true
    reply = tr('模型暂时不可用，稍后再试。')
  }

  const at = new Date().toISOString()
  const next = await store.mutate(tr('帖子对话'), (draftState) => {
    const row = (draftState.posts ?? []).find(entry => entry.id === postId)
    if (!row) return draftState
    ensureThreads(row)
    let target = row.threads.find(entry => entry.id === id)
    if (!target) {
      target = normalizeThread({ id, section: sec, selection: picked, at })
      row.threads.push(target)
    } else {
      alignThread(target, sec)
    }
    const sectionId = target.sectionId ?? null
    pushMessages(target, [
      { id: newId('pc'), at, role: 'user', text, sectionId },
      { id: newId('pc'), at, role: 'assistant', text: reply, engine: model, sectionId },
    ])
    if (picked && !target.selection) target.selection = picked
    pruneThreads(row)
    return draftState
  }, { undoable: false })

  const saved = (next.posts ?? []).find(entry => entry.id === postId)
  return {
    threadId: id,
    thread: saved?.threads?.find(entry => entry.id === id) ?? null,
    threads: threadsOf(saved),
    state: next,
    modelOk: failed ? false : modelStatus.ok,
    modelError: failed ? modelStatus.error ?? null : modelStatus.error,
  }
}
