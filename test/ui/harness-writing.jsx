// 写稿处的「写作风格与规则」弹窗回归页。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { WritingStylesDialog } from '../../client/writing.jsx'
import { seed } from './fake-desk.js'

const style = (id, name, category, summary, sample) => ({
  id, preset: true, category, icon: '🎬', name, summary, samples: [sample], words: [], avoid: [],
})

seed({
  state: {
    posts: [], items: [], projects: [], customTags: [], angles: [], people: [], accounts: [], metrics: [], layouts: {},
    creators: [], creatorVideos: [],
    activeStyleId: 'preset_vlog',
    styles: [
      { id: 'st_mine', source: '手动', icon: '✍️', name: '我的口播风格', summary: '像朋友聊天，短句，先给结论。', samples: ['我试了一下，前十分钟很惊艳。'], words: ['说白了'], avoid: ['颠覆'] },
      style('preset_vlog', 'Vlog 日常博主', 'Vlog 生活', '像朋友带着镜头过一天，琐碎、有趣，结尾留一点小感受。', '今天本来只想下楼拿个快递，结果在楼下坐了一个小时。'),
      style('preset_home', '独居家居博主', 'Vlog 生活', '把普通的房间和日子拍得舒服，也把花了多少钱老实告诉你。', '下午四点，光刚好走到这张桌子上。'),
      style('preset_reading', '读书笔记博主', '观点认知', '不复述全书，只讲一个改变你想法的观点。', '读到这一页我才意识到，我不是没时间。'),
    ],
    skills: [
      { id: 's1', name: '开头先给数字', rule: '开头 50 字内出现一个具体数字或结果，不做背景铺垫。', status: 'active' },
      { id: 's2', name: '标题里写读者原话', rule: '从评论区摘原句放进标题。', status: 'proposed' },
    ],
  },
  settings: { layout: {}, language: 'zh' },
})

createRoot(document.getElementById('root')).render(
  <div className="md-root">
    <div className="md-main">
      <div className="md-content">
        <WritingStylesDialog onClose={() => {}} />
      </div>
    </div>
  </div>,
)
