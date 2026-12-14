// 模型选择：助手模型 + 初稿模型。两者都不指定时跟随 DeepSeek Harness 默认模型。
// 初稿的默认是「已接入的 Gemini 里最强的一档 + 最高思考档」，没接 Gemini 才回落到助手模型。
import React from 'react'
import { fetchModels, saveAssistant, saveDraftModel, setDesk, useDesk } from './desk.js'
import { t } from './i18n.js'
import { Dialog, Icon } from './ui.jsx'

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
  React.useEffect(() => {
    if (!open) return
    setData(null)
    fetchModels().then(setData).catch(() => setData({ providers: [], default: null }))
  }, [open])
  if (!open) return null
  const close = () => setDesk({ modelPickOpen: false })
  const pick = async (provider, model) => {
    setBusy(true)
    if (await saveAssistant({ provider, model })) close()
    setBusy(false)
  }
  const pickDraft = async (provider, model) => {
    setBusy(true)
    if (await saveDraftModel({ provider, model, effort: 'max' })) close()
    setBusy(false)
  }
  const isCurrent = (provider, model) => override?.provider === provider && override?.model === model
  const isDraft = (provider, model) => draft?.provider === provider && draft?.model === model
  // 初稿只列 Gemini：它是给写作留的一档，别的模型走「助手模型」就够了
  const geminiProviders = (data?.providers ?? [])
    .map(p => ({ ...p, models: p.models.filter(m => /gemini/i.test(m.id)) }))
    .filter(p => p.models.length)
  const draftRoute = data?.draft?.route ?? null
  const local = data?.draft?.local ?? null
  const draftHint = draftRoute
    ? t('这次初稿会用 {model} · 思考 {level}', { model: draftRoute.label, level: draftRoute.effort })
    : local?.available
      ? local.signedIn
        ? t('这次初稿会用本机 Gemini App · 思考 {level}', { level: draft?.effort || 'max' })
        : t('本机 Gemini App 还没登录：在终端运行一次 agy login，初稿就会自动用它。')
      : t('还没接入 Gemini，初稿先用助手模型。到「设置 → 模型」接入 Google 后自动生效。')
  return (
    <Dialog title={t('模型')} onClose={close} width={520}>
      <div className="md-form">
        <div className="md-field">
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
                <button type="button" key={m.id} disabled={busy} className={isCurrent(p.provider, m.id) ? 'is-on' : ''} onClick={() => pick(p.provider, m.id)}>{m.name}</button>
              ))}
            </div>
          </div>
        ))}
        {data && !data.providers.length ? <p className="md-muted">{t('还没有已接入的模型提供方。')}</p> : null}

        <div className="md-field">
          <span>{t('初稿模型')}</span>
          <div className="md-presets">
            <button type="button" disabled={busy} className={!draft?.model ? 'is-on' : ''} onClick={() => pickDraft('', '')}>
              {t('自动（最好的 Gemini · 思考最高）')}
            </button>
          </div>
          <small>
            {draftHint}
          </small>
        </div>
        {geminiProviders.map(p => (
          <div className="md-field" key={`draft-${p.provider}`}>
            <span>{p.name}</span>
            <div className="md-presets">
              {p.models.map(m => (
                <button type="button" key={m.id} disabled={busy} className={isDraft(p.provider, m.id) ? 'is-on' : ''} onClick={() => pickDraft(p.provider, m.id)}>{m.name}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
