// 项目页：项目下面是我手动创建的帖子（不是导入的灵感）。
import React from 'react'
import { loadDesk, postAdd, postRemove, projectUpdate, setDesk, toast, useDesk } from './desk.js'
import { Rail } from './rail.jsx'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

export function ProjectView() {
  const projects = useDesk(s => s.state?.projects) ?? []
  const posts = useDesk(s => s.state?.posts) ?? []
  const items = useDesk(s => s.state?.items) ?? []
  const projectId = useDesk(s => s.projectId)
  const project = projects.find(row => row.id === projectId)
  const [mode, setMode] = React.useState('grid')
  // 项目名就地改：null 表示不在编辑
  const [titleDraft, setTitleDraft] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  const list = React.useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return posts
      .filter(row => row.projectId === projectId)
      .filter(row => !keyword || `${row.title} ${row.draft}`.toLowerCase().includes(keyword))
      .sort((a, b) => Date.parse(b.updatedAt ?? b.createdAt) - Date.parse(a.updatedAt ?? a.createdAt))
  }, [posts, projectId, query])

  if (!project) {
    return (
      <div className="md-page-row">
        <Rail />
        <div className="md-page-body"><div className="md-page"><p className="md-muted">{t('这个项目不存在，可能已经被删除了。')}</p></div></div>
      </div>
    )
  }

  const saveTitle = async () => {
    const name = (titleDraft ?? '').trim()
    setTitleDraft(null)
    if (!name || name === project.name) return
    try {
      await projectUpdate(project.id, { name })
      await loadDesk()
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  const create = async () => {
    setBusy(true)
    try {
      const result = await postAdd(project.id, t('未命名帖子'))
      await loadDesk()
      if (result?.id) setDesk({ view: 'post', postId: result.id, selectMode: false, selection: [] })
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="md-page-row">
      <Rail />
      <div className="md-page-body">
    <div className="md-project">
      <header className="md-project-head">
        <button type="button" className="md-back" onClick={() => setDesk({ view: 'home', projectId: null })}><Icon name="chevL" size={14} />{t('灵感')}</button>
        <div className="md-project-title">
          {titleDraft === null ? (
            <>
              <h1 title={t('双击改名')} onDoubleClick={() => setTitleDraft(project.name)}>{project.name}</h1>
              <button type="button" className="md-title-edit" aria-label={t('重命名项目')} title={t('重命名项目')} onClick={() => setTitleDraft(project.name)}><Icon name="pen" size={14} /></button>
            </>
          ) : (
            <form onSubmit={event => { event.preventDefault(); saveTitle() }}>
              <input className="md-title-input" autoFocus value={titleDraft} onChange={event => setTitleDraft(event.target.value)}
                onBlur={() => saveTitle()}
                onKeyDown={event => { if (event.key === 'Escape') setTitleDraft(null) }} />
            </form>
          )}
          <span>{t('{n} 个帖子', { n: list.length })}</span>
        </div>
        <div className="md-project-actions">
          <div className="md-view-toggle" role="group" aria-label={t('视图切换')}>
            <button type="button" className={mode === 'grid' ? 'is-on' : ''} aria-label={t('网格')} onClick={() => setMode('grid')}><Icon name="wall" size={15} /></button>
            <button type="button" className={mode === 'list' ? 'is-on' : ''} aria-label={t('列表')} onClick={() => setMode('list')}><Icon name="list" size={15} /></button>
          </div>
          <button type="button" className="md-btn is-primary" disabled={busy} onClick={create}><Icon name="plus" size={14} />{t('新建帖子')}</button>
        </div>
      </header>

      <div className="md-project-tools">
        <label className="md-project-search">
          <Icon name="search" size={14} />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder={t('搜索帖子')} />
        </label>
      </div>

      {list.length === 0 ? (
        <div className="md-project-empty">
          <p>{t('这个项目还没有帖子。帖子是你自己写的稿子，把灵感关联进来当素材。')}</p>
          <button type="button" className="md-btn is-primary" onClick={create}>{t('新建第一个帖子')}</button>
        </div>
      ) : mode === 'grid' ? (
        <div className="md-project-grid md-post-grid">
          {list.map(post => {
            const linked = post.inspirationIds?.length ?? 0
            const marks = post.annotations?.length ?? 0
            return (
              <article key={post.id} className="md-post-card">
                <button type="button" className="md-post-open" onClick={() => setDesk({ view: 'post', postId: post.id })}>
                  <b>{post.title || t('未命名帖子')}</b>
                  <p>{post.draft ? post.draft.slice(0, 120) : t('还没有草稿，点开开始写。')}</p>
                  <span className="md-post-meta">
                    <small>{linked ? t('关联 {n} 条灵感', { n: linked }) : t('未关联灵感')}</small>
                    {marks ? <small>{t('{n} 处标注', { n: marks })}</small> : null}
                    <small className="md-post-date">{new Date(post.updatedAt ?? post.createdAt).toLocaleDateString('zh-CN')}</small>
                  </span>
                </button>
                <button type="button" className="md-post-del" aria-label={t('删除帖子')} onClick={async (event) => {
                  event.stopPropagation()
                  try {
                    await postRemove(post.id)
                    await loadDesk()
                  } catch (err) {
                    toast(err.message, { error: true })
                  }
                }}><Icon name="trash" size={12} /></button>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="md-project-list">
          {list.map(post => (
            <button type="button" key={post.id} className="md-project-row" onClick={() => setDesk({ view: 'post', postId: post.id })}>
              <span className="md-project-dot is-note" aria-hidden="true" />
              <span className="md-project-row-title">{post.title || t('未命名帖子')}</span>
              <span className="md-project-row-meta">
                {t('{n} 条灵感', { n: post.inspirationIds?.length ?? 0 })}
                {post.annotations?.length ? ` · ${t('{n} 处标注', { n: post.annotations.length })}` : ''}
                {' · '}{new Date(post.updatedAt ?? post.createdAt).toLocaleDateString('zh-CN')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
      </div>
    </div>
  )
}
