// 模型选择：助手模型 + 初稿模型。两者都不指定时跟随 DeepSeek Harness 默认模型。
// 初稿支持：自动挑最优 Gemini / 本机 Antigravity（agy CLI · Pro 订阅）/ 直连 Gemini API / 指定 Harness 里的任意模型（含 DeepSeek）。
import React from 'react'
import { fetchModels, saveAssistant, saveDraftModel, setDesk, useDesk } from './desk.js'
import { t } from './i18n.js'
import { Dialog, Icon } from './ui.jsx'

const EFFORT_LEVELS = ['max', 'xhigh', 'high', 'medium']

/** 模型按钮文案：有角标（如 DeepSeek 的 1214）时一起显示。 */
const modelName = model => (model.badge ? `${model.name} ${model.badge}` : model.name)

export function ModelButton() {
  const model = useDesk(s => s.model)
  const override = useDesk(s => s.settings?.assistant?.model)
  return (
    <button type="button" className="md-open-dock" title={t('助手模型')} onClick={() => setDesk({ modelPickOpen: true })}>
      <Icon name="spark" size={13} />{override || model || t('助手模型')}
    </button>
  )
}

export function ModelPicker() {
  const open = useDesk(s => s.modelPickOpen)
  const override = useDesk(s => s.settings?.assistant)
  const draft = useDesk(s => s.settings?.draft)
  const [data, setData] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const reload = React.useCallback(async (refresh = false) => {
    setBusy(true)
    try {
      const next = await fetchModels(refresh)
      setData(next)
    } catch {
      setData({ providers: [], default: null })
    } finally {
      setBusy(false)
    }
  }, [])
  React.useEffect(() => {
    if (!open) return
    setData(null)
    reload(false)
  }, [open, reload])
  if (!open) return null
  const close = () => setDesk({ modelPickOpen: false })
  const pick = async (provider, model) => {
    setBusy(true)
    if (await saveAssistant({ provider, model })) close()
    setBusy(false)
  }
  const updateDraft = async (patch, closeAfter = false) => {
    setBusy(true)
    const ok = await saveDraftModel(patch)
    if (ok) {
      if (closeAfter) {
        close()
      } else {
        try {
          setData(await fetchModels(false))
        } catch {}
      }
    }
    setBusy(false)
  }
  const pickDraft = (provider, model) => updateDraft({
    backend: provider && model ? 'harness' : 'auto',
    provider,
    model,
    effort: draft?.effort || 'max',
  }, true)

  const isCurrent = (provider, model) => override?.provider === provider && override?.model === model
  const isDraft = (provider, model) => draft?.provider === provider && draft?.model === model
  const draftBackend = draft?.backend || 'auto'
  const draftEffort = draft?.effort || 'max'
  // 初稿可以固定用 Harness 里已接入的任意模型（Gemini、DeepSeek 都行）；不选时自动挑 Gemini
  const draftProviders = data?.providers ?? []
  const draftRoute = data?.draft?.route ?? null
  const local = data?.draft?.local ?? null
  const geminiKey = Boolean(data?.draft?.gemini?.hasKey)
  const localModels = Array.isArray(local?.models) ? local.models : []
  const customLocalModel = draft?.localModel && !localModels.some(m => m.id === draft.localModel)
    ? [{ id: draft.localModel, name: draft.localModel }]
    : []
  const showLocalOptions = Boolean(local?.available && (draftBackend === 'local' || local?.signedIn))
  const draftHint = draftBackend === 'local' && local?.available && !local?.signedIn
    ? t('已选择本机 Antigravity（agy），但尚未登录：请在终端运行 agy login（登录 Google AI Pro 账号）后点击「刷新状态」。')
    : draftRoute
      ? t('这次初稿会用 {model} · 思考 {level}', { model: draftRoute.label, level: draftRoute.effort })
      : local?.available
        ? local.signedIn
          ? t('这次初稿会用本机 Gemini App · 思考 {level}', { level: draftEffort })
          : t('本机 Gemini App 还没登录：在终端运行一次 agy login，初稿就会自动用它。')
        : t('还没接入 Gemini，初稿先用助手模型。到「设置 → 模型」接入 Google 后自动生效。')
  return (
    <Dialog title={t('模型')} onClose={close} width={540}>
      <div className="md-form">
        <div className="md-field">
          <span>{t('助手模型')}</span>
          <div className="md-presets">
            <button type="button" disabled={busy} className={!override?.model ? 'is-on' : ''} onClick={() => pick('', '')}>
              {t('跟随默认')}{data?.default?.model ? `（${data.default.model}）` : ''}
            </button>
          </div>
          <small>{t('不指定时，助手跟随 DeepSeek Harness 的默认模型。')}</small>
        </div>
        {!data ? <p className="md-muted"><span className="md-shimmer">{t('正在读取可用模型…')}</span></p> : null}
        {(data?.providers ?? []).map(p => (
          <div className="md-field" key={p.provider}>
            <span>{p.name}</span>
            <div className="md-presets">
              {p.models.map(m => (
                <button type="button" key={m.id} disabled={busy} className={isCurrent(p.provider, m.id) ? 'is-on' : ''} onClick={() => pick(p.provider, m.id)}>{modelName(m)}</button>
              ))}
            </div>
          </div>
        ))}
        {data && !data.providers.length ? <p className="md-muted">{t('还没有已接入的模型提供方。')}</p> : null}

        <div className="md-field">
          <span>{t('初稿模型')}</span>
          <div className="md-presets">
            <button
              type="button"
              disabled={busy}
              className={draftBackend === 'auto' && !draft?.model ? 'is-on' : ''}
              onClick={() => updateDraft({ backend: 'auto', provider: '', model: '', effort: draftEffort })}
            >
              {t('自动（最好的 Gemini · 思考最高）')}
            </button>
            {local?.available ? (
              <button
                type="button"
                disabled={busy}
                className={draftBackend === 'local' ? 'is-on' : ''}
                onClick={() => updateDraft({ backend: 'local', provider: '', model: '', effort: draftEffort })}
              >
                {t('本机 Antigravity（agy · Pro）')} · {local.signedIn ? t('已登录') : t('未登录')}
              </button>
            ) : null}
            {geminiKey ? (
              <button
                type="button"
                disabled={busy}
                className={draftBackend === 'gemini' ? 'is-on' : ''}
                onClick={() => updateDraft({ backend: 'gemini', provider: '', model: '', effort: draftEffort })}
              >
                {t('直连 Gemini API')}
              </button>
            ) : null}
            {local?.available ? (
              <button type="button" disabled={busy} onClick={() => reload(true)}>
                {t('刷新状态')}
              </button>
            ) : null}
          </div>
          <small>
            {draftHint}
          </small>
        </div>

        {showLocalOptions ? (
          <>
            <div className="md-field">
              <span>{t('Antigravity 模型')}</span>
              <div className="md-presets">
                <button
                  type="button"
                  disabled={busy}
                  className={!draft?.localModel ? 'is-on' : ''}
                  onClick={() => updateDraft({ backend: 'local', provider: '', model: '', localModel: '', effort: draftEffort })}
                >
                  {t('默认最强')}
                </button>
                {[...customLocalModel, ...localModels].map(m => (
                  <button
                    type="button"
                    key={m.id}
                    disabled={busy}
                    className={draft?.localModel === m.id ? 'is-on' : ''}
                    onClick={() => updateDraft({ backend: 'local', provider: '', model: '', localModel: m.id, effort: draftEffort })}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="md-field">
              <span>{t('初稿思考档位')}</span>
              <div className="md-presets">
                {EFFORT_LEVELS.map(level => (
                  <button
                    type="button"
                    key={level}
                    disabled={busy}
                    className={draftEffort === level ? 'is-on' : ''}
                    onClick={() => updateDraft({ effort: level })}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <div className="md-field">
          <span>{t('指定初稿模型（Harness）')}</span>
          <small>{t('点下面任意模型固定；Gemini 和 DeepSeek 都可以，优先于上面的自动选择。')}</small>
        </div>
        {draftProviders.map(p => (
          <div className="md-field" key={`draft-${p.provider}`}>
            <span>{p.name}</span>
            <div className="md-presets">
              {p.models.map(m => (
                <button type="button" key={m.id} disabled={busy} className={isDraft(p.provider, m.id) ? 'is-on' : ''} onClick={() => pickDraft(p.provider, m.id)}>{modelName(m)}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
