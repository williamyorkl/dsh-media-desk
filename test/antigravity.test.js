// Antigravity 初稿任务：Prompt 里要有背景路径和交付路径，背景文档要把
// 「内容 / 为什么吸引人 / 可拓展的点」三块都写全，并且落到这篇的文件夹里。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildAntigravityPrompt, buildBackgroundMarkdown, folderNameOf, materialSection, postFolderOf, writeDraftHandoff } from '../src/antigravity.js'

const material = {
  id: 'm1',
  title: '为什么带娃这么累',
  kind: 'web',
  platform: 'wechat',
  tags: ['育儿', '脑科学'],
  body: '作者自己写的一句原话',
  clipText: '公众号文章全文：前额叶一直在上班。',
  ocr: '图片里的字：前额叶',
  segments: [{ start: 23, end: 31, text: '没有人清算你磨掉了多少专注力。' }],
  insight: {
    core: '带娃的累是前额叶的隐性劳动',
    viewpoints: [{ point: '带娃累的不是身体', why: '它戳中了所有母亲被低估的委屈' }],
    knowledge: [{ title: '前额叶', detail: '负责复杂决策和情绪克制' }],
    ideas: [{ title: '情绪压抑更昂贵', hook: '从情绪劳动切入' }],
  },
}

test('文件夹名去掉非法字符，空标题有兜底', () => {
  assert.equal(folderNameOf('别再问「带个娃有什么累的」'), '别再问「带个娃有什么累的」')
  assert.equal(folderNameOf('a/b:c*?"<>|d'), 'a b c d')
  assert.equal(folderNameOf('   '), '未命名')
  assert.equal(postFolderOf('/tmp/x', '标题'), '/tmp/x/标题')
})

test('背景文档把内容、为什么吸引人、可拓展的点都写全', () => {
  const md = buildBackgroundMarkdown({ post: { title: '测试帖' }, materials: [material], channelContext: '<channel_persona>人设</channel_persona>' })
  assert.match(md, /公众号文章全文/)
  assert.match(md, /图片里的字/)
  assert.match(md, /\[00:23\] 没有人清算你磨掉了多少专注力/)
  assert.match(md, /为什么这条素材吸引人/)
  assert.match(md, /为什么吸引人：它戳中了所有母亲被低估的委屈/)
  assert.match(md, /可以往下拓展的知识点/)
  assert.match(md, /前额叶：负责复杂决策和情绪克制/)
  assert.match(md, /可以做的选题/)
  assert.match(md, /channel_persona/)
})

test('Prompt 告诉 Antigravity 去哪读背景、写到哪、怎么引原话', () => {
  const prompt = buildAntigravityPrompt({
    post: { title: '测试帖' },
    backgroundPath: '/tmp/x/测试帖/素材背景.md',
    draftPath: '/tmp/x/测试帖/初稿-Antigravity.md',
    storyboardPath: '/tmp/x/测试帖/视频口播分镜脚本-Antigravity.md',
    count: 1,
  })
  assert.match(prompt, /\/tmp\/x\/测试帖\/素材背景\.md/)
  assert.match(prompt, /\/tmp\/x\/测试帖\/初稿-Antigravity\.md/)
  assert.match(prompt, /\/tmp\/x\/测试帖\/视频口播分镜脚本-Antigravity\.md/)
  assert.match(prompt, /为什么这条素材吸引人/)
  assert.match(prompt, /引用清单/)
  assert.match(prompt, /视频稿.*初稿-Antigravity\.md/)
  assert.match(prompt, /口播稿.*视频口播分镜脚本-Antigravity\.md/)
  assert.match(prompt, /media-desk-deliverables/)
  assert.match(prompt, /"draft":"初稿-Antigravity\.md"/)
  assert.match(prompt, /"storyboard":"视频口播分镜脚本-Antigravity\.md"/)
  assert.match(prompt, /### 第 1 段 · 段落标题/)
  assert.match(prompt, /\*\*口播正文\*\*/)
  assert.match(prompt, /1 条参考素材/)
})

test('素材章节没有拆解时也不报错', () => {
  const section = materialSection({ title: '纯素材', clipText: '正文' }, 2)
  assert.match(section, /## 素材 2 · 《纯素材》/)
  assert.match(section, /正文/)
})

test('写进这篇的文件夹：Prompt 和背景材料两个文件都在', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-handoff-'))
  try {
    const out = await writeDraftHandoff({ exportDir: dir, post: { title: '测试帖' }, materials: [material] })
    assert.equal(out.dir, join(dir, '测试帖'))
    const prompt = await readFile(out.promptPath, 'utf8')
    const background = await readFile(out.backgroundPath, 'utf8')
    assert.match(prompt, /素材背景\.md/)
    assert.match(background, /前额叶的隐性劳动/)
    assert.equal(out.draftPath, join(dir, '测试帖', '初稿-Antigravity.md'))
    assert.equal(out.storyboardPath, join(dir, '测试帖', '视频口播分镜脚本-Antigravity.md'))
    assert.match(out.prompt, /视频口播分镜脚本-Antigravity\.md/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
