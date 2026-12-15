// 预览弹窗单独回归：同一套真组件，喂三种素材（HTML 动效 / 静帧 / 视频）和竖横两种比例。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { VisualPreview } from '../../client/video.jsx'

const at = '2026-12-15T00:00:00.000Z'
const assets = [
  {
    label: '竖屏动效',
    asset: {
      kind: 'motion', file: 'media-desk/files/ag_motion_segment.html', width: 1080, height: 1920, at,
      source: 'motion-harness', model: 'gemini-pro-svg', prompt: '竖屏科普信息动效',
    },
  },
  {
    label: '竖屏静帧',
    asset: {
      kind: 'image', file: 'media-desk/files/ag_image_segment.jpg', width: 756, height: 1344, at,
      source: 'antigravity', model: 'gemini-pro-image', prompt: '竖屏静帧',
    },
  },
  {
    label: '竖屏视频',
    asset: {
      kind: 'video', file: 'out/sample.webm', width: 240, height: 426, at,
      source: 'test', model: 'ffmpeg', prompt: '竖屏视频',
    },
  },
  {
    label: '横屏静帧',
    asset: {
      kind: 'image', file: 'media-desk/files/ag_image_wide.jpg', width: 1280, height: 720, at,
      source: 'test', model: 'pillow', prompt: '横屏静帧',
    },
  },
]

const rows = assets.map(({ label, asset }, i) => ({
  asset,
  segment: { no: i + 1, title: label, visualKey: `preview-${i}` },
  shot: { index: 0, segmentWide: true },
}))

function App() {
  const [index, setIndex] = React.useState(0)
  return (
    <VisualPreview
      rows={rows}
      index={index}
      onIndex={setIndex}
      onClose={() => {}}
    />
  )
}

createRoot(document.getElementById('root')).render(<App />)
