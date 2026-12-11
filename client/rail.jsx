// 首页左侧栏：灵感（全部）和项目同级并列；项目展开后级联显示它下面的灵感。
import React from 'react'
import { loadDesk, openItem, projectAdd, projectPin, projectRemove, projectUpdate, saveSettings, setDesk, toast, useDesk } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'
import { isIdea } from './util.js'
import { inPool } from '../src/pools.js'

// useSyncExternalStore 的快照必须稳定：state 还没到时的空数组用同一个引用
const EMPTY_LIST = []

export function Rail({ scope = 'home' }) {
  const projects = useDesk(s => s.state?.projects) ?? EMPTY_LIST
  const items = useDesk(s => s.state?.items) ?? EMPTY_LIST
  const posts = useDesk(s => s.state?.posts) ?? EMPTY_LIST
  const active = useDesk(s => (s.view === 'project' ? s.projectId : null))
  const [expanded, setExpanded] = React.useState(null)
  const [adding, setAdding] = React.useState(false)
  const [draft, setDraft] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  const [editName, setEditName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  // 收起状态：先认这次点击的，再认设置里存的。首页和编辑器各记各的，编辑器默认收起。
  const settingKey = scope === 'editor' ? 'editorRailCollapsed' : 'railCollapsed'
  const saved = useDesk(s => s.settings?.layout?.[settingKey])
  const local = useDesk(s => s.railCollapsed?.[scope])
  const collapsed = local ?? (scope === 'editor' ? saved !== false : saved === true)
  const toggleRail = () => {
    const next = !collapsed
    setDesk(s => ({ railCollapsed: { ...(s.railCollapsed ?? {}), [scope]: next } }))
    saveSettings({ layout: { [settingKey]: next } }, { silent: true })
  }

  const roots = items.filter(i => isIdea(i) && inPool(i, 'idea'))
  // 置顶的排前面，其余按创建时间
  const ordered = [...projects].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
  const membersOf = id => posts
    .filter(row => row.projectId === id)
    .sort((a, b) => Date.parse(b.updatedAt ?? b.createdAt) - Date.parse(a.updatedAt ?? a.createdAt))

  const run = async (fn) => {
    setBusy(true)
    try {
      await fn()
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  // Esc 取消时别让失焦把名字写回去
  const cancelRef = React.useRef(false)
  const startRename = (project) => { cancelRef.current = false; setEditing(project.id); setEditName(project.name) }
  const rename = (project) => {
    if (cancelRef.current) { cancelRef.current = false; return }
    const name = editName.trim()
    setEditing(null)
    if (!name || name === project.name) return
    run(async () => { await projectUpdate(project.id, { name }) })
  }

  const create = () => run(async () => {
    if (!draft.trim()) return
    await projectAdd(draft.trim())
    setDraft('')
    setAdding(false)
  })

  if (collapsed) {
    return (
      <aside className="md-rail is-collapsed" aria-label={t('灵感与项目')}>
        <button type="button" className="md-rail-toggle" aria-label={t('展开侧栏')} title={t('展开侧栏')} onClick={toggleRail}><Icon name="chevR" size={13} /></button>
      </aside>
    )
  }

  return (
    <aside className="md-rail" aria-label={t('灵感与项目')}>
      <div className="md-rail-top">
        <button type="button" className={`md-rail-all ${active === null ? 'is-on' : ''}`} onClick={() => setDesk({ view: 'home', projectId: null, selectMode: false, selection: [] })}>
          <Icon name="scatter" size={14} />
          <span>{t('全部灵感')}</span>
          <b>{roots.length}</b>
        </button>
        <button type="button" className="md-rail-toggle" aria-label={t('收起侧栏')} title={t('收起侧栏')} onClick={toggleRail}><Icon name="chevL" size={12} /></button>
      </div>

      <div className="md-rail-head">
        <span>{t('项目')}</span>
        <button type="button" className="md-rail-add" aria-label={t('新建项目')} onClick={() => setAdding(true)}><Icon name="plus" size={13} /></button>
      </div>

      {adding ? (
        <form className="md-rail-new" onSubmit={event => { event.preventDefault(); create() }}>
          <input autoFocus value={draft} onChange={event => setDraft(event.target.value)} placeholder={t('项目名，例如 龙与中世纪')}
            onKeyDown={event => { if (event.key === 'Escape') { setAdding(false); setDraft('') } }} />
          <button type="submit" className="md-rail-ok" disabled={busy || !draft.trim()}>{t('建')}</button>
        </form>
      ) : null}

      {projects.length === 0 ? <p className="md-rail-empty">{t('还没有项目。项目可以是一个账号、一个系列，也可以是一条想试水的方向。')}</p> : null}

      <div className="md-rail-list">
        {ordered.map(project => {
          const members = membersOf(project.id)
          const open = expanded === project.id
          return (
            <div key={project.id} className={`md-rail-project ${active === project.id ? 'is-on' : ''}`}>
              {editing === project.id ? (
                <form className="md-rail-new" onSubmit={event => { event.preventDefault(); rename(project) }}>
                  <input autoFocus value={editName} onChange={event => setEditName(event.target.value)}
                    onBlur={() => rename(project)}
                    onKeyDown={event => { if (event.key === 'Escape') { cancelRef.current = true; setEditing(null) } }} />
                </form>
              ) : (
                <div className="md-rail-row" onClick={() => setDesk({ view: 'project', projectId: project.id, focusId: null, selectMode: false, selection: [] })}>
                  <button type="button" className="md-rail-caret" aria-label={t('展开')} onClick={event => { event.stopPropagation(); setExpanded(open ? null : project.id) }}>
                    <Icon name={open ? 'chevD' : 'chevR'} size={12} />
                  </button>
                  <span className="md-rail-name" title={t('双击改名')} onDoubleClick={event => { event.stopPropagation(); startRename(project) }}>{project.name}</span>
                  <b>{members.length}</b>
                  <button type="button" className="md-rail-edit" aria-label={t('重命名项目')} title={t('重命名项目')} onClick={event => { event.stopPropagation(); startRename(project) }}><Icon name="pen" size={11} /></button>
                  <button type="button" className={`md-rail-pin ${project.pinned ? 'is-on' : ''}`} aria-label={project.pinned ? t('取消置顶') : t('置顶')} onClick={event => {
                    event.stopPropagation()
                    run(async () => { await projectPin(project.id, !project.pinned) })
                  }}><Icon name="pin" size={11} /></button>
                  <button type="button" className="md-rail-del" aria-label={t('删除项目')} disabled={busy} onClick={event => {
                    event.stopPropagation()
                    run(async () => { await projectRemove(project.id) })
                  }}><Icon name="trash" size={12} /></button>
                </div>
              )}
              {open ? (
                <div className="md-rail-items">
                  {members.length === 0 ? <span className="md-rail-item-empty">{t('还没有帖子')}</span> : members.map(post => (
                    <button type="button" key={post.id} className="md-rail-item" onClick={() => setDesk({ view: 'post', postId: post.id })} title={post.title}>
                      <span>{post.title || t('未命名帖子')}</span>
                      <small>{new Date(post.updatedAt ?? post.createdAt).toLocaleDateString('zh-CN')}</small>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
