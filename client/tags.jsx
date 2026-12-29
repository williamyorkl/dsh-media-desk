// 标签条：自定义标签（用户大类）+ 社交标签（平台自带话题），两套分开显示。
import React from 'react'
import { useDesk } from './desk.js'
import { socialTagsOf } from './util.js'

// useSyncExternalStore 的快照必须稳定：state 还没到时的空数组用同一个引用
const EMPTY_LIST = []

export function TagChips({ item, max = 6, compact = false, more = false }) {
  const customTags = useDesk(s => s.state?.customTags) ?? EMPTY_LIST
  const custom = (item.customTags ?? []).map(id => customTags.find(tag => tag.id === id)).filter(Boolean)
  const social = socialTagsOf(item)
  const all = [
    ...custom.map(tag => ({ key: `c-${tag.id}`, name: tag.name, kind: 'custom' })),
    ...social.map(name => ({ key: `s-${name}`, name, kind: 'social' })),
  ]
  const rows = all.slice(0, max)
  const rest = all.slice(max)
  if (!rows.length) return null
  return (
    <span className={`md-tags ${compact ? 'is-compact' : ''}`}>
      {rows.map((row, index) => (
        <span key={`${row.key}-${index}`} className={`md-tag md-tag-${row.kind}`}>{row.name}</span>
      ))}
      {more && rest.length ? <span className="md-tag md-tag-more" title={rest.map(row => row.name).join(' · ')}>+{rest.length}</span> : null}
    </span>
  )
}
