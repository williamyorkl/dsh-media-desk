// 灵感墙回归页：相关模式下也能拖动卡片（拖完不许弹回去），Esc 能收起相关视图。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { HomeView } from '../../client/canvas.jsx'
import { getDesk, seed } from './fake-desk.js'

const item = (id, title, extra = {}) => ({
  id, title, kind: 'note', body: '', tags: [], status: 'idea', personaIds: [],
  createdAt: '2026-12-01T00:00:00.000Z', drafts: {}, ...extra,
})

const items = [
  item('it_new', '马基雅维利主义者为什么更容易成功'),
  item('it_a', '地理知识决定世界观'),
  item('it_b', '马斯克的第一性原理'),
  item('it_c', '为什么劳动是第一需要'),
  item('it_d', '中世纪美学爆火'),
  item('it_e', '苹果产品的高级感'),
]

seed({
  view: 'home',
  mode: 'scatter',
  state: {
    posts: [],
    items,
    projects: [{ id: 'pj_test', name: 'N人的哲思圣地', pinned: false, createdAt: '2026-12-01T00:00:00.000Z' }],
    customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh' },
  // 和刚记完一条灵感时一样：相关的那几条围着中间，新的那条在最上面
  related: { query: '马基雅维利', ids: ['it_a', 'it_b', 'it_c'], newId: 'it_new' },
})

window.__desk = getDesk

createRoot(document.getElementById('root')).render(<div className="md-root"><HomeView /></div>)
