// 写稿区的口播时长尺：3–5 分钟算合适，短了/长了直接把差多少字说出来。
import React from 'react'
import { t } from './i18n.js'
import { DURATION_TARGET, SPEAK_RATE, durationReport, formatClock } from '../src/duration.js'

export function DurationMeter({ text }) {
  const report = React.useMemo(() => durationReport(text), [text])
  const state = report.empty ? 'is-empty' : report.inRange ? 'is-ok' : report.short ? 'is-short' : 'is-long'
  const clock = formatClock(report.seconds)
  const line = report.empty
    ? t('3–5 分钟约 {min}–{max} 字', { min: report.targetChars[0], max: report.targetChars[1] })
    : report.inRange
      ? t('约 {time} · 在 3–5 分钟内', { time: clock })
      : report.short
        ? t('约 {time} · 偏短，还差 {n} 字', { time: clock, n: report.shortChars })
        : t('约 {time} · 偏长，超出约 {n} 字', { time: clock, n: report.overChars })
  const detail = t('按 {rate} 字/分钟估算：全文 {chars} 字 ≈ {time}；3–5 分钟约 {min}–{max} 字，目标区间 {from}–{to}', {
    rate: SPEAK_RATE,
    chars: Math.round(report.chars),
    time: clock,
    min: report.targetChars[0],
    max: report.targetChars[1],
    from: `${DURATION_TARGET.min}:00`,
    to: `${DURATION_TARGET.max}:00`,
  })
  // 目标区间的起点（3 分钟）在整个 0–5 分钟条上的位置
  const zoneStart = `${Math.round((report.targetStart / report.targetEnd) * 100)}%`
  return (
    <div className={`md-duration ${state}`} style={{ '--dur-zone': zoneStart }} title={detail}>
      <span className="md-duration-dot" aria-hidden="true" />
      <b>{t('口播')}</b>
      <span className="md-duration-line">{line}</span>
      <span className="md-duration-track" aria-hidden="true"><i style={{ width: `${Math.round(report.fill * 100)}%` }} /></span>
    </div>
  )
}
