// 标签条：自定义标签（用户大类）+ 社交标签（平台自带话题），两套分开显示。
import React from 'react'
import { useDesk } from './desk.js'
import { socialTagsOf } from './util.js'

export function TagChips({ item, max = 6, compact = false }) {
  const customTags = useDesk(s => s.state?.customTags ?? [])
  const custom = (item.customTags ?? []).map(id => customTags.find(tag => tag.id === id)).filter(Boolean)
  const social = socialTagsOf(item)
  const rows = [
    ...custom.map(tag => ({ key: `c-${tag.id}`, name: tag.name, kind: 'custom' })),
    ...social.map(name => ({ key: `s-${name}`, name, kind: 'social' })),
  ].slice(0, max)
  if (!rows.length) return null
  return (
    <span className={`md-tags ${compact ? 'is-compact' : ''}`}>
      {rows.map(row => (
        <span key={row.key} className={`md-tag md-tag-${row.kind}`}>{row.name}</span>
      ))}
    </span>
  )
}
