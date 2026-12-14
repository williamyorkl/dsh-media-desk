// 核心视频稿总编审稿与润色面板（用户 Review 后再确认采用）。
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
}

export function PolishPanel({ post, project, hasDraft, onBeforeRun, onApply, onGoVideo }) {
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

  return (
    <div className="md-polish-panel">
      <header className="md-video-head">
        <b>{t('AI 审稿润色')}</b>
        <small>{t('按频道人设做结构审校，由你 Review 确认')}</small>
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

        <label className="md-polish-ask">
          <span>{t('本次审稿补充要求（可选）')}</span>
          <input
            value={instruction}
            onChange={e => setInstruction(e.target.value)}
            placeholder={t('例：删掉现实地理举例，强化《沙丘》海洋与沙漠反差，加强前 3 秒钩子')}
          />
        </label>

        {busy ? (
          <div className="md-polish-empty">
            <b>{t('总编正在逐段审校你的视频稿…')}</b>
            <p>{t('会对照频道定位检查冗余/无电影载体的段落、设计原声爆点并生成可 Review 的润色稿。')}</p>
          </div>
        ) : !result ? (
          <div className="md-polish-empty">
            <b>{t('先在左侧写下你的核心中心思想')}</b>
            <p>{t('点「开始审稿润色」后，AI 会先指出偏离频道定位、缺电影画面承载的段落并给出完整润色版，不会直接覆盖你的原稿。')}</p>
          </div>
        ) : (
          <div className="md-polish-result">
            {result.summary ? (
              <section className="md-polish-sec">
                <h4>{t('总编诊断结论')}</h4>
                <p className="md-polish-summary">{result.summary}</p>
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
      </div>
    </div>
  )
}
