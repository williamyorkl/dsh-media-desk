// Antigravity 成果导入：一份 Markdown 拆成视频稿与视频镜头分镜稿，分别落到正文和「视频稿」面板。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inspectAgMarkdown, listAgMarkdownFiles, parseGuideDeliverables, parseStoryboardMarkdown, parseVideoScriptMarkdown, pickAutoImportFiles, resolveInsideDirs } from '../src/ag-import.js'
import { buildVideoPlan } from '../src/video-card.js'
import plugin from '../src/host.js'

const SCRIPT = `# 新标题：前额叶还没下班

第一段**重点**（素材 1 · 原文）。

第二段，说明白了。

## 引用清单

- 「重点」：素材 1 · 原文
`

const STORYBOARD = `# 《前额叶还没下班》口播视频分镜与素材规划

> **适用形式**：竖屏口播  
> **出镜人设**：真实妈妈

---

## 一、整片画面配比与视觉总策略

- SVG 动效 + 实拍。

## 二、逐段口播与画面分镜脚本

### 第 1 段 · 强钩子开场

- **口播正文**：  
  第一段重点（素材 1 · 原文）。
- **是否适合口播**：非常适合。
- **画面拆分建议**：
  1. **前 2 秒**：使用《教父》素材，迈克尔冷眼特写；快闪 0.5 秒。
  2. **第 2 句**：切回真人口播近景。

### 第 2 段 · 结尾

- **口播正文**：  
  第二段，说明白了。
- **画面拆分建议**：
  1. 画面定格，结束。

## 三、开拍清单

- 不需要导入。
`

test('视频稿：初稿 Markdown 去掉标题、引用清单和素材标注', () => {
  const script = parseVideoScriptMarkdown(SCRIPT)
  assert.equal(script.title, '新标题：前额叶还没下班')
  assert.equal(script.source, 'body')
  assert.match(script.text, /第一段重点。/)
  assert.match(script.text, /第二段，说明白了。/)
  assert.doesNotMatch(script.text, /素材 1/)
  assert.doesNotMatch(script.text, /引用清单/)
  assert.doesNotMatch(script.text, /\*\*/)
})

test('视频稿：分镜稿里的每段口播正文能拼回纯文本', () => {
  const script = parseVideoScriptMarkdown(STORYBOARD)
  assert.equal(script.title, '前额叶还没下班')
  assert.equal(script.source, 'segments')
  assert.equal(script.text, '第一段重点。\n\n第二段，说明白了。')
})

test('分镜稿：Antigravity 的「第 N 段」标题与粗体字段也能解析', () => {
  const story = parseStoryboardMarkdown(STORYBOARD)
  assert.equal(story.hasStoryboard, true)
  assert.equal(story.card.title, '前额叶还没下班')
  assert.equal(story.card.segments.length, 2)
  assert.equal(story.card.segments[0].no, 1)
  assert.equal(story.card.segments[0].title, '强钩子开场')
  assert.equal(story.card.segments[0].voice, '第一段重点。')
  assert.match(story.card.segments[0].picture, /《教父》/)
  assert.match(story.card.segments[0].picture, /前 2 秒/)
  assert.doesNotMatch(story.card.segments[1].picture, /开拍清单/)
  assert.equal(story.card.global.aspect, '9:16')
  assert.match(story.card.global.style, /真实妈妈/)
  assert.deepEqual(story.card.warnings, [])

  const plan = buildVideoPlan({ raw: STORYBOARD, draft: '第一段重点。\n\n第二段，说明白了。', items: [] })
  assert.equal(plan.segments.length, 2)
  assert.equal(plan.segments[0].voice, '第一段重点。')
  assert.ok(plan.segments[0].shots.length >= 2)
  assert.ok(plan.warnings.some(row => /教父/.test(row)))
})

test('识别结果：含两部分的 Markdown 标成 both，初稿标成 script', () => {
  assert.equal(inspectAgMarkdown(SCRIPT).kind, 'script')
  const both = inspectAgMarkdown(STORYBOARD)
  assert.equal(both.kind, 'both')
  assert.equal(both.hasScript, true)
  assert.equal(both.hasStoryboard, true)
  assert.equal(both.title, '前额叶还没下班')
})

test('列出导出目录里的 Markdown：隐藏任务书和背景材料，递归找成果', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-list-'))
  try {
    await writeFile(join(dir, '素材背景.md'), '# 不是成果')
    await writeFile(join(dir, 'Antigravity-初稿任务.md'), '# 任务书')
    await writeFile(join(dir, '初稿-Antigravity.md'), SCRIPT)
    await writeFile(join(dir, '视频口播分镜脚本-Antigravity.md'), STORYBOARD)
    await writeFile(join(dir, 'notes.txt'), 'ignore')
    await mkdir(join(dir, 'sub'), { recursive: true })
    await writeFile(join(dir, 'sub', '另一个.md'), SCRIPT)
    const files = await listAgMarkdownFiles({ dirs: [dir] })
    const names = files.map(row => row.name).sort()
    assert.deepEqual(names, ['初稿-Antigravity.md', '另一个.md', '视频口播分镜脚本-Antigravity.md'].sort())
    assert.equal(files.find(row => row.name === '初稿-Antigravity.md').kind, 'script')
    assert.equal(files.find(row => row.name === '视频口播分镜脚本-Antigravity.md').kind, 'both')
    assert.equal(files.find(row => row.name === '另一个.md').rel, 'sub/另一个.md')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('导入路径只能落在允许的导出目录里', () => {
  const base = join(tmpdir(), 'media-desk-export')
  assert.equal(resolveInsideDirs([base], join(base, 'A.md')), join(base, 'A.md'))
  assert.equal(resolveInsideDirs([base], join(base, '..', 'secret.md')), null)
  assert.equal(resolveInsideDirs([base], '/etc/passwd'), null)
})

test('指引文件：读得懂交付物清单，并把视频稿和口播稿分给正确的文件', () => {
  const guide = parseGuideDeliverables('## 交付\n<!-- media-desk-deliverables\n{"draft":"视频稿.md","storyboard":"口播稿.md"}\n-->\n')
  assert.deepEqual(guide, { draft: '视频稿.md', storyboard: '口播稿.md' })
  const files = [
    { name: '视频稿.md', rel: '视频稿.md', kind: 'script', hasScript: true, hasStoryboard: false, mtimeMs: 1 },
    { name: '口播稿.md', rel: '口播稿.md', kind: 'both', hasScript: true, hasStoryboard: true, mtimeMs: 2 },
    { name: '别的.md', rel: '别的.md', kind: 'script', hasScript: true, hasStoryboard: false, mtimeMs: 9 },
  ]
  const picked = pickAutoImportFiles(files, guide)
  assert.equal(picked.draft.name, '视频稿.md')
  assert.equal(picked.storyboard.name, '口播稿.md')
})

test('自动识别：没有清单时按文件名和内容找出视频稿与分镜稿', () => {
  const files = [
    { name: '初稿-Antigravity.md', rel: '初稿-Antigravity.md', kind: 'script', hasScript: true, hasStoryboard: false, mtimeMs: 3 },
    { name: '视频口播分镜脚本-Antigravity.md', rel: '视频口播分镜脚本-Antigravity.md', kind: 'both', hasScript: true, hasStoryboard: true, mtimeMs: 2 },
  ]
  const picked = pickAutoImportFiles(files, {})
  assert.equal(picked.draft.name, '初稿-Antigravity.md')
  assert.equal(picked.storyboard.name, '视频口播分镜脚本-Antigravity.md')
  // 只有分镜稿时不拿它冒充视频稿：只导入分镜，另一部分留空并给提示
  const single = pickAutoImportFiles([files[1]], {})
  assert.equal(single.draft, null)
  assert.equal(single.storyboard.name, '视频口播分镜脚本-Antigravity.md')
})

test('host 路由集成：导出 → 列出成果 → 一条命令导入视频稿和分镜稿', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-ag-import-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const outDir = join(dir, 'exports')
    await mkdir(outDir, { recursive: true })
    await mkdir(join(dir, 'media-desk'), { recursive: true })
    // 用临时 profile 的 settings.json 指定导出目录，别再碰真实 Documents
    await writeFile(join(dir, 'media-desk', 'settings.json'), JSON.stringify({ exportDir: outDir }))
    let handler = null
    const ctx = {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: (options) => { handler = options.handler } },
    }
    plugin.apply(ctx)
    const call = (method, path, body) => new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
      const req = {
        url: `/media-desk/${path}`,
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        async *[Symbol.asyncIterator]() { if (payload) yield payload },
      }
      const res = {
        statusCode: 0,
        headersSent: false,
        setHeader() {},
        end: raw => {
          try { resolve({ status: res.statusCode, body: JSON.parse(raw) }) } catch (err) { reject(err) }
        },
      }
      handler(req, res)
    })

    const pj = await call('POST', 'project', { action: 'add', name: '测试项目' })
    const projectId = pj.body.state.projects.find(row => row.name === '测试项目').id
    const po = await call('POST', 'post', { action: 'add', projectId, title: '旧标题' })
    const postId = po.body.id
    const added = await call('POST', 'ops', { ops: [{ op: 'add_item', title: '一条参考' }] })
    const itemId = added.body.receipts[0].target
    await call('POST', 'post', { action: 'link', id: postId, inspirationIds: [itemId] })

    const handoff = await call('POST', 'draft/handoff', { id: postId })
    assert.equal(handoff.status, 200)
    assert.ok(handoff.body.dir.startsWith(outDir))
    assert.ok(handoff.body.promptPath.includes('Antigravity-初稿任务.md'))
    await writeFile(join(handoff.body.dir, '初稿-Antigravity.md'), SCRIPT)
    await writeFile(join(handoff.body.dir, '视频口播分镜脚本-Antigravity.md'), STORYBOARD)

    const listed = await call('GET', `draft/import-files?id=${postId}`)
    assert.equal(listed.status, 200)
    const storyFile = listed.body.files.find(file => file.name === '视频口播分镜脚本-Antigravity.md')
    assert.ok(storyFile)
    assert.equal(storyFile.kind, 'both')

    const imported = await call('POST', 'draft/import', { id: postId, target: 'auto' })
    assert.equal(imported.status, 200)
    assert.deepEqual(imported.body.applied, { draft: true, storyboard: true })
    assert.deepEqual(imported.body.files, { draft: '初稿-Antigravity.md', storyboard: '视频口播分镜脚本-Antigravity.md' })
    assert.equal(imported.body.post.title, '新标题：前额叶还没下班')
    assert.equal(imported.body.post.draft, '第一段重点。\n\n第二段，说明白了。')
    assert.equal(imported.body.post.citations.length, 0)
    assert.match(imported.body.post.videoCard.raw, /第 1 段 · 强钩子开场/)
    assert.equal(imported.body.post.videoCard.origin, 'antigravity')
    assert.equal(imported.body.plan.segments.length, 2)
    assert.equal(imported.body.plan.segments[0].voice, '第一段重点。')
    assert.equal(imported.body.post.agHandoff.dir, handoff.body.dir)

    // 标题已经换成稿子里的标题，导出目录仍记着上次那一份，成果还列得出来
    const again = await call('GET', `draft/import-files?id=${postId}`)
    assert.ok(again.body.files.some(file => file.name === '视频口播分镜脚本-Antigravity.md'))

    // 也可以从本机选择文件：直接把文案传上来
    const uploaded = await call('POST', 'draft/import', {
      id: postId,
      target: 'draft',
      filename: '本机稿.md',
      text: '# 上传标题\n\n上传的正文（素材 2 · 00:10–00:20）。',
    })
    assert.equal(uploaded.status, 200)
    assert.equal(uploaded.body.post.title, '上传标题')
    assert.equal(uploaded.body.post.draft, '上传的正文。')
    // 只导入视频稿时，已有的剪辑卡也会按新稿子重新对齐
    assert.equal(uploaded.body.plan?.segments?.length, 2)

    const bad = await call('POST', 'draft/import', { id: postId, target: 'draft', path: '/etc/passwd' })
    assert.equal(bad.status, 400)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
