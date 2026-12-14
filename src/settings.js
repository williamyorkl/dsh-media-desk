// 工作台设置。密钥和内容数据分开存放，文件权限 600，也不会返回给浏览器。
import { chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tr } from './i18n.js'
import { clampLayoutValue, DEFAULT_CLIP_GRID, DEFAULT_CLIP_GRID_PORTRAIT, LAYOUT_LIMITS, normalizeClipGrid } from './layout.js'

const DEFAULTS = {
  image: { source: 'http', protocol: 'openai', baseUrl: '', model: '', apiKey: '', size: '1536x1024', quality: '', toolSize: '1536x1024', toolQuality: '', extra: '' },
  // 视觉语义索引模型：留空时若生图配置了智谱密钥，会自动复用 glm-4v-flash
  vision: { baseUrl: '', model: '', apiKey: '' },
  // 助手文字模型：空对象表示跟随 DeepSeek Harness 默认模型
  assistant: { provider: '', model: '' },
  // 初稿模型：空表示自动挑 Gemini（Harness 路由 > 直连 Key > 本机 Gemini App）；
  // 填了就是指定 Harness 路由（任意模型，含 DeepSeek），思考开到最大
  draft: {
    provider: '', model: '', effort: 'max', backend: 'auto', localModel: '',
    // Gemini API 直连（AI Studio Key）：baseUrl 空用官方地址，model 空按可用性自动换档
    gemini: { baseUrl: '', model: '', apiKey: '' },
  },
  voice: '',
  // 口播音频（本机 ChatTTS）：音色、线程、默认停顿、以及换机器时要改的路径
  voiceAudio: {
    seed: 13, threads: 4, gap: 0.45, pythonPath: '', modelDir: '',
    // 引擎：local = 本机 ChatTTS；qwen = 阿里云百炼
    backend: 'local',
    qwen: { apiKey: '', baseUrl: '', model: 'qwen-audio-3.1-tts-plus', voice: 'longanhuan_v3.1', instruction: '' },
    // 收藏的音色 id（音色选择器里的「收藏」页）
    favorites: [],
  },
  exportDir: '',
  clip: { storage: 'local', bucket: '', domain: '', prefix: 'media-desk/clips', asr: { enabled: true, model: '', lang: 'zh' } },
  generateImages: true,
  imageCount: 2,
  shotCount: 6,
  language: 'auto',
  // 界面布局：助手栏宽度 + 素材详情的格子（横屏 / 竖屏各一套，拖过就记住）
  layout: {
    // 口播稿对照的字号（像素）
    voiceSize: 15,
    // 左边栏是否收起：首页/项目页一套，编辑器（帖子页）默认收起，留出写字的地方
    railCollapsed: false,
    editorRailCollapsed: true,
    chatWidth: LAYOUT_LIMITS.chatWidth.fallback,
    clipGrid: DEFAULT_CLIP_GRID.map(row => ({ ...row })),
    clipGridPortrait: DEFAULT_CLIP_GRID_PORTRAIT.map(row => ({ ...row })),
  },
}

function clamp(value, min, max, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback
}

export class Settings {
  constructor(root) {
    this.file = join(root, 'settings.json')
    this.value = null
  }

  async read() {
    // 每次都读文件：桌面版和 Web 版可能同时运行
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'))
      this.value = {
        ...DEFAULTS,
        ...saved,
        image: { ...DEFAULTS.image, ...saved.image },
        vision: { ...DEFAULTS.vision, ...(saved.vision ?? {}) },
        assistant: { ...DEFAULTS.assistant, ...(saved.assistant ?? {}) },
        draft: {
          ...DEFAULTS.draft,
          ...(saved.draft ?? {}),
          gemini: { ...DEFAULTS.draft.gemini, ...(saved.draft?.gemini ?? {}) },
        },
        voiceAudio: {
          ...DEFAULTS.voiceAudio,
          ...(saved.voiceAudio ?? {}),
          qwen: { ...DEFAULTS.voiceAudio.qwen, ...(saved.voiceAudio?.qwen ?? {}) },
        },
        clip: { ...DEFAULTS.clip, ...(saved.clip ?? {}) },
        layout: {
          ...DEFAULTS.layout,
          ...(saved.layout ?? {}),
          voiceSize: clampLayoutValue('voiceSize', saved.layout?.voiceSize ?? 15),
          railCollapsed: saved.layout?.railCollapsed === true,
          editorRailCollapsed: saved.layout?.editorRailCollapsed !== false,
          clipGrid: normalizeClipGrid(saved.layout?.clipGrid ?? DEFAULT_CLIP_GRID),
          clipGridPortrait: normalizeClipGrid(saved.layout?.clipGridPortrait ?? DEFAULT_CLIP_GRID_PORTRAIT, DEFAULT_CLIP_GRID_PORTRAIT),
        },
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
      this.value = structuredClone(DEFAULTS)
    }
    return this.value
  }

  /** 空密钥表示不修改，clearKey 才会删除。 */
  async update(patch) {
    const current = await this.read()
    const next = structuredClone(current)
    const image = patch.image ?? {}
    if (image.source !== undefined) {
      if (!['http', 'tool'].includes(image.source)) throw Object.assign(new Error(tr('生图来源无效')), { status: 400 })
      next.image.source = image.source
    }
    if (image.protocol !== undefined) {
      if (!['openai', 'bailian', 'wan'].includes(image.protocol)) throw Object.assign(new Error(tr('生图协议无效')), { status: 400 })
      next.image.protocol = image.protocol
    }
    for (const key of ['model', 'size', 'quality']) {
      if (typeof image[key] === 'string') next.image[key] = image[key].trim().slice(0, 200)
    }
    for (const [key, values, message] of [
      ['toolSize', ['', '1024x1024', '1024x1536', '1536x1024', 'auto'], '订阅生图工具不支持这个尺寸'],
      ['toolQuality', ['', 'low', 'medium', 'high', 'auto'], '订阅生图工具不支持这个质量'],
    ]) {
      if (image[key] !== undefined) {
        if (typeof image[key] !== 'string' || !values.includes(image[key].trim())) throw Object.assign(new Error(tr(message)), { status: 400 })
        next.image[key] = image[key].trim()
      }
    }
    if (typeof image.baseUrl === 'string') {
      let url = image.baseUrl.trim().replace(/\/+$/, '')
      if (next.image.protocol === 'bailian') {
        // 百炼可能被贴成完整端点或带 /api/v1，统一存域名
        url = url.replace(/\/api\/v1\/services\/aigc\/multimodal-generation\/generation$/i, '').replace(/\/api\/v1$/i, '')
      } else if (next.image.protocol === 'wan') {
        url = url.replace(/\/api\/v1\/(?:services\/aigc\/text2image\/image-synthesis|tasks\/[^/]+)$/i, '').replace(/\/api\/v1$/i, '')
      } else {
        url = url.replace(/\/images\/generations$/, '')
      }
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw Object.assign(new Error(tr('接口地址要以 http:// 或 https:// 开头')), { status: 400 })
      next.image.baseUrl = url
    }
    if (typeof image.extra === 'string') {
      const extra = image.extra.trim()
      if (extra) {
        let parsed
        try {
          parsed = JSON.parse(extra)
        } catch {
          parsed = null
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Object.assign(new Error(tr('附加参数要是一个 JSON 对象')), { status: 400 })
      }
      next.image.extra = extra
    }
    if (typeof image.apiKey === 'string' && image.apiKey.trim()) next.image.apiKey = image.apiKey.trim()
    if (image.clearKey === true) next.image.apiKey = ''
    if (patch.vision && typeof patch.vision === 'object') {
      const vision = patch.vision
      if (typeof vision.baseUrl === 'string') next.vision.baseUrl = vision.baseUrl.trim().replace(/\/+$/, '').slice(0, 300)
      if (typeof vision.model === 'string') next.vision.model = vision.model.trim().slice(0, 200)
      if (typeof vision.apiKey === 'string' && vision.apiKey.trim()) next.vision.apiKey = vision.apiKey.trim()
      if (vision.clearKey === true) next.vision.apiKey = ''
    }
    if (patch.assistant && typeof patch.assistant === 'object') {
      const provider = typeof patch.assistant.provider === 'string' ? patch.assistant.provider.trim().slice(0, 200) : ''
      const model = typeof patch.assistant.model === 'string' ? patch.assistant.model.trim().slice(0, 200) : ''
      // provider 和 model 要么都填（指定模型），要么都空（跟随默认）
      if (Boolean(provider) !== Boolean(model)) throw Object.assign(new Error(tr('助手模型的提供方和模型要一起填')), { status: 400 })
      next.assistant = { provider, model }
    }
    if (patch.draft && typeof patch.draft === 'object') {
      const provider = typeof patch.draft.provider === 'string' ? patch.draft.provider.trim().slice(0, 200) : next.draft.provider
      const model = typeof patch.draft.model === 'string' ? patch.draft.model.trim().slice(0, 200) : next.draft.model
      // 和助手模型一样：提供方和模型要么都填，要么都空（自动挑 Gemini）
      if (Boolean(provider) !== Boolean(model)) throw Object.assign(new Error(tr('初稿模型的提供方和模型要一起填')), { status: 400 })
      const effort = typeof patch.draft.effort === 'string' ? patch.draft.effort.trim().slice(0, 20) : next.draft.effort
      const backend = typeof patch.draft.backend === 'string' ? patch.draft.backend.trim() : next.draft.backend
      if (!['auto', 'harness', 'local', 'gemini'].includes(backend)) throw Object.assign(new Error(tr('初稿来源无效')), { status: 400 })
      const localModel = typeof patch.draft.localModel === 'string' ? patch.draft.localModel.trim().slice(0, 200) : next.draft.localModel
      const gemini = { ...next.draft.gemini }
      if (patch.draft.gemini && typeof patch.draft.gemini === 'object') {
        const incoming = patch.draft.gemini
        if (typeof incoming.baseUrl === 'string') {
          const url = incoming.baseUrl.trim().replace(/\/+$/, '')
          if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw Object.assign(new Error(tr('Gemini 接口地址要以 http:// 或 https:// 开头')), { status: 400 })
          gemini.baseUrl = url.slice(0, 300)
        }
        if (typeof incoming.model === 'string') gemini.model = incoming.model.trim().slice(0, 200)
        if (typeof incoming.apiKey === 'string' && incoming.apiKey.trim()) gemini.apiKey = incoming.apiKey.trim()
        if (incoming.clearKey === true) gemini.apiKey = ''
      }
      next.draft = { provider, model, effort: effort || 'max', backend, localModel, gemini }
    }
    if (patch.clip && typeof patch.clip === 'object') {
      const clip = patch.clip
      if (clip.storage !== undefined) {
        if (!['local', 'qiniu'].includes(clip.storage)) throw Object.assign(new Error(tr('剪藏存储方式无效')), { status: 400 })
        next.clip.storage = clip.storage
      }
      if (patch.clip.asr && typeof patch.clip.asr === 'object') {
        if (typeof patch.clip.asr.enabled === 'boolean') next.clip.asr = { ...next.clip.asr, enabled: patch.clip.asr.enabled }
        for (const key of ['model', 'lang']) {
          if (typeof patch.clip.asr[key] === 'string') next.clip.asr = { ...next.clip.asr, [key]: patch.clip.asr[key].trim().slice(0, 200) }
        }
      }
      for (const key of ['bucket', 'domain', 'prefix', 'cookiesFile', 'cookieRefresh', 'scheme']) {
        if (typeof clip[key] === 'string') next.clip[key] = clip[key].trim().slice(0, 200)
      }
    }
    if (typeof patch.voice === 'string') next.voice = patch.voice.slice(0, 8000)
    if (patch.voiceAudio && typeof patch.voiceAudio === 'object') {
      const audio = patch.voiceAudio
      if (audio.seed !== undefined) {
        const seed = Number(audio.seed)
        if (!Number.isFinite(seed) || seed < 0 || seed > 2147483647) throw Object.assign(new Error(tr('音色编号要是 0 以上的整数')), { status: 400 })
        next.voiceAudio.seed = Math.floor(seed)
      }
      if (audio.threads !== undefined) {
        const threads = Number(audio.threads)
        if (!Number.isFinite(threads)) throw Object.assign(new Error(tr('线程数无效')), { status: 400 })
        next.voiceAudio.threads = clamp(threads, 1, 8, next.voiceAudio.threads)
      }
      if (audio.gap !== undefined) {
        const gap = Number(audio.gap)
        if (!Number.isFinite(gap)) throw Object.assign(new Error(tr('停顿长度无效')), { status: 400 })
        next.voiceAudio.gap = Math.min(3, Math.max(0.05, Math.round(gap * 100) / 100))
      }
      for (const key of ['pythonPath', 'modelDir']) {
        if (typeof audio[key] === 'string') next.voiceAudio[key] = audio[key].trim().slice(0, 500)
      }
      if (Array.isArray(audio.favorites)) {
        const list = audio.favorites
          .filter(id => typeof id === 'string' && id.trim())
          .map(id => id.trim().slice(0, 60))
        next.voiceAudio.favorites = [...new Set(list)].slice(0, 200)
      }
      if (typeof audio.toggleFavorite === 'string' && audio.toggleFavorite.trim()) {
        // 收藏/取消收藏：前端只传一个 id，避免并发覆盖别人的列表
        const id = audio.toggleFavorite.trim().slice(0, 60)
        const current = new Set(next.voiceAudio.favorites ?? [])
        if (current.has(id)) current.delete(id)
        else current.add(id)
        next.voiceAudio.favorites = [...current].slice(0, 200)
      }
      if (audio.backend !== undefined) {
        if (!['local', 'qwen'].includes(audio.backend)) throw Object.assign(new Error(tr('语音引擎无效')), { status: 400 })
        next.voiceAudio.backend = audio.backend
      }
      if (audio.qwen && typeof audio.qwen === 'object') {
        const qwen = audio.qwen
        for (const key of ['baseUrl', 'model', 'voice', 'instruction']) {
          if (typeof qwen[key] === 'string') next.voiceAudio.qwen[key] = qwen[key].trim().slice(0, key === 'instruction' ? 400 : 300)
        }
        if (typeof qwen.apiKey === 'string' && qwen.apiKey.trim()) next.voiceAudio.qwen.apiKey = qwen.apiKey.trim()
        if (qwen.clearKey === true) next.voiceAudio.qwen.apiKey = ''
      }
    }
    if (typeof patch.exportDir === 'string') next.exportDir = patch.exportDir.trim().slice(0, 500)
    if (typeof patch.generateImages === 'boolean') next.generateImages = patch.generateImages
    if (patch.imageCount !== undefined) next.imageCount = clamp(patch.imageCount, 0, 4, current.imageCount)
    if (['auto', 'zh', 'en'].includes(patch.language)) next.language = patch.language
    if (patch.layout && typeof patch.layout === 'object') {
      for (const [key, defaults] of [['clipGrid', DEFAULT_CLIP_GRID], ['clipGridPortrait', DEFAULT_CLIP_GRID_PORTRAIT]]) {
        if (patch.layout[key] === undefined) continue
        if (!Array.isArray(patch.layout[key])) throw Object.assign(new Error(tr('界面布局无效')), { status: 400 })
        next.layout = { ...next.layout, [key]: normalizeClipGrid(patch.layout[key], defaults) }
      }
      for (const key of ['railCollapsed', 'editorRailCollapsed']) {
        if (patch.layout[key] === undefined) continue
        if (typeof patch.layout[key] !== 'boolean') throw Object.assign(new Error(tr('界面布局无效')), { status: 400 })
        next.layout = { ...next.layout, [key]: patch.layout[key] }
      }
      if (patch.layout.voiceSize !== undefined) {
        if (!Number.isFinite(Number(patch.layout.voiceSize))) throw Object.assign(new Error(tr('界面布局无效')), { status: 400 })
        next.layout = { ...next.layout, voiceSize: clampLayoutValue('voiceSize', Number(patch.layout.voiceSize)) }
      }
      if (patch.layout.chatWidth !== undefined) {
        const value = clampLayoutValue('chatWidth', patch.layout.chatWidth)
        if (value === null) throw Object.assign(new Error(tr('界面比例无效')), { status: 400 })
        next.layout = { ...next.layout, chatWidth: value }
      }
    }
    if (patch.shotCount !== undefined) next.shotCount = clamp(patch.shotCount, 0, 12, current.shotCount)
    const tmp = `${this.file}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
    await chmod(tmp, 0o600)
    await rename(tmp, this.file)
    this.value = next
    return next
  }
}

export function imageReady(settings, toolAvailable = false) {
  if (settings.image.source === 'tool') return toolAvailable
  return Boolean(settings.image.baseUrl && settings.image.model && settings.image.apiKey)
}

/** 发给浏览器的版本：只告诉它有没有密钥和末四位。 */
export function publicSettings(settings, toolAvailable = false) {
  const { apiKey, ...image } = settings.image
  const { apiKey: visionKey, ...vision } = settings.vision ?? {}
  // 所有 key 都只回「有没有 + 末四位」，绝不把明文发给浏览器
  const { apiKey: qwenKey, ...qwen } = settings.voiceAudio?.qwen ?? {}
  const { apiKey: geminiKey, ...gemini } = settings.draft?.gemini ?? {}
  return {
    ...settings,
    draft: { ...settings.draft, gemini: { ...gemini, hasKey: Boolean(geminiKey), keyHint: geminiKey ? geminiKey.slice(-4) : '' } },
    image: { ...image, hasKey: Boolean(apiKey), keyHint: apiKey ? apiKey.slice(-4) : '' },
    vision: { ...vision, hasKey: Boolean(visionKey), keyHint: visionKey ? visionKey.slice(-4) : '' },
    voiceAudio: { ...settings.voiceAudio, qwen: { ...qwen, hasKey: Boolean(qwenKey), keyHint: qwenKey ? qwenKey.slice(-4) : '' } },
    imageToolAvailable: toolAvailable,
    imageReady: imageReady(settings, toolAvailable),
  }
}
