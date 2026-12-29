// 灵感墙筛选回归页：素材（含历史「两用」数据）不能出现在灵感看板。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { HomeView } from '../../client/canvas.jsx'
import { getDesk, seed } from './fake-desk.js'

const item = (id, title, extra = {}) => ({
  id, title, kind: 'note', body: '', tags: [], status: 'idea', personaIds: [],
  createdAt: '2026-12-01T00:00:00.000Z', drafts: {}, ...extra,
})

const items = [
  item('it_idea', '只属于灵感看板'),
  item('it_legacy', '老数据没有 pools'),
  item('it_footage', '只属于素材看板', { pools: ['footage'], kind: 'video' }),
  item('it_both', '历史两用数据', { pools: ['idea', 'footage'], kind: 'video' }),
  item('it_imported', '从账号导入的已发内容', { imported: true }),
]

seed({
  view: 'home',
  mode: 'scatter',
  state: {
    posts: [],
    items,
    projects: [],
    customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh' },
  related: null,
})

window.__desk = getDesk

createRoot(document.getElementById('root')).render(<div className="md-root"><HomeView /></div>)
