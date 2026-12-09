// 侧边对话：一句话改一切。解析和执行都在 Host，这里只负责展示回执。
// 帖子里的讨论一次点击一个会话：窗口里只有这次讨论，历史按帖子收在「历史」抽屉里。
import React from 'react'
import { clearChat, getDesk, openChatThread, openItem, sendChat, setDesk, toast, undo, useDesk } from './desk.js'
import { t } from './i18n.js'
import { sectionThreads, threadsOf } from '../src/threads.js'
import { Icon, IconButton } from './ui.jsx'

const SUGGESTIONS = [
  '记一下：地铁广告牌那句「慢一点也算到达」可以当开头',
  '接下来有什么排期？',
  '以后标题都不要超过 20 个字',
  '把今天最好的灵感一键成稿',
]

const THREAD_SUGGESTIONS = [
  '这一段怎么改得更像人话？',
  '这里能引哪条素材？',
  '帮我把这一段再具体一点',
]

/** 头部的按钮别让外面把手势当成拖窗口。 */
function stopDrag(event) {
  event.stopPropagation()
}

function shortTime(value) {
  const stamp = Date.parse(value ?? '')
  if (!Number.isFinite(stamp)) return ''
  const date = new Date(stamp)
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`
}

function firstWords(thread) {
  const asked = [...(thread?.messages ?? [])].find(row => row.role === 'user' && String(row.text ?? '').trim())
  return String(asked?.text ?? '').slice(0, 60)
}

/** 历史抽屉：按帖子（Collection）分组，每行标着它讨论的那一段（Section）。 */
function ChatHistory({ collections, activePostId, activeThreadId, onPick, onClose }) {
  const total = collections.reduce((sum, group) => sum + group.threads.length, 0)
  return (
    <div className="md-chat-history" role="region" aria-label={t('历史讨论')}>
      <div className="md-chat-history-head">
        <b>{t('历史讨论')}</b>
        <small>{t('{n} 条', { n: total })}</small>
        <span style={{ flex: 1 }} />
        <button type="button" aria-label={t('收起历史')} onClick={onClose}><Icon name="close" size={11} /></button>
      </div>
      {collections.length === 0 ? <p className="md-chat-history-empty">{t('还没有讨论记录。点开草稿里的圆点就会开一次新讨论。')}</p> : null}
      {collections.map(group => (
        <section key={group.id} className="md-chat-history-group">
          <h3>
            <span>{group.title}</span>
            <small>{group.threads.length}</small>
          </h3>
          <div className="md-chat-history-list">
            {group.threads.map(thread => (
              <button
                type="button"
                key={thread.id}
                className={`md-chat-history-row ${group.id === activePostId && thread.id === activeThreadId ? 'is-on' : ''}`}
                title={thread.section ? `${t('第 {n} 段', { n: thread.section.index })} · ${thread.sectionId}` : t('整篇')}
                onClick={() => onPick(group.id, thread)}
              >
                <span className="md-chat-history-sec">{thread.section ? t('第 {n} 段', { n: thread.section.index }) : t('整篇')}</span>
                <span className="md-chat-history-text">{firstWords(thread) || thread.section?.quote || t('（空会话）')}</span>
                <small>{shortTime(thread.updatedAt)}</small>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Receipt({ receipt }) {
  const clickable = receipt.kind === 'item' && receipt.target
  const Tag = clickable ? 'button' : 'div'
  return (
    <Tag type={clickable ? 'button' : undefined} className="md-receipt" onClick={clickable ? () => openItem(receipt.target) : undefined}>
      <span className="md-receipt-check"><Icon name="check" size={11} stroke={2.2} /></span>
      <span>{receipt.text}</span>
    </Tag>
  )
}

function Message({ message, canUndoThis, onApply }) {
  if (message.role === 'user') return <div className="md-msg is-user">{message.text}</div>
  const parts = String(message.text || '').split(/【改写】([\s\S]*?)【\/改写】/)
  return (
    <div className="md-msg is-bot">
      {parts.map((part, index) => {
        const body = part.trim()
        if (!body) return null
        if (index % 2 === 1) {
          return (
            <div className="md-msg-rewrite" key={index}>
              <p>{body}</p>
              {onApply ? <button type="button" className="md-btn is-small" onClick={() => onApply(body)}>{t('应用到选中句子')}</button> : null}
            </div>
          )
        }
        return <p key={index}>{body}</p>
      })}
      {message.receipts?.map((receipt, index) => <Receipt key={index} receipt={receipt} />)}
      {message.errors?.map((error, index) => <p key={index} className="md-msg-error">{error}</p>)}
      {message.notice ? <p className="md-msg-note">{message.notice}</p> : null}
      <footer>
        <span>{message.engine === 'local' ? t('本地规则') : ''}</span>
        {canUndoThis ? <button type="button" onClick={undo}><Icon name="undo" size={12} />{t('撤销')}</button> : null}
      </footer>
    </div>
  )
}

/** 对话面板：首页的助手和成稿工作区共用。帖子里的讨论按会话（每次点击）展示。 */
export function ChatPanel({ itemId, head, top = null, suggestions, placeholder, disabled = false, intro = true, threadMode = true }) {
  // 成稿工作区用自己的对话面板：就算刚才在帖子里开着讨论，也不要串进来
  const liveScope = useDesk(s => s.chatScope)
  const scope = threadMode ? liveScope : null
  const posts = useDesk(s => s.state?.posts)
  const all = useDesk(s => s.state.chat)
  const historyOpen = useDesk(s => s.chatHistory)
  const post = React.useMemo(() => (scope?.postId ? (posts ?? []).find(row => row.id === scope.postId) ?? null : null), [posts, scope?.postId])
  const threads = React.useMemo(() => (post ? threadsOf(post) : []), [post])
  const thread = React.useMemo(() => threads.find(row => row.id === scope?.threadId) ?? null, [threads, scope?.threadId])
  const chat = React.useMemo(() => (scope?.postId ? (thread?.messages ?? []) : all.filter(row => (row.itemId ?? null) === (itemId ?? null))), [scope?.postId, thread, all, itemId])
  const collections = React.useMemo(() => (posts ?? [])
    .map(row => ({ id: row.id, title: row.title || t('未命名帖子'), threads: threadsOf(row) }))
    .filter(row => row.threads.length)
    .sort((a, b) => Date.parse(b.threads[0].updatedAt ?? 0) - Date.parse(a.threads[0].updatedAt ?? 0)), [posts])
  const thinking = useDesk(s => s.thinking)
  const quote = useDesk(s => s.chatQuote)
  const [text, setText] = React.useState('')
  const scroller = React.useRef(null)
  const input = React.useRef(null)
  const scoped = Boolean(scope?.postId)
  // 这一段之前聊过几次（不算当前这次）
  const older = scoped && scope.section && post ? sectionThreads(post, scope.section.id, scope.threadId) : []

  React.useEffect(() => {
    if (scroller.current) scroller.current.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [chat.length, thinking])
  React.useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])
  React.useEffect(() => {
    if (quote) input.current?.focus()
  }, [quote])
  // 换会话时不要带着上一段的半句话
  React.useEffect(() => { setText('') }, [scope?.threadId])

  const send = (value) => {
    const message = (value ?? text).trim()
    if (!message || thinking || disabled) return
    setText('')
    sendChat(message)
  }
  // 从选中句点「问助手」时，自动把问题发出去（每次点击都是新会话，所以按 threadId 触发）
  React.useEffect(() => {
    if (!scope?.postId || !scope?.threadId) return
    const ask = getDesk().pendingAsk
    if (!ask) return
    setDesk({ pendingAsk: null })
    send(ask)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.threadId])

  const openNewThread = () => {
    if (!scope?.postId) return
    openChatThread({ postId: scope.postId, section: scope.section, selection: scope.selection })
  }
  const pickThread = (postId, target) => {
    openChatThread({ postId, threadId: target.id, section: target.section ?? null, selection: target.selection ?? null })
    // 旧记录可能属于别的帖子：点它就回到那篇
    if (postId !== scope?.postId) setDesk({ view: 'post', postId })
  }

  const lastBot = [...chat].reverse().find(row => row.role === 'assistant')
  const rows = scoped ? THREAD_SUGGESTIONS.map(row => t(row)) : suggestions

  return (
    <div className="md-chat">
      {/* 不用 data-window-drag：桌面端会把这里的按下当成拖窗口，按钮就点不动了 */}
      <header className="md-dock-head">{head}</header>
      {scoped ? (
        <div className="md-thread-bar">
          <span className="md-thread-bar-sec">{scope.section ? t('第 {n} 段', { n: scope.section.index }) : t('整篇')}</span>
          <span className="md-thread-bar-quote">{scope.section?.quote || post?.title || ''}</span>
          <button type="button" className={`md-thread-bar-hist ${historyOpen ? 'is-on' : ''}`} aria-expanded={historyOpen} onClick={() => setDesk({ chatHistory: !historyOpen })}>
            <Icon name="clock" size={11} />{t('历史')}{threads.length ? <small>{threads.length}</small> : null}
          </button>
          <button type="button" className="md-thread-bar-new" onClick={openNewThread}>{t('新对话')}</button>
        </div>
      ) : null}
      {scoped && historyOpen ? (
        <ChatHistory
          collections={collections}
          activePostId={scope.postId}
          activeThreadId={scope.threadId}
          onPick={pickThread}
          onClose={() => setDesk({ chatHistory: false })}
        />
      ) : null}
      <div className="md-dock-scroll" ref={scroller} aria-live="polite">
        {top}
        {chat.length === 0 && scoped ? (
          <div className="md-dock-intro is-thread">
            <h3>{scope.section ? t('这一段，想怎么改？') : t('这篇稿子，想聊什么？')}</h3>
            <p>{t('每次点开都是新会话，上下文只有这一段；旧讨论都收在「历史」里。')}</p>
            {scope.section?.quote ? <p className="md-dock-intro-quote">“{scope.section.quote}”</p> : null}
            {older.length ? <button type="button" className="md-thread-old" onClick={() => setDesk({ chatHistory: true })}>{t('这一段之前聊过 {n} 次', { n: older.length })}</button> : null}
          </div>
        ) : chat.length === 0 && intro ? (
          <div className="md-dock-intro">
            <h3>{t('说一句话，')}<br />{t('剩下的我来补全。')}</h3>
            <p>{t('选题、灵感、内容、排期、风格和写作标准，都可以直接说。每一步都能撤销。')}</p>
          </div>
        ) : chat.map(message => (
          <Message
            key={message.id}
            message={message}
            canUndoThis={message === lastBot && message.undoable}
            onApply={scoped && message.role === 'assistant' ? (body) => {
              toast(t('正在按段落重写…'))
              setDesk({ pendingRewrite: { postId: scope.postId, threadId: scope.threadId, text: body, messageText: message.text, selection: scope.selection ?? thread?.selection ?? null } })
            } : null}
          />
        ))}
        {thinking ? <div className="md-msg is-bot"><span className="md-shimmer">{t('正在处理……')}</span></div> : null}
      </div>
      {rows?.length ? (
        <div className="md-suggest">
          {rows.slice(0, chat.length ? 2 : 4).map(row => <button type="button" key={row} onClick={() => send(row)} disabled={thinking || disabled}>{row}</button>)}
        </div>
      ) : null}
      <form className="md-composer" onSubmit={(event) => { event.preventDefault(); send() }}>
        {quote ? (
          <div className="md-composer-ctx">
            <Icon name="target" size={12} />
            <span>{quote.text ? t('{label}：{text}', { label: quote.label, text: quote.text }) : quote.label}</span>
            <button type="button" aria-label={t('取消引用')} onClick={() => setDesk({ chatQuote: null })}><Icon name="close" size={11} /></button>
          </div>
        ) : null}
        <textarea
          ref={input}
          rows={1}
          aria-label={t('给助手发消息')}
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          onChange={e => setText(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
        />
        <button type="submit" className="md-send" aria-label={t('发送')} disabled={!text.trim() || thinking || disabled}><Icon name="send" size={15} /></button>
      </form>
    </div>
  )
}

/** 选到了模型但调用失败：把服务返回的原因摆出来，不说成「没连上」。 */
function ModelAlert({ model, error }) {
  return (
    <div className="md-model-alert" role="status">
      <strong>{t('模型 {model} 调用失败', { model })}</strong>
      <p>{error.length > 280 ? `${error.slice(0, 280)}…` : error}</p>
    </div>
  )
}

export function ChatDock() {
  const model = useDesk(s => s.model)
  const modelOk = useDesk(s => s.modelOk)
  const modelError = useDesk(s => s.modelError)
  const hasChat = useDesk(s => s.state.chat.some(m => !m.itemId))
  const scope = useDesk(s => s.chatScope)
  const historyOpen = useDesk(s => s.chatHistory)
  const scoped = Boolean(scope?.postId)
  return (
    <aside className="md-dock" aria-label={t('对话助手')}>
      <ChatPanel
        head={(
          <>
            <h2>{t('助手')}</h2>
            <span className={`md-engine ${!model ? '' : modelOk === false ? 'is-down' : 'is-live'}`} title={!model ? t('当前没有可用模型，只能处理常见说法') : modelOk === false ? `${t('模型 {model} 调用失败，现在只能处理常见说法。', { model })}${modelError ? `\n${modelError}` : ''}` : t('使用 DeepSeek Harness 当前模型 {model}', { model })}>
              <i />{!model ? t('本地规则') : modelOk === false ? t('模型调用失败') : model}
            </span>
            <span style={{ flex: 1 }} />
            {scoped ? <IconButton icon="clock" label={t('历史讨论')} active={historyOpen} onPointerDown={stopDrag} onClick={() => setDesk({ chatHistory: !historyOpen })} /> : null}
            {!scoped && hasChat ? <IconButton icon="refresh" label={t('清空对话')} onPointerDown={stopDrag} onClick={clearChat} /> : null}
            <IconButton icon="close" label={t('收起对话')} onPointerDown={stopDrag} onClick={() => setDesk({ dockOpen: false })} />
          </>
        )}
        top={model && modelOk === false && modelError ? <ModelAlert model={model} error={modelError} /> : null}
        suggestions={SUGGESTIONS.map(row => t(row))}
        placeholder={scoped ? t('关于这一段，想改什么？') : t('想改什么，直接说')}
      />
    </aside>
  )
}
