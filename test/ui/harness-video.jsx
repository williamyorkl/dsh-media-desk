// 视频稿 review 页：挂真的 PostView，成片用 out/sample.webm（真能播、真能跳）。
// 断言两件事：成片和镜头表是左右并排的，点时间节点播放器真的跳过去。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { PostView } from '../../client/post.jsx'
import { buildVideoPlan } from '../../src/video-card.js'
import { getDesk, seed } from './fake-desk.js'

const draft = `你有没有经历过这种瞬间？

昨天还跟你一起加班的同事，今天就为了一个 KPI 捅了你一刀。

真正的地理知识，不是去背地图上的地名。`

const card = `# 【剪辑卡】背刺

## 全局
风格: 电影感认知解说
画幅: 9:16

[片段 01｜开篇]
- 口播：你有没有经历过这种瞬间？
- 画面：@教父 | 葬礼上泰西欧笑着走近迈克尔 | 效果：低饱和

[片段 02｜转折]
- 口播：昨天还跟你一起加班的同事，今天就为了一个 KPI 捅了你一刀。
- 画面：@教父 | 听到「狠狠捅了你一刀」时硬切迈克尔眼神变冷 | 触发=念到“狠狠捅了你一刀” | 效果：快闪 0.5 秒

[片段 03｜落点]
- 口播：真正的地理知识，不是去背地图上的地名。
- 画面：@沙丘 | 沙漠远景 | 效果：拉远`

const items = [
  { id: 'it_god', title: '教父', alias: '教父', kind: 'video', status: 'idea', tags: [], personaIds: [], createdAt: '2026-12-01T00:00:00.000Z', pools: ['footage'], clip: { platform: 'youtube', title: '教父', video: { src: 'god.mp4', w: 1080, h: 1920 }, transcript: { segments: [] } } },
  { id: 'it_dune', title: '沙丘', alias: '沙丘', kind: 'video', status: 'idea', tags: [], personaIds: [], createdAt: '2026-12-01T00:00:00.000Z', pools: ['footage'], clip: { platform: 'youtube', title: '沙丘', video: { src: 'dune.mp4', w: 1920, h: 1080 }, transcript: { segments: [] } } },
]

const plan = buildVideoPlan({ raw: card, draft, items })
// sample.webm 是 14 秒的测试图（带时间码），比镜头表的 12.3 秒长一点，够跳到每一段
const post = {
  id: 'po_video',
  projectId: 'pj_test',
  title: '你的世界观，缺的可能是一张真实的地图',
  draft,
  inspirationIds: [],
  footageIds: ['it_god', 'it_dune'],
  videoCard: { raw: card, at: '2026-12-12T00:00:00.000Z' },
  videoPlan: plan,
  videoPicks: {},
  videoRender: { file: './out/sample.webm', at: '2026-12-12T23:00:00.000Z', shotCount: 4, captionCount: 12, quality: { fallback: 1 } },
  annotations: [],
  citations: [],
  chat: [],
  aiMarks: [],
  threads: [],
  fontSize: 17,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

seed({
  view: 'post',
  postId: 'po_video',
  state: {
    posts: [post],
    items,
    projects: [{ id: 'pj_test', name: 'N 人的哲思圣地', pinned: false, createdAt: '2026-12-01T00:00:00.000Z' }],
    customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
  },
  settings: { layout: {}, language: 'zh' },
})

// 点击测试要读结果
window.__desk = getDesk
window.__seed = seed
window.__plan = plan

// 真界面里 PostView 在 .md-root 里（颜色 token 都挂在那儿），回归页也照这个结构来
createRoot(document.getElementById('root')).render(<div className="md-root"><PostView /></div>)
