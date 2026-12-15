// 修改阶段：总编审稿 + 情绪节拍（钩子/共情/反转/爽点/收尾）+ 按片段修改。
// 审稿只给诊断和可编辑的润色稿，用户 Review 确认后才覆盖正文。
import React from 'react'
import { loadDesk, postPolish, setDesk, toast } from './desk.js'
import { t } from './i18n.js'
import { Icon } from './ui.jsx'

const ACTION_LABEL = {
  delete: { text: '建议删除', cls: 'is-del' },
  replace: { text: '建议替换', cls: 'is-rep' },
  hook: { text: '强化钩子', cls: 'is-hook' },
  soundbite: { text: '原声爆点', cls: 'is-sfx' },
  tighten: { text: '收紧节奏', cls: 'is-tight' },
  empathy: { text: '补共情点', cls: 'is-empathy' },
  payoff: { text: '强化爽点', cls: 'is-payoff' },
}

const BEAT_LABEL = {
  hook: '钩子',
  empathy: '共情',
  turn: '反转',
  payoff: '爽点',
  ending: '收尾',
}

function Strength({ value }) {
  const strength = Math.max(1, Math.min(5, Math.round(Number(value) || 3)))
  return (
    <span className="md-beat-strength" title={t('情绪强度 {n}/5', { n: strength })} aria-label={t('情绪强度 {n}/5', { n: strength })}>
      {'●'.repeat(strength)}{'○'.repeat(5 - strength)}
    </span>
  )
}

export function PolishPanel({ post, project, hasDraft, thesis = '', slices = [], onAskSlice, onBeforeRun, onApply, onGoVideo }) {
  const [instruction, setInstruction] = React.useState(post.lastPolish?.instruction ?? '')
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState(post.lastPolish ?? null)
  const [editTitle, setEditTitle] = React.useState(post.lastPolish?.revisedTitle ?? post.title ?? '')
  const [editDraft, setEditDraft] = React.useState(post.lastPolish?.revisedDraft ?? '')
  const [applied, setApplied] = React.useState(false)

  React.useEffect(() => {
    setResult(post.lastPolish ?? null)
    setEditTitle(post.lastPolish?.revisedTitle ?? post.title ?? '')
    setEditDraft(post.lastPolish?.revisedDraft ?? '')
    setApplied(false)
  }, [post.id])

  const run = async () => {
    if (busy) return
    setBusy(true)
    setApplied(false)
    try {
      await onBeforeRun?.()
      const data = await postPolish(post.id, instruction)
      if (data?.polish) {
        setResult(data.polish)
        setEditTitle(data.polish.revisedTitle || post.title || '')
        setEditDraft(data.polish.revisedDraft || '')
      }
      await loadDesk().catch(() => {})
      toast(t('总编审稿完成，请 Review 后决定是否采用'))
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setBusy(false)
    }
  }

  const confirmApply = async () => {
    if (!editDraft.trim()) return
    await onApply?.({ title: editTitle.trim(), draft: editDraft })
    setApplied(true)
  }

  const persona = project?.persona ?? null
  const beats = result?.beats ?? null
  const hasBeats = Boolean(beats && (beats.summary || beats.items?.length || beats.missing?.length))

  return (
    <div className="md-polish-panel">
      <header className="md-video-head">
        <b>{t('修改：审稿与情绪节拍')}</b>
        <small>{t('查结构、钩子、共情和爽点，由你 Review 确认')}</small>
        <span className="md-grow" />
        <button type="button" className="md-btn is-small is-primary" disabled={!hasDraft || busy} onClick={run}>
          <Icon name="spark" size={12} />{busy ? t('审稿中…') : result ? t('重新审稿') : t('开始审稿润色')}
        </button>
      </header>

      <div className="md-polish-body">
        <div className={`md-polish-persona ${persona?.positioning ? 'is-set' : 'is-missing'}`}>
          {persona?.positioning ? (
            <>
              <b>{t('当前频道人设 · {name}', { name: project?.name || '' })}</b>
              <p>{persona.positioning}</p>
            </>
          ) : (
            <>
              <b>{t('还没配置频道人设')}</b>
              <p>{t('建议先去频道页设定定位与剪裁边界，AI 才知道该帮你删掉哪些偏题段落。')}</p>
              {project?.id ? (
                <button type="button" className="md-btn is-small" onClick={() => setDesk({ view: 'project', projectId: project.id })}>
                  {t('去设定频道人设')}
                </button>
              ) : null}
            </>
          )}
        </div>

        {thesis.trim() ? (
          <div className="md-polish-thesis">
            <small>{t('围绕你的核心命题')}</small>
            <p>{thesis.trim()}</p>
          </div>
        ) : null}

        <label className="md-polish-ask">
          <span>{t('本次审稿补充要求（可选）')}</span>
          <input
            value={instruction}
            onChange={e => setInstruction(e.target.value)}
            placeholder={t('例：删掉现实地理举例，强化前 3 秒钩子和同事背刺的共情点')}
          />
        </label>

        {busy ? (
          <div className="md-polish-empty">
            <b>{t('总编正在逐段审校你的视频稿…')}</b>
            <p>{t('会对照频道定位检查冗余/无电影载体的段落，标出钩子、共情、反转、爽点和收尾，并生成可 Review 的润色稿。')}</p>
          </div>
        ) : !result ? (
          <div className="md-polish-empty">
            <b>{hasDraft ? t('先用 6 个问题检查这篇稿子') : t('先写下核心命题或草稿')}</b>
            <p>{hasDraft
              ? t('点「开始审稿润色」：AI 会给出结构诊断、情绪节拍（哪段负责钩子/共情/反转/爽点/收尾，缺什么）和完整润色稿，不会直接覆盖原稿。')
              : t('到「拆解」写下核心命题，或直接在左侧起草。')}</p>
          </div>
        ) : (
          <div className="md-polish-result">
            {result.summary ? (
              <section className="md-polish-sec">
                <h4>{t('总编诊断结论')}</h4>
                <p className="md-polish-summary">{result.summary}</p>
              </section>
            ) : null}

            {hasBeats ? (
              <section className="md-polish-sec md-beats">
                <h4>{t('情绪节拍（钩子 → 共情 → 反转 → 爽点 → 收尾）')}</h4>
                {beats.summary ? <p className="md-polish-summary">{beats.summary}</p> : null}
                {beats.items?.length ? (
                  <ol className="md-beat-list">
                    {beats.items.map((row, index) => (
                      <li key={index} className="md-beat-row">
                        <span className={`md-beat-role is-${row.role}`}>{t(BEAT_LABEL[row.role] ?? row.role)}</span>
                        <div className="md-beat-main">
                          <div className="md-beat-head">
                            {row.target ? <em>“{row.target}”</em> : null}
                            <Strength value={row.strength} />
                          </div>
                          {row.note ? <p>{row.note}</p> : null}
                          {row.fix ? <p className="is-fix">{t('改法：')}{row.fix}</p> : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {beats.missing?.length ? (
                  <div className="md-beat-missing">
                    <b>{t('缺的 / 偏弱的节拍：')}</b>
                    <span>{beats.missing.join('；')}</span>
                  </div>
                ) : null}
              </section>
            ) : null}

            {result.diagnosis?.length ? (
              <section className="md-polish-sec">
                <h4>{t('结构删改建议（{n} 条）', { n: result.diagnosis.length })}</h4>
                <ul className="md-polish-diag">
                  {result.diagnosis.map((row, idx) => {
                    const meta = ACTION_LABEL[row.action] ?? ACTION_LABEL.tighten
                    return (
                      <li key={idx}>
                        <div className="md-polish-diag-head">
                          <span className={`md-polish-tag ${meta.cls}`}>{t(meta.text)}</span>
                          {row.target ? <em>“{row.target}”</em> : null}
                        </div>
                        {row.reason ? <p>{row.reason}</p> : null}
                        {row.suggestion ? <p className="is-sug">{t('建议：')}{row.suggestion}</p> : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ) : null}

            {result.filmIdeas?.length ? (
              <section className="md-polish-sec">
                <h4>{t('匹配电影切片构想（{n} 条）', { n: result.filmIdeas.length })}</h4>
                <ul className="md-polish-films">
                  {result.filmIdeas.map((film, idx) => (
                    <li key={idx}>
                      <b>《{film.alias || film.movie}》</b>
                      <span>{film.scene || film.purpose}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="md-polish-sec">
              <h4>{t('润色后核心视频稿（确认前可直接微调）')}</h4>
              <input
                className="md-polish-title-in"
                value={editTitle}
                onChange={e => setEditTitle(e.target.value)}
                placeholder={t('润色后标题')}
              />
              <textarea
                className="md-polish-draft-in"
                rows={12}
                value={editDraft}
                onChange={e => setEditDraft(e.target.value)}
              />
              <div className="md-polish-confirm">
                <button type="button" className="md-btn is-small is-primary" disabled={!editDraft.trim()} onClick={confirmApply}>
                  <Icon name="check" size={12} />{applied ? t('已采用到正文') : t('确认采用润色稿')}
                </button>
                {applied ? (
                  <button type="button" className="md-btn is-small" onClick={onGoVideo}>
                    <Icon name="film" size={12} />{t('去视频稿一键搜片与索引 →')}
                  </button>
                ) : null}
              </div>
            </section>
          </div>
        )}

        <section className="md-polish-sec md-slices">
          <h4>{t('按片段修改（{n}）', { n: slices.length })}</h4>
          <p className="md-slices-hint">{t('稿子已经切成片段。点「改这段」就开一个只针对这段的独立讨论；也可以在左侧直接选中任意文字提问。')}</p>
          {slices.length ? (
            <ol className="md-slice-list">
              {slices.map(slice => (
                <li key={slice.no} className="md-slice-row">
                  <span className="md-slice-no">{slice.no}</span>
                  <p title={slice.text}>{slice.text}</p>
                  <button type="button" className="md-btn is-small" onClick={() => onAskSlice?.(slice)}>{t('改这段')}</button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="md-slices-hint">{t('左侧还没有稿子，先写一段或生成初稿。')}</p>
          )}
        </section>
      </div>
    </div>
  )
}
