// 风格库回归页：渲染真的 StyleView，数据是内存里的博主、视频和一份 REA 拆解。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { StyleView } from '../../client/style.jsx'
import { getDesk, seed } from './fake-desk.js'

const videoBase = {
  url: 'https://www.youtube.com/watch?v=abcdefghijk',
  platform: 'douyin',
  clip: {
    status: 'done',
    title: '为什么你越努力越焦虑',
    video: { src: 'out/sample.webm', poster: 'out/preview-image.png', dur: 14000, w: 240, h: 426 },
  },
  analysis: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
}

seed({
  view: 'style',
  reaAvailable: true,
  state: {
    posts: [],
    items: [
      {
        id: 'it_link_1', kind: 'web', title: '马年快过去了，放自己一马', body: '', source: '小红书', tags: [],
        url: 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf', status: 'idea',
        sourceKey: 'xiaohongshu:mahorse', creatorIds: ['cr_1'], createdAt: '2026-12-16T09:02:00.000Z',
        clip: { status: 'done', platform: 'xiaohongshu', title: '马年快过去了，放自己一马', sourceUrl: 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf', video: { src: 'out/sample.webm', poster: 'out/preview-image.png' } },
      },
      {
        id: 'it_link_2', kind: 'web', title: '为什么你越努力越焦虑', body: '', source: 'YouTube', tags: [],
        url: 'https://www.youtube.com/watch?v=abcdefghijk', status: 'idea',
        sourceKey: 'youtube:why', creatorIds: ['cr_1'], createdAt: '2026-12-15T10:01:00.000Z',
        clip: { status: 'done', platform: 'youtube', title: '为什么你越努力越焦虑', sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk', video: { src: 'out/sample.webm', poster: 'out/preview-image.png' } },
      },
      {
        id: 'it_link_3', kind: 'web', title: '只可参考、不能做视频拆解的文字帖', body: '', source: '小红书', tags: [],
        url: 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf', status: 'idea',
        sourceKey: 'xiaohongshu:text-only', creatorIds: ['cr_1'], createdAt: '2026-12-15T21:00:00.000Z',
        clip: { status: 'done', platform: 'xiaohongshu', title: '只可参考、不能做视频拆解的文字帖', sourceUrl: 'https://www.xiaohongshu.com/explore/6b20c82d000000000401babf', images: [{ src: 'out/preview-image.png' }] },
      },
    ],
    projects: [], customTags: [], styles: [], angles: [], people: [], skills: [], accounts: [], metrics: [], layouts: {},
    creators: [
      { id: 'cr_1', name: '阿哲不加班', platform: 'douyin', handle: 'azhe', url: 'https://www.douyin.com/user/demo', note: '学他开头 3 秒的钩子和松弛的口播', bio: '有时候我想一点东西', followers: 8341000, lastMatchedAt: '2026-12-16T09:05:00.000Z', createdAt: '2026-12-15T10:00:00.000Z', updatedAt: '2026-12-15T10:00:00.000Z' },
      { id: 'cr_2', name: 'Lin Makes', platform: 'youtube', handle: '@linmakes', url: 'https://www.youtube.com/@linmakes', note: '', createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:00:00.000Z' },
    ],
    creatorVideos: [
      {
        ...videoBase,
        id: 'cv_1',
        sourceKey: 'youtube:why',
        creatorId: 'cr_1',
        title: '为什么你越努力越焦虑',
        analysis: {
          status: 'done', engine: 'rea-video', engineVersion: '0.1.0', lang: 'zh',
          insightSource: 'model', model: 'deepseek-flash', startedAt: '2026-12-15T10:05:00.000Z', finishedAt: '2026-12-15T10:07:00.000Z',
          rea: {
            source: { filename: 'ref.mp4', duration: 12, width: 900, height: 1600, fps: 30, aspectRatio: '9:16', hasAudio: true },
            summary: { verdict: '实拍口播，逐句字幕，切镜跟口播节奏走', confidence: 0.82, shots: 3, avgShotS: 4, vlm: 'off', aspects: ['景别：中近景'] },
            story: { summary: '用反常识钩子开场，讲清一个常见误区', hook: '开头 3 秒直接否定「越努力越好」', highlights: ['0–3 秒先抛反常识结论，让人想看下去', '8–12 秒用一句判断收束'] },
          },
          insights: {
            summary: '先否定一个大家都信的结论，再用自己的经历给出证据，最后把结论落回观众身上。',
            viral: [
              { start: 0, end: 3, label: '强钩子', quote: '如果你也这样想，那可能错了', why: '开头先否定观众默认的想法，制造认知缺口；观众会想听完「为什么错了」，前三秒的停留因此被拉住。', evidence: '开头字幕直接给出反常识结论；前 3 秒没有铺垫。' },
              { start: 8, end: 12, label: '反转收束', quote: '其实你缺的不是努力', why: '把前面的证据收回成一个可转述的判断，观众容易截图或复述给朋友。', evidence: '结论段台词；同时字幕标黄关键词。' },
            ],
            resonance: [
              { start: 9, end: 11, label: '被说中', quote: '其实你缺的不是努力', why: '第二人称直接对观众说话，说出他们最近反复感受到却说不上来的处境。' },
            ],
            structure: [
              { start: 0, end: 3, label: '钩子', description: '先否定一个常见说法，让观众停下来。' },
              { start: 3, end: 8, label: '证据', description: '用自己的一段经历证明前面的反常识结论。' },
              { start: 8, end: 12, label: '收束', description: '把观点压成一句可以转述的话，落回观众身上。' },
            ],
            expression: [
              { aspect: '语气', detail: '像朋友聊天，短句，不端着；关键判断前会停半拍。' },
              { aspect: '句式', detail: '先否定再解释，多用「不是……是……」结构。' },
              { aspect: '节奏', detail: '前 3 秒不留铺垫，后面每 4 秒左右切一次镜头。' },
              { aspect: '包装', detail: '逐句字幕，只给关键词标黄，不整屏花字。' },
            ],
          },
        },
      },
      { ...videoBase, id: 'cv_2', sourceKey: 'douyin:three', creatorId: 'cr_1', title: '今天只做三件事', clip: { ...videoBase.clip, title: '今天只做三件事' }, createdAt: '2026-12-14T10:00:00.000Z' },
      { ...videoBase, id: 'cv_3', sourceKey: 'youtube:habit', creatorId: 'cr_2', title: 'One habit that stuck', platform: 'youtube', clip: { ...videoBase.clip, title: 'One habit that stuck' }, analysis: null, createdAt: '2026-12-13T10:00:00.000Z' },
    ],
  },
  settings: { layout: {}, language: 'zh' },
})

window.__desk = getDesk

createRoot(document.getElementById('root')).render(
  <div className="md-root">
    <div className="md-main">
      <div className="md-content"><StyleView /></div>
    </div>
  </div>,
)
