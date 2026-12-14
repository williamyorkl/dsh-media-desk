// 初稿模型路由：优先已接入的 Gemini 里最强的一档，思考档取模型支持的最高一档。
// 同时验证「模型没按 JSON 回话」时会自动把内容整理成初稿结构，而不是直接失败。
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { geminiDraftScore, pickEffort, pickGeminiDraftModel, resetModelRouteCache } from '../src/ai.js'
import { agyChildEnv, agyErrorMessage, buildAgyArgs, parseAgyEnvelope, parseAgyModels, parseMacSystemProxy, resetAgyStatusCache } from '../src/agy.js'
import plugin from '../src/host.js'

test('Gemini 初稿模型：优先写作档，跳过生图/嵌入之类的变体', () => {
  const models = [
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3-pro-image', name: 'Gemini 3 Pro Image' },
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview' },
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
  ]
  assert.equal(pickGeminiDraftModel(models)?.id, 'gemini-4-neon')
  assert.equal(geminiDraftScore({ id: 'gemini-3-pro-image' }), -1)
  assert.equal(geminiDraftScore({ id: 'text-embedding-004' }), -1)
})

test('Gemini 初稿模型：一个 Gemini 都没有时返回 null', () => {
  assert.equal(pickGeminiDraftModel([{ id: 'deepseek-flash' }]), null)
  assert.equal(pickGeminiDraftModel([]), null)
})

test('思考档：要 max 但模型只到 xhigh 时取 xhigh，不越过请求的档位', () => {
  assert.equal(pickEffort(['low', 'medium', 'high', 'xhigh'], 'max'), 'xhigh')
  assert.equal(pickEffort(['low', 'high', 'max'], 'max'), 'max')
  assert.equal(pickEffort(['low', 'high', 'max'], 'medium'), 'low')
  assert.equal(pickEffort(['low', 'high'], 'off'), 'low')
  assert.equal(pickEffort(undefined, 'max'), undefined)
  assert.equal(pickEffort(['low'], ''), undefined)
})

/**
 * 假 llm：按调用顺序回不同文本，并记下每次真正发出的 provider/model/思考档。
 * @param {{models: object[], replies: string[]}} options - 目录与逐次回复。
 * @returns {object} 可塞进 ctx.get('llm') 的服务。
 */
function fakeLlm({ models, replies, efforts = ['low', 'medium', 'high', 'xhigh'] }) {
  const calls = []
  return {
    calls,
    async listProviders() {
      return [{ id: 'google', name: 'Google' }, { id: 'deepseek-account', name: 'DeepSeek' }]
    },
    async listModels(provider) {
      return models.filter(model => model.provider === provider)
    },
    async prepareCall(config, _signal, configure) {
      const { provider, model, ...controls } = config
      const info = {
        provider,
        id: model,
        name: model,
        reasoning: { efforts: efforts.map(id => ({ id })), defaultEffort: efforts[0] },
      }
      const merged = configure ? configure({ ...controls }, info) : controls
      const call = { provider, model, maxTokens: merged.maxTokens, reasoningEffort: merged.reasoningEffort }
      calls.push(call)
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
      return {
        config: { ...merged, provider, model },
        async *stream() {
          yield { type: 'text-delta', text: reply }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
}

/** 用假 llm 起一个只注册了工作台路由的宿主，返回一个能调接口的 call。 */
function makeApp(llm) {
  let handler = null
  const ctx = {
    get: name => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }) } : undefined),
    effect: fn => fn(),
    webServer: { register: options => { handler = options.handler } },
  }
  plugin.apply(ctx)
  return (method, path, body) => new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
    const req = {
      url: `/media-desk/${path}`,
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() { if (payload) yield payload },
    }
    const res = { statusCode: 0, setHeader() {}, end: raw => resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
    handler(req, res)
  })
}

async function withTempHome(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-draft-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    return await fn(dir)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
}

/** 建一篇带一条参考的帖子，返回 { call, postId }。 */
async function seedPost(call) {
  const st = await call('GET', 'state')
  const state = st.body.state
  const item = state.items[0]
  let projectId = state.projects?.[0]?.id
  if (!projectId) {
    const project = await call('POST', 'project', { action: 'add', name: '测试项目' })
    projectId = project.body.state.projects.find(row => row.name === '测试项目').id
  }
  const created = await call('POST', 'post', { action: 'add', projectId, title: '未命名帖子' })
  const postId = created.body.id
  await call('POST', 'post', { action: 'link', id: postId, inspirationIds: [item.id] })
  return { postId, itemId: item.id }
}

test('生成初稿走 Gemini：模型没回 JSON 时整理成初稿，并记下真正用的模型和思考档', async () => {
  resetModelRouteCache()
  const llm = fakeLlm({
    models: [
      { provider: 'google', id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      { provider: 'google', id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview' },
      { provider: 'deepseek-account', id: 'deepseek-flash', name: 'deepseek-flash' },
    ],
    replies: [
      // 第一次：模型写成散文，没有 JSON
      '好的，这篇初稿我写成三段。第一段讲开场的场景。',
      // 第二次：整理成 JSON
      '{"title":"新标题","blocks":[{"text":"第一段正文。","quotes":[]},{"text":"第二段正文。","quotes":[]}]}',
    ],
  })
  await withTempHome(async () => {
    const call = makeApp(llm)
    const { postId } = await seedPost(call)
    const out = await call('POST', 'draft', { id: postId })
    assert.equal(out.status, 200)
    assert.match(out.body.post.draft, /第一段正文/)
    assert.equal(out.body.model, 'Gemini 4 Neon')
    assert.equal(out.body.effort, 'xhigh')
    assert.equal(out.body.route.provider, 'google')
    assert.equal(out.body.route.model, 'gemini-4-neon')
    // 第一次就按 Gemini 最强档 + 最高思考档发
    assert.equal(llm.calls[0].provider, 'google')
    assert.equal(llm.calls[0].model, 'gemini-4-neon')
    assert.equal(llm.calls[0].reasoningEffort, 'xhigh')
    // 第二次是格式补救，没有另写内容
    assert.equal(llm.calls.length, 2)
    assert.equal(llm.calls[1].model, 'gemini-4-neon')
    // 这次用了哪些材料、哪个模型，都记在帖子上
    assert.equal(out.body.post.draftSources.model, 'Gemini 4 Neon')
    assert.equal(out.body.post.draftSources.modelId, 'gemini-4-neon')
    assert.equal(out.body.post.draftSources.effort, 'xhigh')
  })
})

test('没接 Gemini 时初稿回落到助手模型，不硬报错', async () => {
  resetModelRouteCache()
  const llm = fakeLlm({
    models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'deepseek-flash' }],
    replies: ['{"title":"","blocks":[{"text":"只有一段。","quotes":[]}]}'],
  })
  await withTempHome(async () => {
    const call = makeApp(llm)
    const { postId } = await seedPost(call)
    const out = await call('POST', 'draft', { id: postId })
    assert.equal(out.status, 200)
    assert.equal(out.body.route, null)
    assert.equal(llm.calls[0].provider, 'deepseek-account')
    assert.equal(llm.calls[0].model, 'deepseek-flash')
    // 没点名强度时不覆盖模型自己的默认思考档
    assert.equal(llm.calls[0].reasoningEffort, undefined)
    assert.match(out.body.post.draft, /只有一段/)
  })
})

test('初稿可以固定用 DeepSeek-V4.1-Flash（1214），不会被自动 Gemini 覆盖', async () => {
  resetModelRouteCache()
  const llm = fakeLlm({
    models: [
      { provider: 'google', id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      {
        provider: 'deepseek-account',
        id: 'deepseek-flash',
        name: 'DeepSeek-V4.1-Flash',
        badge: { text: { zh: '1214', en: '1214' }, tone: 'info' },
      },
    ],
    replies: ['{"title":"","blocks":[{"text":"DeepSeek 写的初稿。","quotes":[]}]}'],
    efforts: ['low', 'high', 'max'],
  })
  await withTempHome(async () => {
    const call = makeApp(llm)
    const { postId } = await seedPost(call)
    // 相当于在模型选择器里点「DeepSeek-V4.1-Flash 1214」作为初稿模型
    const saved = await call('POST', 'settings', {
      draft: { backend: 'harness', provider: 'deepseek-account', model: 'deepseek-flash' },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.draftEffective.provider, 'deepseek-account')
    assert.equal(saved.body.draftEffective.model, 'deepseek-flash')
    assert.equal(saved.body.draftEffective.effort, 'max')

    // 选择器能拿到模型角标，界面上显示为 DeepSeek-V4.1-Flash 1214
    const models = await call('GET', 'models')
    const deepseek = models.body.providers.find(p => p.provider === 'deepseek-account')
    assert.equal(deepseek.models.find(m => m.id === 'deepseek-flash').badge, '1214')

    const out = await call('POST', 'draft', { id: postId })
    assert.equal(out.status, 200)
    assert.equal(out.body.route.provider, 'deepseek-account')
    assert.equal(out.body.route.model, 'deepseek-flash')
    assert.equal(out.body.route.source, 'settings')
    // 即使 Harness 里同时接着 Gemini，也按固定下来的 DeepSeek 发请求
    assert.equal(llm.calls[0].provider, 'deepseek-account')
    assert.equal(llm.calls[0].model, 'deepseek-flash')
    assert.equal(llm.calls[0].reasoningEffort, 'max')
    assert.match(out.body.post.draft, /DeepSeek 写的初稿/)
  })
})

// ── 本机 Gemini App（agy CLI）这条路径 ──────────────────────────────────────

test('agy 参数：prompt 挂在 --print= 上，带 max 思考档和 JSON Schema', () => {
  const args = buildAgyArgs({ prompt: '写初稿', model: 'gemini-4-neon', effort: 'max' })
  assert.equal(args[0], '--print=写初稿')
  const effortAt = args.indexOf('--effort')
  assert.equal(args[effortAt + 1], 'max')
  assert.ok(args.includes('--json-schema'))
  const modelAt = args.indexOf('--model')
  assert.equal(args[modelAt + 1], 'gemini-4-neon')
  // 不点名模型时不要乱加 --model，交给 App 自己选
  assert.equal(buildAgyArgs({ prompt: 'x' }).includes('--model'), false)
})

test('agy 输出：取最后一条带 status 的 JSON，前面混着日志也没关系', () => {
  const stdout = 'Fetching...\n{"status":"ERROR"}\n{"conversation_id":"c","status":"SUCCESS","response":"ok"}'
  assert.equal(parseAgyEnvelope(stdout)?.response, 'ok')
  assert.equal(parseAgyEnvelope('no json here'), null)
})

test('agy 报错翻成人话：认得出没登录', () => {
  assert.match(agyErrorMessage('Authentication required. Please visit the URL to log in'), /agy login/)
  assert.match(agyErrorMessage('You have exhausted your quota on this model.'), /额度/)
  assert.equal(agyErrorMessage('some unrelated failure'), '')
})

/**
 * 造一个假的 agy 可执行文件：login --status 按 signedIn 返回退出码，--print 回一段信封 JSON。
 * @param {{signedIn: boolean, response: string}} options - 行为。
 * @returns {Promise<string>} 可执行文件路径。
 */
async function fakeAgy({ signedIn, response }) {
  const dir = await mkdtemp(join(tmpdir(), 'fake-agy-'))
  const file = join(dir, 'agy')
  const envelope = join(dir, 'envelope.json')
  await writeFile(envelope, `${JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', response })}\n`)
  const body = `#!/bin/bash
if [ "$1" = "login" ]; then exit ${signedIn ? 0 : 1}; fi
echo "starting agent"
cat '${envelope}'
`
  await writeFile(file, body, { mode: 0o755 })
  return file
}

test('没接 Gemini 路由时，初稿用本机 Gemini App（max 思考档）生成', async () => {
  resetModelRouteCache()
  resetAgyStatusCache()
  const previous = process.env.DSH_MEDIA_DESK_AGY
  const bin = await fakeAgy({ signedIn: true, response: '{"title":"标题","blocks":[{"text":"本机 Gemini 写的。","quotes":[]}]}' })
  process.env.DSH_MEDIA_DESK_AGY = bin
  try {
    const llm = fakeLlm({
      models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'deepseek-flash' }],
      replies: ['{"title":"","blocks":[{"text":"不该走到这里。","quotes":[]}]}'],
    })
    await withTempHome(async () => {
      const call = makeApp(llm)
      const { postId } = await seedPost(call)
      const out = await call('POST', 'draft', { id: postId })
      assert.equal(out.status, 200)
      assert.match(out.body.post.draft, /本机 Gemini 写的/)
      assert.equal(out.body.route.backend, 'agy')
      assert.equal(out.body.effort, 'max')
      // 走了本机 Gemini，就不该再调 Harness 的模型
      assert.equal(llm.calls.length, 0)
    })
  } finally {
    if (previous === undefined) delete process.env.DSH_MEDIA_DESK_AGY
    else process.env.DSH_MEDIA_DESK_AGY = previous
    resetAgyStatusCache()
  }
})

test('本机 Gemini App 没登录时回落到助手模型，不报错', async () => {
  resetModelRouteCache()
  resetAgyStatusCache()
  const previous = process.env.DSH_MEDIA_DESK_AGY
  const bin = await fakeAgy({ signedIn: false, response: '' })
  process.env.DSH_MEDIA_DESK_AGY = bin
  try {
    const llm = fakeLlm({
      models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'deepseek-flash' }],
      replies: ['{"title":"","blocks":[{"text":"助手写的。","quotes":[]}]}'],
    })
    await withTempHome(async () => {
      const call = makeApp(llm)
      const { postId } = await seedPost(call)
      const out = await call('POST', 'draft', { id: postId })
      assert.equal(out.status, 200)
      assert.equal(out.body.route, null)
      assert.match(out.body.post.draft, /助手写的/)
      assert.equal(llm.calls.length, 1)
    })
  } finally {
    if (previous === undefined) delete process.env.DSH_MEDIA_DESK_AGY
    else process.env.DSH_MEDIA_DESK_AGY = previous
    resetAgyStatusCache()
  }
})

test('macOS 系统代理提取与 agy 子进程环境隔离（剔除 API Key、补代理与 NO_PROXY）', () => {
  const scutilHttp = `<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7891
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}`
  assert.deepEqual(parseMacSystemProxy(scutilHttp), {
    HTTPS_PROXY: 'http://127.0.0.1:7891',
    HTTP_PROXY: 'http://127.0.0.1:7891',
  })
  const scutilSocks = `SOCKSEnable : 1\nSOCKSProxy : 127.0.0.1\nSOCKSPort : 1080`
  assert.deepEqual(parseMacSystemProxy(scutilSocks), { ALL_PROXY: 'socks5://127.0.0.1:1080' })

  const env = agyChildEnv(
    { PATH: '/usr/bin', GEMINI_API_KEY: 'should-strip', GOOGLE_API_KEY: 'also-strip' },
    { HTTPS_PROXY: 'http://127.0.0.1:7891', HTTP_PROXY: 'http://127.0.0.1:7891' },
  )
  assert.equal('GEMINI_API_KEY' in env, false)
  assert.equal('GOOGLE_API_KEY' in env, false)
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7891')
  assert.equal(env.https_proxy, 'http://127.0.0.1:7891')
  assert.equal(env.NO_PROXY, '127.0.0.1,localhost')

  // 已有显式代理时不覆盖
  const explicit = agyChildEnv({ HTTPS_PROXY: 'http://10.0.0.1:8080' }, { HTTPS_PROXY: 'http://127.0.0.1:7891' })
  assert.equal(explicit.HTTPS_PROXY, 'http://10.0.0.1:8080')
})

test('agy models 输出解析：兼容表格文本、星号标记与 JSON', () => {
  const table = `Available models:
* gemini-4-neon    Gemini 4 Neon (default)
  gemini-4-hydrogen - Gemini 4 Hydrogen
  gemini-4-neon    duplicate
Error: ignored`
  assert.deepEqual(parseAgyModels(table), [
    { id: 'gemini-4-neon', name: 'gemini-4-neon · Gemini 4 Neon (default)' },
    { id: 'gemini-4-hydrogen', name: 'gemini-4-hydrogen · Gemini 4 Hydrogen' },
  ])
  assert.deepEqual(
    parseAgyModels('[{"id":"gemini-4-neon","displayName":"Gemini 4 Neon"}]'),
    [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
  )
})

test('agy 信封解析：兼容多行格式化 JSON 与 structured_output，且识别地区报错', () => {
  const multiline = `Booting...\n{\n  "status": "SUCCESS",\n  "structured_output": {"title":"T","blocks":[{"text":"B"}]}\n}\n`
  const env = parseAgyEnvelope(multiline)
  assert.equal(env?.status, 'SUCCESS')
  assert.equal(env?.structured_output?.title, 'T')
  assert.match(agyErrorMessage('Your current account is not eligible for Antigravity, because it is not currently available in your location'), /代理/)
})

test('auto 模式下 agy 已登录时优先于 AI Studio Key；显式 local 未登录时明确报错；models?refresh=1 返回 agy 模型列表', async () => {
  resetModelRouteCache()
  resetAgyStatusCache()
  const prevAgy = process.env.DSH_MEDIA_DESK_AGY
  const prevKey = process.env.GEMINI_API_KEY
  const dir = await mkdtemp(join(tmpdir(), 'fake-agy-full-'))
  const file = join(dir, 'agy')
  const flagFile = join(dir, 'signed_in')
  const envDump = join(dir, 'env.txt')
  await writeFile(flagFile, '1')
  const body = `#!/bin/bash
if [ "$1" = "login" ]; then
  [ -f '${flagFile}' ] && exit 0 || exit 1
fi
if [ "$1" = "models" ]; then
  echo "* gemini-4-neon  Gemini 4 Neon"
  echo "  gemini-3.8-flash  Gemini 3.8 Flash"
  exit 0
fi
printf '%s' "$GEMINI_API_KEY" > '${envDump}'
echo '{"conversation_id":"c2","status":"SUCCESS","structured_output":{"title":"Pro初稿","blocks":[{"text":"由Antigravity Pro生成。","quotes":[]}]}}'
`
  await writeFile(file, body, { mode: 0o755 })
  process.env.DSH_MEDIA_DESK_AGY = file
  process.env.GEMINI_API_KEY = 'must-not-leak'
  try {
    const llm = fakeLlm({
      models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'deepseek-flash' }],
      replies: ['{"title":"","blocks":[{"text":"不该走到这里。","quotes":[]}]}'],
    })
    await withTempHome(async () => {
      const call = makeApp(llm)
      const { postId } = await seedPost(call)
      // 同时配了 AI Studio Key，但 agy 已登录 -> auto 模式应优先走 agy
      const saved = await call('POST', 'settings', { draft: { backend: 'auto', gemini: { apiKey: 'AIza-dummy-free-key' } } })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.draftEffective.backend, 'agy')

      const modelsRes = await call('GET', 'models?refresh=1')
      assert.equal(modelsRes.status, 200)
      assert.equal(modelsRes.body.draft.local.signedIn, true)
      assert.equal(modelsRes.body.draft.local.models[0].id, 'gemini-4-neon')
      const out = await call('POST', 'draft', { id: postId })
      assert.equal(out.status, 200)
      assert.equal(out.body.route.backend, 'agy')
      assert.match(out.body.post.draft, /Antigravity Pro/)

      // 确认没有把 GEMINI_API_KEY 传给 agy 子进程
      const { readFile } = await import('node:fs/promises')
      assert.equal(await readFile(envDump, 'utf8'), '')

      // 显式锁定 backend=local 但 agy 未登录时，返回明确错误而不是静默回落
      await rm(flagFile)
      resetAgyStatusCache()
      await call('POST', 'settings', { draft: { backend: 'local' } })
      const failed = await call('POST', 'draft', { id: postId })
      assert.equal(failed.status, 502)
      assert.match(failed.body.error, /agy login/)
    })
  } finally {
    if (prevAgy === undefined) delete process.env.DSH_MEDIA_DESK_AGY
    else process.env.DSH_MEDIA_DESK_AGY = prevAgy
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = prevKey
    resetAgyStatusCache()
    await rm(dir, { recursive: true, force: true })
  }
})
