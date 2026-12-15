// 六步创作流程：顶部流程条 + 「拆解与立意」面板。
// 流程条只负责导航，不隐藏编辑器；每一步的面板在 post.jsx 里按 stage 切换。
import React from 'react'
import { analyzeItem, loadDesk, openItem, toast } from './desk.js'
import { FLOW_STAGES, flowState, suggestedStage } from '../src/flow.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

function stageMeta(id, info, post) {
  if (id === 'collect') {
    const total = (info.refs ?? 0) + (info.footage ?? 0)
    return total ? t('{n} 条素材', { n: total }) : t('先收集素材')
  }
  if (id === 'decompose') {
    if (info.thesis) return t('已写核心命题')
    if (info.draft) return t('已有初稿')
    return t('待提炼观点')
  }
  if (id === 'video') {
    if (info.segments) return t('{n} 段分镜', { n: info.segments })
    if (post?.videoCard?.raw) return t('剪辑卡已生成')
    return t('待生成视频稿')
  }
  if (id === 'voice') {
    return info.total ? t('配音 {done}/{total}', { done: info.ready, total: info.total }) : t('待配音')
  }
  if (id === 'revise') {
    if (info.beats) return t('{n} 个节拍', { n: info.beats })
    if (post?.lastPolish) return t('已审稿')
    return t('待检查')
  }
  if (id === 'edit') return info.hasFilm ? t('已出片') : t('待剪辑')
  return ''
}

/** 顶部六步流程条：当前步骤高亮，有产物打绿点，建议的下一步加一圈描边。 */
export function FlowSteps({ post, stage, onStage }) {
  const state = flowState(post)
  const suggestion = suggestedStage(post)
  return (
    <nav className="md-flow" aria-label={t('创作流程')}>
      {FLOW_STAGES.map((step, index) => {
        const info = state[step.id] ?? {}
        const isOn = stage === step.id
        const isNext = suggestion === step.id && !isOn
        return (
          <button
            type="button"
            key={step.id}
            className={['md-flow-step', isOn ? 'is-on' : '', info.done ? 'is-done' : '', isNext ? 'is-next' : ''].filter(Boolean).join(' ')}
            aria-current={isOn ? 'step' : undefined}
            title={t(step.hint)}
            onClick={() => onStage(step.id)}
          >
            <span className="md-flow-no">{index + 1}</span>
            <span className="md-flow-text">
              <b>{t(step.label)}</b>
              <small>{stageMeta(step.id, info, post)}</small>
            </span>
            <span className="md-flow-dot" aria-hidden="true" />
          </button>
        )
      })}
    </nav>
  )
}

/**
 * 拆解与立意：把参考素材里已经拆出来的观点摆出来，让作者挑观点、写自己的核心命题，
 * 再由初稿生成把命题和素材一起交给模型。没有拆解过的参考可在这里补拆。
 */
export function DecomposePanel({ post, refs = [], thesis = '', onThesis, onThesisBlur, onGenerate, genBusy = false, confirmGen = false, onGoVideo }) {
  const [busyId, setBusyId] = React.useState('')

  const runAnalyze = async (id) => {
    if (busyId) return
    setBusyId(id)
    try {
      await analyzeItem(id, 5, true)
      await loadDesk()
      toast(t('拆解完成'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusyId('')
    }
  }

  const addPoint = (point) => {
    const value = String(point ?? '').trim()
    if (!value) return
    const current = String(thesis ?? '').trim()
    if (current.includes(value)) return
    onThesis?.(current ? `${current}\n· ${value}` : `· ${value}`)
  }

  const hasDraft = Boolean(String(post?.draft ?? '').trim())

  return (
    <div className="md-decompose-panel">
      <header className="md-decompose-head">
        <b>{t('拆解与立意')}</b>
        <small>{t('把别人的观点拆开，写下你自己要说的那句话')}</small>
      </header>
      <div className="md-decompose-body">
        <section className="md-thesis-card">
          <label htmlFor="md-thesis">
            <b>{t('我的核心命题')}</b>
            <small>{t('一句话写清这篇视频最后要让观众记住什么。初稿、审稿和电影镜头都以它为准，防止写着写着跑题。')}</small>
          </label>
          <textarea
            id="md-thesis"
            rows={4}
            value={thesis}
            onChange={event => onThesis?.(event.target.value)}
            onBlur={onThesisBlur}
            placeholder={t('例：真正的自由，不是逃离关系，而是看清交换之后仍然能选择自己的边界。')}
          />
          <small className="md-thesis-count">{String(thesis ?? '').length} / 2000</small>
        </section>

        <section className="md-decompose-section">
          <div className="md-decompose-sec-head">
            <h4>{t('参考里的观点')}<small>{t('{n} 条', { n: refs.length })}</small></h4>
          </div>
          {refs.length === 0 ? (
            <p className="md-decompose-empty">{t('还没有关联参考。先到「收集」把想拆的帖子或视频加进来。')}</p>
          ) : refs.map(item => {
            const insight = item.insight ?? null
            const points = Array.isArray(insight?.viewpoints) ? insight.viewpoints : []
            return (
              <article key={item.id} className="md-decompose-ref">
                <header>
                  <b>{item.title || t('未命名素材')}</b>
                  <button type="button" className="md-link-btn" onClick={() => openItem(item.id)}>{t('看素材')}</button>
                </header>
                {insight?.core ? <p className="md-decompose-core">{insight.core}</p> : null}
                {points.length ? (
                  <ul className="md-decompose-points">
                    {points.map((row, index) => (
                      <li key={index}>
                        <b>{row.point}</b>
                        {row.why ? <p>{row.why}</p> : null}
                        <button type="button" className="md-decompose-add" onClick={() => addPoint(row.point)}>{t('加入我的观点')}</button>
                      </li>
                    ))}
                  </ul>
                ) : insight?.core ? (
                  <p className="md-decompose-empty">{t('这条只有核心结论，还没有观点拆解。')}</p>
                ) : (
                  <div className="md-decompose-unanalysed">
                    <span>{t('这条还没拆解')}</span>
                    <button type="button" className="md-btn is-small" disabled={Boolean(busyId)} onClick={() => runAnalyze(item.id)}>
                      {busyId === item.id ? t('拆解中…') : t('拆解这条')}
                    </button>
                  </div>
                )}
                {(insight?.knowledge?.length || insight?.ideas?.length) ? (
                  <small className="md-decompose-more">
                    {t('还拆出了 {k} 个知识点 · {i} 个可做选题', { k: insight.knowledge?.length ?? 0, i: insight.ideas?.length ?? 0 })}
                  </small>
                ) : null}
              </article>
            )
          })}
        </section>

        <div className="md-decompose-actions">
          <button type="button" className="md-btn is-primary is-small" disabled={!refs.length || genBusy} onClick={onGenerate}>
            <Icon name="spark" size={12} />
            {genBusy ? t('正在生成…') : confirmGen ? t('确认覆盖当前草稿') : thesis.trim() ? t('按命题生成初稿') : t('按参考生成初稿')}
          </button>
          {hasDraft ? (
            <button type="button" className="md-btn is-small" onClick={onGoVideo}>
              {t('下一步：视频稿 →')}
            </button>
          ) : null}
          {confirmGen ? <small className="md-decompose-hint">{t('覆盖会清空这篇稿子的 AI 标记、标注和讨论记录。')}</small> : null}
          {!refs.length ? <small className="md-decompose-hint">{t('先关联至少一条参考，才能生成初稿。')}</small> : null}
        </div>
      </div>
    </div>
  )
}
