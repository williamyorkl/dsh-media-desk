// 模型选择器回归：DeepSeek-V4.1-Flash 1214 要能作为初稿模型点选。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { ModelPicker } from '../../client/modelpick.jsx'
import { getDesk, seed, setDesk } from './fake-desk.js'

seed({
  modelPickOpen: true,
  settings: {
    layout: {},
    language: 'zh',
    assistant: { provider: '', model: '' },
    draft: {
      backend: 'auto',
      provider: '',
      model: '',
      effort: 'max',
      localModel: '',
      gemini: { baseUrl: '', model: '', apiKey: '' },
    },
  },
})

// 测试要读/改内存里的状态：挂在 window 上
window.__desk = getDesk
window.__setDesk = setDesk

createRoot(document.getElementById('root')).render(<ModelPicker />)
