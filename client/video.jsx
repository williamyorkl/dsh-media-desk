// 视频稿：把 ChatCut 的剪辑执行卡（Chat Card）贴在这里，跟着帖子存。
// 「解析」是纯本地拆卡：片段对到稿子的字符区间、按字数估时间、拆镜头、绑定素材。
// 排时间轴、调 ChatCut 还在后面的步骤。
import React from 'react'
import { loadDesk, mediaSrc, postVideoCard, postVideoPlan, toast, useDesk, videoBind, videoBuild, videoExport, videoJob, videoOpen, videoPick, videoScenes } from './desk.js'
import { t } from './i18n.js'
import { jumpStuck, locate, seekVideo } from './seek.js'
import { Icon } from './ui.jsx'

/** 卡里有几个片段：认「[片段 01｜…]」「## 片段 01｜…」这些写法。 */
export function countSegments(text) {
  const hits = String(text ?? '').match(/(?:^|\n)\s*(?:#{1,4}\s*)?[【[]?\s*片段\s*\d+\s*[｜|]/g)
  return hits ? hits.length : 0
}

/** 毫秒 → 3:05。 */
export function clock(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0))
  const second = Math.round(total / 1000)
  return `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`
}

const PLACEHOLDER = `# 【剪辑卡】标题

## 全局
风格: 电影感认知解说
画幅: 9:16
节奏: 每 2-4 秒切一个景别
BGM: 01-02=低沉大提琴 | 03-05=低频脉冲

[片段 01｜开篇]
- 口播：你有没有经历过这种瞬间？
- 画面：使用《教父》素材——葬礼上泰西欧笑着走近迈克尔；念到“狠狠捅了你一刀”时，硬切迈克尔眼神变冷的特写，快闪 0.5 秒。
- 字幕/音效：高亮【KPI】；切镜头处加 Boom。`

export function VideoPanel({ post }) {
  const [raw, setRaw] = React.useState(post.videoCard?.raw ?? '')
  const [saving, setSaving] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState(post.videoCard?.at ?? null)
  const [plan, setPlan] = React.useState(post.videoPlan ?? null)
  const [parsing, setParsing] = React.useState(false)
  const [build, setBuild] = React.useState(null)
  const [picks, setPicks] = React.useState(post.videoPicks ?? {})
  const videos = useDesk(s => s.state?.items) ?? []
  const videoItems = React.useMemo(() => videos.filter(item => item?.clip?.video?.src || item?.kind === 'video'), [videos])
  const [view, setView] = React.useState(post.videoPlan ? 'plan' : 'raw')
  const latest = React.useRef(raw)
  latest.current = raw

  /** 保存原文；返回是否成功。 */
  const save = async () => {
    if (saving) return false
    setSaving(true)
    try {
      const data = await postVideoCard(post.id, latest.current)
      const at = (data?.posts ?? []).find(row => row.id === post.id)?.videoCard?.at ?? new Date().toISOString()
      setSavedAt(at)
      setDirty(false)
      return true
    } catch (err) {
      toast(err.message, { error: true })
      return false
    } finally {
      setSaving(false)
    }
  }

  const parse = async () => {
    if (parsing) return
    if (dirty && !(await save())) return
    setParsing(true)
    try {
      const data = await postVideoPlan(post.id)
      setPlan(data.plan)
      setView('plan')
    } catch (err) {
      toast(err.message, { error: true })
    } finally {
      setParsing(false)
    }
  }

  /** 跑一个后台任务并轮询进度：建工程和重新导出都走这里。 */
  const runJob = async (start) => {
    if (build && !['done', 'failed'].includes(build.stage)) return
    if (dirty && !(await save())) return
    setBuild({ stage: 'starting', detail: '排队中' })
    try {
      await start()
    } catch (err) {
      toast(err.message, { error: true })
      setBuild({ stage: 'failed', error: err.message })
      return
    }
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      let data = null
      try {
        data = await videoJob(post.id)
      } catch {
        continue
      }
      const job = data?.job ?? null
      setBuild(job ?? { stage: 'starting', detail: '等待 ChatCut…' })
      if (job && ['done', 'failed'].includes(job.stage)) {
        await loadDesk().catch(() => {})
        break
      }
    }
  }

  const startBuild = () => runJob(() => videoBuild(post.id))
  const reExport = () => runJob(() => videoExport(post.id))
  const openProject = async () => {
    try {
      await videoOpen(post.id)
      toast(t('已在 ChatCut 里打开工程'))
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 取一条素材的镜头起点（带缩略图）。 */
  const loadScenes = async (itemId) => {
    const data = await videoScenes(post.id, itemId)
    return data?.scenes ?? []
  }

  /** 记下这一镜从素材的第几秒开始。 */
  const pickScene = async (shotKey, seconds) => {
    try {
      const data = await videoPick(post.id, shotKey, seconds)
      setPicks(data?.picks ?? {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  /** 把《片名》绑到某条视频上，绑完重新解析一遍。 */
  const bind = async (title, itemId) => {
    try {
      const data = await videoBind(post.id, title, itemId)
      if (data?.plan) setPlan(data.plan)
      await loadDesk().catch(() => {})
    } catch (err) {
      toast(err.message, { error: true })
    }
  }

  const segments = countSegments(raw)
  const chars = raw.trim().length
  const render = post.videoRender ?? null
  const aligned = plan ? plan.segments.filter(segment => segment.start !== null).length : 0

  return (
    <div className="md-video-panel">
      <header className="md-video-head">
        <b>{t('视频稿')}</b>
        <small>
          {segments ? t('{n} 个片段', { n: segments }) : t('还没粘卡片')}
          {chars ? ` · ${t('{n} 字', { n: chars })}` : ''}
        </small>
        <span className="md-grow" />
        <span className={`md-video-save ${dirty ? 'is-dirty' : ''}`}>
          {saving ? t('保存中…') : dirty ? t('未保存') : savedAt ? t('已保存') : ''}
        </span>
        <button type="button" className="md-btn is-small" disabled={!dirty || saving} onClick={save}>
          <Icon name="save" size={12} />{t('保存')}
        </button>
        <button type="button" className="md-btn is-small is-primary" disabled={!raw.trim() || parsing} onClick={parse}>
          <Icon name="spark" size={12} />{parsing ? t('解析中…') : plan ? t('重新解析') : t('解析')}
        </button>
      </header>

      <div className="md-video-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'raw'} className={view === 'raw' ? 'is-on' : ''} onClick={() => setView('raw')}>{t('原文')}</button>
        <button type="button" role="tab" aria-selected={view === 'plan'} className={view === 'plan' ? 'is-on' : ''} onClick={() => setView('plan')} disabled={!plan}>{t('解析')}{plan ? <b>{plan.segments.length}</b> : null}</button>
      </div>

      {view === 'raw' || !plan ? (
        <textarea
          className="md-video-input"
          value={raw}
          spellCheck={false}
          placeholder={PLACEHOLDER}
          onChange={event => { setRaw(event.target.value); setDirty(true) }}
          onBlur={save}
        />
      ) : (
        <PlanView
          plan={plan}
          stale={dirty}
          onParse={parse}
          parsing={parsing}
          build={build}
          render={render}
          onBuild={startBuild}
          onExport={reExport}
          onOpen={openProject}
          videos={videoItems}
          onBind={bind}
          picks={picks}
          onScenes={loadScenes}
          onPick={pickScene}
        />
      )}

      <footer className="md-video-foot">
        <p>{t('先原样存着。解析成镜头表是本地做的；排时间轴、调 ChatCut 剪辑是下一步。')}</p>
        <p className="md-video-tip">
          {t('写法：片段按稿子的自然段分，每段的「口播」直接抄正文；画面用 @片名 | 画面描述 | 触发=念到“…” | 效果。')}
        </p>
      </footer>
    </div>
  )
}

/** 出片阶段的中文名。 */
const STAGE_LABEL = {
  starting: '准备',
  voice: '合成配音',
  project: '建 ChatCut 工程',
  assets: '导入素材',
  shots: '排画面',
  captions: '上字幕',
  music: '铺 BGM',
  export: '导出成片',
  done: '完成',
}

/** 解析结果：左边成片、右边镜头表；点镜头表上的时间，成片跳到那儿。 */
function PlanView({ plan, stale, onParse, parsing, build, render, onBuild, onExport, onOpen, videos = [], onBind, picks = {}, onScenes, onPick }) {
  const [sceneFor, setSceneFor] = React.useState(null)
  const [sceneCache, setSceneCache] = React.useState({})
  const [now, setNow] = React.useState(-1)
  const [stuck, setStuck] = React.useState(false)
  const player = React.useRef(null)
  const wanted = React.useRef(-1)
  const film = Boolean(render?.file)
  const busy = Boolean(build && !['done', 'failed'].includes(build.stage))
  // 播放头在哪一段、哪一镜：亮起来，review 时一眼知道成片走到稿子哪儿了
  const where = film ? locate(plan.segments, now) : { seg: -1, shot: -1 }

  /** 点时间节点：成片跳到那儿（顺带播起来）；还没成片就只记下位置。 */
  const jump = (ms) => {
    if (!Number.isFinite(Number(ms))) return
    setNow(Math.round(Number(ms)))
    if (!film) return
    wanted.current = Number(ms) / 1000
    setStuck(false)
    seekVideo(player.current, ms)
  }

  /** 播放器自己动了（播放、拖进度条）：跟着更新高亮，并检查这次跳转到底成没成。 */
  const follow = (event) => {
    const video = event.target
    const current = Number(video?.currentTime) || 0
    setNow(Math.round(current * 1000))
    if (!film || wanted.current < 0) return
    const end = video.seekable?.length ? video.seekable.end(video.seekable.length - 1) : 0
    const bad = jumpStuck({ current, target: wanted.current, seekableEnd: end, duration: video.duration })
    setStuck(bad)
    if (!bad) wanted.current = -1
  }

  /** 点「场景」：展开这一条素材的镜头缩略图；再点一次收起。 */
  const toggleScenes = async (segment, shot) => {
    const key = `${segment.no}-${shot.index}`
    if (sceneFor === key) {
      setSceneFor(null)
      return
    }
    setSceneFor(key)
    const itemId = shot.materialItemId
    if (!itemId || sceneCache[itemId]) return
    try {
      const scenes = await onScenes?.(itemId)
      setSceneCache(current => ({ ...current, [itemId]: scenes ?? [] }))
    } catch {
      setSceneCache(current => ({ ...current, [itemId]: [] }))
    }
  }
  const aligned = plan.segments.filter(segment => segment.start !== null).length
  const missing = plan.refs.filter(ref => !ref.itemId)
  // 解析比出片新：成片是按旧稿剪的，时间可能对不上，先提示一声
  const planAt = Date.parse(plan.at ?? '')
  const filmAt = Date.parse(render?.at ?? '')
  const staleFilm = film && Number.isFinite(planAt) && Number.isFinite(filmAt) && planAt > filmAt + 1000
  return (
    <div className="md-video-plan">
      <div className="md-video-plan-head">
        <b>{t('{n} 段 · 约 {time}', { n: plan.segments.length, time: clock(plan.totalMs) })}</b>
        <small className={aligned === plan.segments.length ? 'is-ok' : 'is-warn'}>
          {t('{a}/{b} 段对上稿子', { a: aligned, b: plan.segments.length })}
        </small>
        {plan.timing === 'estimated' ? (
          <small className="md-video-timing" title={t('还没合成配音，时间是按字数估的，跟成片会有偏差。')}>{t('时间按字数估')}</small>
        ) : null}
        <span className="md-grow" />
        {stale ? <button type="button" className="md-btn is-small" disabled={parsing} onClick={onParse}>{t('卡片改过了，重新解析')}</button> : null}
        <button type="button" className="md-btn is-small is-primary" disabled={busy} onClick={onBuild}>
          <Icon name="film" size={12} />{busy ? t('剪着…') : t('在 ChatCut 里剪')}
        </button>
      </div>

      {build ? (
        <div className={`md-video-build ${build.stage === 'failed' ? 'is-error' : ''}`}>
          {build.stage === 'failed'
            ? <b>{t('出片失败：{error}', { error: build.error || build.detail || '未知错误' })}</b>
            : build.stage === 'done'
              ? <b>{t('成片好了')}</b>
              : <b>{t('正在出片：{stage}', { stage: STAGE_LABEL[build.stage] ?? build.detail ?? build.stage })}</b>}
        </div>
      ) : null}

      <div className={`md-video-body ${film ? 'has-film' : 'is-empty'}`}>
        <div className="md-video-stage">
          {film ? (
            <div className="md-video-result">
              <video
                ref={player}
                src={mediaSrc(render.file, render.at)}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={follow}
                onTimeUpdate={follow}
                onSeeked={follow}
              />
              <div className="md-video-result-bar">
                <small>
                  {t('{n} 个镜头 · {m} 张字幕', { n: render.shotCount ?? 0, m: render.captionCount ?? 0 })}
                  {render.quality?.fallback ? ` · ${t('{n} 条素材回退到低清', { n: render.quality.fallback })}` : ''}
                </small>
                <div className="md-video-result-acts">
                  <button type="button" className="md-btn is-small" onClick={onOpen}><Icon name="upRight" size={11} />{t('在 ChatCut 里改')}</button>
                  <button type="button" className="md-btn is-small" disabled={busy} onClick={onExport}><Icon name="refresh" size={11} />{t('重新导出')}</button>
                </div>
              </div>
              {stuck ? <p className="md-video-stale">{t('这条成片在当前页面跳不动（播放器拿不到可定位的进度），刷新一次页面再试。')}</p> : null}
              {staleFilm ? <p className="md-video-stale">{t('这版成片是改稿前剪的，时间可能对不上，重新导出后再对。')}</p> : null}
            </div>
          ) : (
            <div className="md-video-stage-empty">
              <b>{t('成片还没出来')}</b>
              <p>{t('点「在 ChatCut 里剪」出一版；成片会放在这里，点稿子上的时间就能跳过去对画面。')}</p>
            </div>
          )}
        </div>

        <div className="md-video-script">
          {plan.refs.length ? (
            <div className="md-video-refs">
              {plan.refs.map(ref => (
                <label key={ref.title} className={`md-ref-row ${ref.itemId ? 'is-ok' : 'is-missing'}`}>
                  <span className="md-ref-name">《{ref.title}》·{ref.count}</span>
                  <select
                    className="md-ref-pick"
                    value={ref.itemId ?? ''}
                    onChange={event => onBind?.(ref.title, event.target.value)}
                  >
                    <option value="">{ref.itemId ? t('取消绑定') : t('选择素材…')}</option>
                    {videos.map(item => (
                      <option key={item.id} value={item.id}>{String(item.alias || item.title || item.id).slice(0, 30)}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          ) : null}

          <ol className="md-shot-list">
            {plan.segments.map((segment, segIndex) => (
              <li
                key={segment.no}
                className={[segment.start === null ? 'is-missing' : '', where.seg === segIndex ? 'is-on' : ''].filter(Boolean).join(' ')}
              >
                <header>
                  <button
                    type="button"
                    className="md-shot-head"
                    disabled={!film}
                    title={film ? t('跳到 {time}', { time: clock(segment.startMs) }) : t('成片还没出来')}
                    onClick={() => jump(segment.startMs)}
                  >
                    <time>{clock(segment.startMs)}</time>
                    <b>{t('片段 {no}｜{title}', { no: segment.no, title: segment.title })}</b>
                    <small>{t('{n} 镜', { n: segment.shots.length })}</small>
                  </button>
                </header>
                <ul>
                  {segment.shots.map((shot, index) => {
                    const key = `${segment.no}-${shot.index}`
                    const pick = picks[key]
                    const open = sceneFor === key
                    const scenes = shot.materialItemId ? sceneCache[shot.materialItemId] : null
                    return (
                      <li key={index} className={where.seg === segIndex && where.shot === index ? 'is-on' : ''}>
                        <button
                          type="button"
                          className="md-shot-time"
                          disabled={!film}
                          title={film ? t('跳到 {time}', { time: clock(shot.atMs) }) : t('成片还没出来')}
                          onClick={() => jump(shot.atMs)}
                        >
                          {clock(shot.atMs)}
                        </button>
                        <span>
                          {shot.material ? <em>《{shot.material}》</em> : null}
                          {shot.text}
                        </span>
                        {shot.effect ? <small>{shot.effect}</small> : null}
                        {shot.materialItemId ? (
                          <button type="button" className={`md-shot-scene ${pick !== undefined ? 'is-on' : ''}`} onClick={() => toggleScenes(segment, shot)}>
                            {pick !== undefined ? t('从 {time} 起', { time: clock(pick * 1000) }) : t('场景')}
                          </button>
                        ) : null}
                        {open ? (
                          <div className="md-scene-strip">
                            {!scenes ? <span className="md-scene-loading">{t('切镜头中…')}</span> : null}
                            {scenes?.length ? scenes.map((scene, i) => (
                              <button
                                type="button"
                                key={i}
                                className={pick !== undefined && Math.abs(pick - scene.t) < 0.2 ? 'is-on' : ''}
                                title={t('从 {time} 起', { time: clock(scene.t * 1000) })}
                                onClick={() => onPick?.(key, scene.t)}
                              >
                                {scene.thumb ? <img src={scene.thumb} alt="" loading="lazy" /> : <span className="md-scene-empty" />}
                                <small>{clock(scene.t * 1000)}</small>
                              </button>
                            )) : null}
                            {scenes?.length ? <button type="button" className="md-scene-reset" onClick={() => onPick?.(key, null)}>{t('从头')}</button> : null}
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </li>
            ))}
          </ol>

          {plan.warnings.length ? (
            <div className="md-video-warn">
              <b>{t('{n} 条要处理', { n: plan.warnings.length })}</b>
              <ul>{plan.warnings.slice(0, 8).map((text, index) => <li key={index}>{text}</li>)}</ul>
            </div>
          ) : null}
          {missing.length ? <p className="md-video-hint">{t('缺的素材先去「素材」里收藏，标题带上片名（比如“教父”），解析就能自动绑上。')}</p> : null}
        </div>
      </div>
    </div>
  )
}
