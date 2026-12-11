// 点击回归用的页面：挂真的 PostView，底下换成假 desk（只有两份清单会真的改状态）。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { PostView } from '../../client/post.jsx'
import { getDesk, seed } from './fake-desk.js'

const item = (id, title, extra = {}) => ({
  id, title, kind: 'web', body: '', tags: [], status: 'idea', personaIds: [],
  createdAt: '2026-12-01T00:00:00.000Z', drafts: {}, ...extra,
})

seed({
  view: 'post',
  postId: 'po_test',
  state: {
    posts: [{
      id: 'po_test', projectId: 'pj_test', title: '测试帖子', draft: '第一段。\n\n第二段。',
      inspirationIds: ['it_art', 'it_mov'], footageIds: [],
      videoRender: { file: 'media-desk/files/x.mp4', at: '2026-12-11T00:00:00.000Z', shotCount: 2, captionCount: 3, projectId: 'p1' },
      annotations: [], citations: [], chat: [], aiMarks: [], threads: [], fontSize: 19,
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    }],
    items: [
      item('it_art', '一篇文章'),
      item('it_mov', '一条电影切片', {
        clip: {
          platform: 'youtube',
          video: { src: 'x.mp4', w: 1080, h: 1920 },
          transcript: { segments: [{ start: 0, end: 5, text: '台词' }] },
        },
      }),
      item('it_mov2', '另一条片源', { pools: ['footage'], clip: { platform: 'youtube', video: { src: 'y.mp4', w: 1920, h: 1080 } } }),
      item('it_art2', '另一篇文章'),
    ],
    projects: [{ id: 'pj_test', name: '测试项目', pinned: false, createdAt: '2026-12-01T00:00:00.000Z' }],
    customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh' },
})

// 点击测试要读结果：把内存里的状态挂到 window 上
window.__desk = getDesk

createRoot(document.getElementById('root')).render(<PostView />)
