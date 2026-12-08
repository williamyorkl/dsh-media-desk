// 项目页：一个项目就是一组素材，网格/列表两种看法，支持搜索和来源筛选。
import React from 'react'
import { Card, openCapture } from './card.jsx'
import { assignBulk, clearSelection, loadDesk, openItem, setDesk, setSelectMode, toast, toggleSelect, useDesk } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'
import { TagChips } from './tags.jsx'
import { displayItem, isIdea, relativeDay } from './util.js'

const SOURCES = [
  { value: 'all', label: '全部' },
  { value: 'xiaohongshu', label: '小红书' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'web', label: '网页' },
]

function platformOf(item) {
  const raw = String(item.clip?.platform || '')
  if (raw.includes('小红书') || raw.includes('xiaohongshu')) return 'xiaohongshu'
  if (raw.includes('youtube')) return 'youtube'
  if (item.kind === 'web' || item.clip?.storage === 'link') return 'web'
  return 'other'
}

export function ProjectView() {
  const projects = useDesk(s => s.state?.projects) ?? []
  const items = useDesk(s => s.state?.items) ?? []
  const projectId = useDesk(s => s.projectId)
  const selectMode = useDesk(s => s.selectMode)
  const selection = useDesk(s => s.selection)
  const project = projects.find(row => row.id === projectId)
  const [mode, setMode] = React.useState('grid')
  const [query, setQuery] = React.useState('')
  const [source, setSource] = React.useState('all')

  const members = React.useMemo(() => {
    const base = items.filter(isIdea).filter(row => (row.projectIds ?? []).includes(projectId))
    const keyword = query.trim().toLowerCase()
    return base
      .filter(row => source === 'all' || platformOf(row) === source)
      .filter(row => {
        if (!keyword) return true
        const haystack = [row.title, row.body, row.clip?.text, row.clip?.transcript?.text, ...(row.customTagIds ?? []).map(() => '')]
          .filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(keyword)
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  }, [items, projectId, query, source])

  if (!project) {
    return (
      <div className="md-page">
        <p className="md-muted">{t('这个项目不存在，可能已经被删除了。')}</p>
      </div>
    )
  }

  return (
    <div className="md-project">
      <header className="md-project-head">
        <div className="md-project-title">
          <h1>{project.name}</h1>
          <span>{t('{n} 条素材', { n: members.length })}</span>
          {project.pinned ? <span className="md-project-pin">{t('置顶')}</span> : null}
        </div>
        <div className="md-project-actions">
          <div className="md-view-toggle" role="group" aria-label={t('视图切换')}>
            <button type="button" className={mode === 'grid' ? 'is-on' : ''} aria-label={t('网格')} onClick={() => setMode('grid')}><Icon name="wall" size={15} /></button>
            <button type="button" className={mode === 'list' ? 'is-on' : ''} aria-label={t('列表')} onClick={() => setMode('list')}><Icon name="list" size={15} /></button>
          </div>
          <button type="button" className="md-btn" onClick={() => openCapture('text')}><Icon name="plus" size={14} />{t('新增')}</button>
        </div>
      </header>

      <div className="md-project-tools">
        <label className="md-project-search">
          <Icon name="search" size={14} />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder={t('搜索项目素材')} />
        </label>
        <div className="md-chips">
          {SOURCES.map(option => (
            <button type="button" key={option.value} className={source === option.value ? 'is-on' : ''} onClick={() => setSource(option.value)}>{t(option.label)}</button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        <button type="button" className={`md-dockbar-btn ${selectMode ? 'is-on' : ''}`} onClick={() => setSelectMode(!selectMode)}>{selectMode ? t('退出多选') : t('多选')}</button>
        {selectMode && selection.length ? (
          <>
            <b className="md-project-count">{t('{n} 条已选', { n: selection.length })}</b>
            <select className="md-project-select" value="" onChange={async (event) => {
              const target = event.target.value
              if (!target) return
              try {
                await assignBulk(selection, { projectId: target, mode: 'add' })
                clearSelection()
                await loadDesk()
              } catch (err) {
                toast(err.message, { error: true })
              }
            }}>
              <option value="">{t('加入项目…')}</option>
              {projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
            <button type="button" className="md-btn is-small" onClick={async () => {
              try {
                await assignBulk(selection, { projectId, mode: 'remove' })
                clearSelection()
                await loadDesk()
              } catch (err) {
                toast(err.message, { error: true })
              }
            }}>{t('移出本项目')}</button>
            <button type="button" className="md-btn is-small" onClick={() => clearSelection()}>{t('取消选择')}</button>
          </>
        ) : null}
      </div>

      {members.length === 0 ? (
        <div className="md-project-empty">
          <p>{t('这个项目还没有素材。')}</p>
          <div className="md-project-empty-actions">
            <button type="button" className="md-btn is-primary" onClick={() => openCapture('text')}>{t('记一条')}</button>
            <button type="button" className="md-btn" onClick={() => setDesk({ view: 'home', focusId: null })}>{t('去灵感墙挑选')}</button>
          </div>
        </div>
      ) : mode === 'grid' ? (
        <div className="md-project-grid">
          {members.map(item => (
            <Card key={item.id} item={item} onOpen={row => openItem(row.id)} selection={selectMode ? { active: true, selected: selection.includes(item.id), onToggle: () => toggleSelect(item.id) } : null} />
          ))}
        </div>
      ) : (
        <div className="md-project-list">
          {members.map(item => {
            const view = displayItem(item)
            return (
              <button type="button" key={item.id} className={`md-project-row ${selection.includes(item.id) ? 'is-selected' : ''}`} onClick={() => (selectMode ? toggleSelect(item.id) : openItem(item.id))}>
                <span className={`md-project-dot is-${view.kind}`} aria-hidden="true" />
                <span className="md-project-row-title">{item.title || t('未命名')}</span>
                <TagChips item={item} compact />
                <span className="md-project-row-meta">{t(KIND_LABEL[view.kind] ?? view.kind)} · {relativeDay(item.createdAt)}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
