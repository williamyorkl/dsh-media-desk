// 项目页：项目下面是我手动创建的帖子（不是导入的灵感）。
import React from 'react'
import { loadDesk, postAdd, postRemove, projectUpdate, setDesk, toast, useDesk } from './desk.js'
import { Rail } from './rail.jsx'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

const FILM_PRESET = {
  positioning: '通过经典电影片段联想日常生活与职场中的哲学思考，以电影剪辑画面驱动观点表达。',
  rules: '全片论据必须由电影名场面承载；凡是缺乏对应电影画面、纯现实地理/泛泛举例的段落（如单纯列举现实地名或抽象说教），应果断删减或替换为强视觉反差的电影意象（如《沙丘》海洋星与沙漠星的体感对照）。',
  rhythm: '前 3 秒用强冲突/痛点钩子切入；中段按「痛点 → 电影名场面拆解 → 升维洞察」推进；每篇预留 1–2 处 1–2 秒电影原声名台词气口做情绪爆点；结尾用高燃意象收束升维。',
  visual: '9:16 竖屏居中保留宽银幕电影感（横屏电影切片不暴力裁脸）；每 3–5 秒切换镜头保持呼吸感；按情绪曲线分段切换 BGM；核心金句与【高亮词】暖黄强调。',
  avoid: '不做无画面支撑的纯说教；不插入没有片源的现实风景航拍；同一电影镜头不从头重复循环播放；不堆砌空洞套话。',
}

const EMPTY_PERSONA = { positioning: '', rules: '', rhythm: '', visual: '', avoid: '' }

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
  const [personaOpen, setPersonaOpen] = React.useState(false)
  const [personaSaving, setPersonaSaving] = React.useState(false)
  const [personaDraft, setPersonaDraft] = React.useState(() => ({ ...EMPTY_PERSONA, ...(project?.persona ?? {}) }))

  React.useEffect(() => {
    setPersonaDraft({ ...EMPTY_PERSONA, ...(project?.persona ?? {}) })
    setPersonaOpen(false)
  }, [project?.id])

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

  const savePersona = async (nextPersona = personaDraft) => {
    setPersonaSaving(true)
    try {
      await projectUpdate(project.id, { persona: nextPersona })
      await loadDesk()
      setPersonaOpen(false)
      toast(t('频道人设已保存，将自动注入审稿、搜片与剪辑'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setPersonaSaving(false)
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

      <section className={`md-persona-card ${personaOpen ? 'is-open' : ''}`}>
        <div className="md-persona-bar">
          <div className="md-persona-summary">
            <span className="md-persona-badge">{t('频道人设')}</span>
            {project.persona?.positioning ? (
              <p>{project.persona.positioning}</p>
            ) : (
              <p className="is-empty">{t('尚未设定频道人设。设定后，AI 审稿润色、自动搜片和 ChatCut 剪辑会严格按你的频道定位把关。')}</p>
            )}
          </div>
          <div className="md-persona-acts">
            {!project.persona?.positioning && !personaOpen ? (
              <button type="button" className="md-btn is-small" onClick={() => { setPersonaDraft({ ...FILM_PRESET }); setPersonaOpen(true) }}>
                <Icon name="spark" size={12} />{t('套用电影哲思模板')}
              </button>
            ) : null}
            <button type="button" className="md-btn is-small" onClick={() => {
              if (!personaOpen) setPersonaDraft({ ...EMPTY_PERSONA, ...(project.persona ?? {}) })
              setPersonaOpen(open => !open)
            }}>
              {personaOpen ? t('收起') : project.persona?.positioning ? t('编辑人设') : t('设定人设')}
            </button>
          </div>
        </div>
        {personaOpen ? (
          <div className="md-persona-form">
            <label>
              <span>{t('频道核心定位')}</span>
              <textarea rows={2} value={personaDraft.positioning} onChange={e => setPersonaDraft(p => ({ ...p, positioning: e.target.value }))} placeholder={t('例：通过经典电影片段联想日常生活中的哲学思考，以电影剪辑画面驱动表达。')} />
            </label>
            <label>
              <span>{t('选材与剪裁边界（AI 审稿时该删什么、留什么）')}</span>
              <textarea rows={2} value={personaDraft.rules} onChange={e => setPersonaDraft(p => ({ ...p, rules: e.target.value }))} placeholder={t('例：论据必须由电影名场面承载；删去无电影画面的纯现实地理举例，改用电影意象对照。')} />
            </label>
            <label>
              <span>{t('叙事与爆点节奏')}</span>
              <textarea rows={2} value={personaDraft.rhythm} onChange={e => setPersonaDraft(p => ({ ...p, rhythm: e.target.value }))} placeholder={t('例：3 秒强钩子 → 电影名场面拆解 → 1–2 处电影原声气口 → 高燃收尾。')} />
            </label>
            <label>
              <span>{t('视听与画面规范')}</span>
              <textarea rows={2} value={personaDraft.visual} onChange={e => setPersonaDraft(p => ({ ...p, visual: e.target.value }))} placeholder={t('例：9:16 竖屏保留宽银幕电影感；每 3–5 秒换镜；分段 BGM 情绪曲线；金句暖黄高亮。')} />
            </label>
            <label>
              <span>{t('禁忌与红线')}</span>
              <textarea rows={2} value={personaDraft.avoid} onChange={e => setPersonaDraft(p => ({ ...p, avoid: e.target.value }))} placeholder={t('例：不插入无片源的现实航拍；同一镜头不重复循环播放。')} />
            </label>
            <div className="md-persona-foot">
              <button type="button" className="md-btn is-small" onClick={() => setPersonaDraft({ ...FILM_PRESET })}>
                <Icon name="spark" size={12} />{t('填入电影哲思预设')}
              </button>
              <span className="md-grow" />
              <button type="button" className="md-btn is-small" onClick={() => setPersonaOpen(false)}>{t('取消')}</button>
              <button type="button" className="md-btn is-small is-primary" disabled={personaSaving} onClick={() => savePersona()}>
                {personaSaving ? t('保存中…') : t('保存频道人设')}
              </button>
            </div>
          </div>
        ) : null}
      </section>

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
