// 字号缩放回归：挂真的 Desk（含 .md-root、顶栏、键盘监听），底下还是假 desk。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Desk } from '../../client/index.jsx'
import { getDesk, seed, setDesk } from './fake-desk.js'

const item = (id, title, extra = {}) => ({
  id, title, kind: 'web', body: '', tags: [], status: 'idea', personaIds: [],
  createdAt: '2026-12-01T00:00:00.000Z', drafts: {}, ...extra,
})

seed({
  view: 'post',
  postId: 'po_test',
  state: {
    posts: [{
      id: 'po_test', projectId: 'pj_test', title: '测试帖子',
      draft: '第一段。\n\n第二段。\n\n第三段要写得长一点，这样缩放以后能看出正文有没有重新换行。',
      inspirationIds: ['it_art', 'it_mov'], footageIds: [], annotations: [], citations: [], chat: [], aiMarks: [], threads: [], fontSize: 19,
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    }],
    items: [
      item('it_art', '一篇文章', { insight: { core: '核心结论', viewpoints: [{ point: '一条可用的观点', why: '为什么成立' }], knowledge: [], ideas: [] } }),
      item('it_mov', '一条电影切片', {
        clip: { platform: 'youtube', video: { src: 'x.mp4', w: 1080, h: 1920 }, transcript: { segments: [{ start: 0, end: 5, text: '台词' }] } },
      }),
      item('it_art2', '另一篇文章'),
    ],
    projects: [{ id: 'pj_test', name: '测试项目', pinned: false, createdAt: '2026-12-01T00:00:00.000Z' }],
    customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh' },
})

window.__desk = getDesk
window.__setDesk = setDesk
window.__zoomReady = true

createRoot(document.getElementById('root')).render(<Desk />)
