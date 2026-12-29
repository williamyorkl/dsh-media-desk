// 灵感详情页（未成稿）回归页：挂真的 Desk，验证顶部标题条的高度、标签和窄屏排版。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Desk } from '../../client/index.jsx'
import { getDesk, seed, setDesk } from './fake-desk.js'

const item = (id, title, extra = {}) => ({
  id, title, kind: 'note', body: '', tags: [], status: 'idea', personaIds: [],
  createdAt: '2026-12-01T00:00:00.000Z', drafts: {}, ...extra,
})

const social = ['New York', 'New Yorker', 'day one of being a New Yorker', 'leaving New York', 'NYC', 'moving to New York', 'goodbye New York', 'leaving NYC', 'New York is the greatest city']

seed({
  view: 'home',
  focusId: 'it_ny',
  studioDock: false,
  live: {},
  state: {
    posts: [],
    items: [
      item('it_ny', 'I Finally Left New York City', {
        kind: 'web',
        source: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=mJMirNfgfe4',
        customTags: ['ct_method', 'ct_philosophy'],
        insight: {
          core: '这是一条「反高潮式告别」素材：主角用 1,330 天的生活细节、投诉与疲惫，解释了为什么热爱一个地方也可能必须离开。',
          viewpoints: [{ point: '热爱且离开，比讨厌才走更真实', why: '给了观众不必把转折包装成宏大理由的许可。' }],
          knowledge: [],
          ideas: [{ title: '离开一座城市，你真正需要几个理由？', hook: '用三个生活细节拆解「非走不可」' }],
          tagIds: ['ct_method', 'ct_philosophy'],
        },
        clip: {
          status: 'done',
          stage: 'done',
          platform: 'youtube',
          title: 'I Finally Left New York City',
          text: 'Episode 2 of Miles Away highlights my move from NYC to a place I’ve never even been. But before I do that I gotta have the best final 30 days in NYC.',
          socialTags: social,
          media: { src: 'https://media.hangspine.com/media-desk/clips/it_my12fh7q3qh-cover/it_my12fh7q3qh-cover.jpg', w: 480, h: 270 },
          video: { src: 'x.mp4', poster: 'https://media.hangspine.com/media-desk/clips/it_my12fh7q3qh-cover/it_my12fh7q3qh-cover.jpg', w: 1280, h: 720, dur: 850000 },
          transcript: {
            segments: [
              { start: 0, end: 4, text: "it's day 1,330 of being new yorkers" },
              { start: 5, end: 9, text: "that's four winters" },
              { start: 10, end: 14, text: 'thousands of joints' },
              { start: 15, end: 19, text: 'hundreds of slices' },
            ],
          },
        },
      }),
      item('it_other', '另一条灵感'),
    ],
    projects: [],
    customTags: [
      { id: 'ct_method', name: '内容方法', hint: '写作、分镜、剪辑', createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'ct_philosophy', name: '哲学思考', hint: '意义、存在、社会观察', createdAt: '2026-12-01T00:00:00.000Z' },
    ],
    styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh', imageReady: false },
})

window.__desk = getDesk
window.__setDesk = setDesk

createRoot(document.getElementById('root')).render(<Desk />)
