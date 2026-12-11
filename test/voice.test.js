// 口播音频：分段解析、内容哈希、导出计划、合并命令。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import {
  clampPause, findVoiceParagraph, mergeVoice, normalizeVoiceScript, splitVoiceScript, sweepVoiceFiles,
  VOICE_PAUSE, VOICE_SECTION_GAP, voiceFileName, voiceHash, voicePlan, voicePython, voiceScriptForStore, voiceStatus, voiceTotalDuration,
} from '../src/voice.js'

const run = promisify(execFile)

function hasFfmpeg() {
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], (err) => resolve(!err))
  })
}

test('分段：## 开新节，一行一段，行尾 [pause] 摘出来当停顿', () => {
  const text = [
    '## 01 开场',
    '第一句。[pause: 0.7s]',
    '第二句，[uv_break] 接着说。[pause: 1.0s]',
    '',
    '## 02 收尾',
    '最后一句。',
    '结尾。[pause: 1.5s]',
  ].join('\n')
  const { sections } = splitVoiceScript(text)
  assert.equal(sections.length, 2)
  assert.deepEqual(sections.map(section => section.title), ['01 开场', '02 收尾'])
  assert.equal(sections[0].paragraphs.length, 2)
  const [first, second] = sections[0].paragraphs
  assert.equal(first.text, '第一句。')
  assert.equal(first.pause, 0.7)
  // 句子中间的标签留着给 worker 处理
  assert.equal(second.text, '第二句，[uv_break] 接着说。')
  assert.equal(second.pause, 1)
  // 没写停顿的段用默认值
  assert.equal(sections[1].paragraphs[0].pause, VOICE_PAUSE)
  assert.equal(sections[1].paragraphs[1].pause, 1.5)
})

test('分段：id 稳定、按小节位置编号；没有 ## 时整篇一节', () => {
  const { sections } = splitVoiceScript('甲。\n乙。\n丙。')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].title, '')
  assert.deepEqual(sections[0].paragraphs.map(row => row.id), ['pv0_0', 'pv0_1', 'pv0_2'])
  // 同样文本再拆一次，id 不变，音频才对得上
  assert.deepEqual(splitVoiceScript('甲。\n乙。\n丙。').sections[0].paragraphs.map(row => row.id), ['pv0_0', 'pv0_1', 'pv0_2'])
})

test('分段：Markdown 记号、列表符号、空行都清掉，停顿合并到段尾', () => {
  const { sections } = splitVoiceScript([
    '## 标题',
    '- **加粗的一句。**[pause: 0.4s][pause: 0.3s]',
    '> 引用那句。',
    '   ',
    '1. 编号那句。',
  ].join('\n'))
  const rows = sections[0].paragraphs
  assert.equal(rows.length, 3)
  assert.equal(rows[0].text, '加粗的一句。')
  assert.equal(rows[0].pause, 0.7)
  assert.equal(rows[1].text, '引用那句。')
  assert.equal(rows[2].text, '编号那句。')
})

test('长行按 60 字打包：一整段太粗，一句一段太碎，取中间', () => {
  const long = [
    '第一句话说的是这件事并且补充一点背景。',
    '第二句话说明为什么会这样，还顺手给了个例子。',
    '第三句话给个结论，收一下前面铺的东西。',
    '第四句话再往前推一步，说说接下来该怎么办。',
    '第五句话作为收尾。',
  ].join('')
  const rows = splitVoiceScript(long).sections[0].paragraphs
  assert.ok(rows.length >= 2, `应该切成多段，实际 ${rows.length} 段`)
  for (const row of rows) {
    const spoken = row.text.replace(/\[[^\]]*\]/g, '').length
    assert.ok(spoken <= 60, `每段不超过 60 字，实际 ${spoken}`)
  }
  // 切开不等于丢字：拼回去要跟原文一致（去掉行尾停顿后）
  assert.equal(rows.map(row => row.text).join(''), long)
})

test('打包时保留段内的 [pause]：原文的呼吸节奏不能丢', () => {
  const line = '甲句。[pause: 0.4s]乙句，接着说。[pause: 0.4s]丙句收尾。[pause: 0.9s]'
  const rows = splitVoiceScript(line).sections[0].paragraphs
  assert.equal(rows.length, 1)
  // 段内两处停顿写在正文里，交给 worker 合成真静音
  assert.ok(rows[0].text.includes('[pause: 0.4s]'))
  // 行尾那个才算这一段的停顿
  assert.equal(rows[0].pause, 0.9)
  assert.ok(!rows[0].text.includes('0.9s'))
})

test('段尾停顿归最后一段，被挤开的段间停顿落在前一段尾巴上', () => {
  const head = '这一段先说三十多个字把篇幅撑起来，好让后面的句子被挤到下一段去。'
  const tail = '后面这句也写长一点，确保两段加起来肯定超过六十个字，这样它就会被挤到下一段去。'
  const line = `${head}[pause: 0.3s]${tail}[pause: 1.2s]`
  const rows = splitVoiceScript(line).sections[0].paragraphs
  assert.equal(rows.length, 2)
  assert.equal(rows[rows.length - 1].pause, 1.2)
  assert.equal(rows[0].pause, 0.3)
})

test('停顿：小于下限抬到 0.05，大于上限压到 3 秒，非法值退回默认', () => {
  assert.equal(clampPause(0), 0.05)
  assert.equal(clampPause(-2), 0.05)
  assert.equal(clampPause(9), 3)
  assert.equal(clampPause(0.73), 0.73)
  assert.equal(clampPause('x'), VOICE_PAUSE)
  assert.equal(clampPause(null), VOICE_PAUSE)
})

test('哈希：只随文字和音色变，跟停顿无关', () => {
  const a = voiceHash('同一句话。', 13)
  assert.equal(a, voiceHash('同一句话。', 13))
  assert.equal(a, voiceHash('  同一句话。  ', 13))
  assert.notEqual(a, voiceHash('同一句话。', 7))
  assert.notEqual(a, voiceHash('换了一句话。', 13))
  assert.match(a, /^[0-9a-f]{12}$/)
})

test('兼容老的 {text} 口播稿：解析成结构化，补上 id 和停顿', () => {
  const script = normalizeVoiceScript({ text: '## 一\n甲。\n乙。', at: '2026-01-01T00:00:00.000Z', model: 'm' }, 13)
  assert.equal(script.seed, 13)
  assert.equal(script.at, '2026-01-01T00:00:00.000Z')
  assert.equal(script.sections[0].paragraphs.length, 2)
  assert.equal(script.sections[0].paragraphs[0].id, 'pv0_0')
  assert.equal(normalizeVoiceScript(null), null)
  assert.equal(normalizeVoiceScript({ text: '   ' }), null)
})

test('失效判断：改了字就 stale，没改就复用', () => {
  const text = '原来那句。'
  const script = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '', paragraphs: [{ id: 'pv0_0', text, pause: 0.6, audio: { file: 'a.wav', dur: 1.2, hash: voiceHash(text, 13), take: 2, seed: 13 } }] }],
  }, 13)
  const row = script.sections[0].paragraphs[0]
  assert.equal(row.stale, false)
  assert.equal(row.audio.take, 2)

  const edited = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '', paragraphs: [{ id: 'pv0_0', text: '改过的那句。', pause: 0.6, audio: { file: 'a.wav', dur: 1.2, hash: voiceHash(text, 13), take: 2, seed: 13 } }] }],
  }, 13)
  assert.equal(edited.sections[0].paragraphs[0].stale, true)
})

test('落库版本：不把 stale / hash 这类派生值写进 state，但保留导出记录', () => {
  const script = normalizeVoiceScript({ text: '甲。', seed: 13 }, 13)
  script.sections[0].paragraphs[0].audio = { file: 'a.wav', dur: 1, hash: voiceHash('甲。', 13), take: 0, at: null, seed: 13 }
  script.lastExport = { path: '/tmp/x.mp3', duration: 12.3 }
  const stored = voiceScriptForStore(script)
  const row = stored.sections[0].paragraphs[0]
  assert.equal('stale' in row, false)
  assert.equal('hash' in row, false)
  assert.equal(row.audio.file, 'a.wav')
  assert.deepEqual(stored.lastExport, { path: '/tmp/x.mp3', duration: 12.3 })
})

test('导出计划：段间按停顿，小节末尾多留一点，最后一段不留', () => {
  const script = {
    seed: 13,
    sections: [
      { title: '一', paragraphs: [
        { id: 'pv0_0', text: '甲。', pause: 0.6, audio: { file: 'a.wav', dur: 2 } },
        { id: 'pv0_1', text: '乙。', pause: 0.8, audio: { file: 'b.wav', dur: 3 } },
      ] },
      { title: '二', paragraphs: [
        { id: 'pv1_0', text: '丙。', pause: 0.5, audio: { file: 'c.wav', dur: 4 } },
      ] },
    ],
  }
  const plan = voicePlan(script)
  assert.deepEqual(plan.map(row => row.file), ['a.wav', 'b.wav', 'c.wav'])
  assert.equal(plan[0].gap, 0.6)
  // 小节最后一段：停顿 + 换气
  assert.equal(plan[1].gap, Math.round((0.8 + VOICE_SECTION_GAP) * 100) / 100)
  assert.equal(plan[2].gap, 0)
  assert.equal(voiceTotalDuration(script), Math.round((2 + 0.6 + 3 + 1.15 + 4) * 100) / 100)
})

test('导出计划：没有音频的段跳过，不会插进空白', () => {
  const script = { sections: [{ title: '', paragraphs: [
    { id: 'a', text: '甲。', pause: 0.5, audio: { file: 'a.wav', dur: 1 } },
    { id: 'b', text: '乙。', pause: 0.5, audio: null },
    { id: 'c', text: '丙。', pause: 0.5, audio: { file: 'c.wav', dur: 2 } },
  ] }] }
  const plan = voicePlan(script)
  assert.deepEqual(plan.map(row => row.file), ['a.wav', 'c.wav'])
  assert.equal(plan[1].gap, 0)
})

test('文件名只含路由允许的字符，换一版靠 take 区分', () => {
  const name = voiceFileName('post_mabc12345', 'pv0_1', voiceHash('甲。', 13), 2)
  assert.match(name, /^[\w.-]+$/)
  assert.ok(name.includes('_t2'))
  assert.notEqual(name, voiceFileName('post_mabc12345', 'pv0_1', voiceHash('甲。', 13), 3))
})

test('按 id 找段：找得到返回位置，找不到返回 null', () => {
  const script = normalizeVoiceScript({ text: '## 一\n甲。\n乙。', seed: 13 }, 13)
  const hit = findVoiceParagraph(script, 'pv0_1')
  assert.equal(hit.si, 0)
  assert.equal(hit.pi, 1)
  assert.equal(hit.paragraph.text, '乙。')
  assert.equal(findVoiceParagraph(script, 'nope'), null)
})

test('环境检查：自定义 Python 路径写错时退回默认，不静默失败', () => {
  const custom = '/definitely/not/here/python'
  // 写错路径不要直接罢工：默认位置还能用就继续用
  assert.notEqual(voicePython({ voiceAudio: { pythonPath: custom } }), custom)
  const status = voiceStatus({ voiceAudio: { pythonPath: custom } })
  assert.equal(typeof status.ok, 'boolean')
  if (!status.ok) assert.ok(status.reason.length > 0, '不可用时必须给人话原因')
})

test('清缓存：只删没被引用的 voice_* 文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-voice-sweep-'))
  try {
    await mkdir(dir, { recursive: true })
    for (const name of ['voice_keep.wav', 'voice_orphan.wav', 'poster.jpg']) {
      await writeFile(join(dir, name), 'x')
    }
    const state = { posts: [{ voiceScript: { sections: [{ paragraphs: [{ audio: { file: 'voice_keep.wav' } }] }] } }] }
    const removed = await sweepVoiceFiles(dir, state)
    assert.equal(removed, 1)
    assert.ok(existsSync(join(dir, 'voice_keep.wav')))
    assert.equal(existsSync(join(dir, 'voice_orphan.wav')), false)
    // 不是 voice_ 前缀的文件一律不碰
    assert.ok(existsSync(join(dir, 'poster.jpg')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('合并导出：两段 wav + 段间静音，时长对得上', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('本机没有 ffmpeg')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-voice-merge-'))
  try {
    const tone = async (name, seconds, freq) => {
      const path = join(dir, name)
      await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}:sample_rate=24000`, '-ac', '1', path])
      return path
    }
    const a = await tone('a.wav', 1.0, 440)
    const b = await tone('b.wav', 1.5, 660)
    const out = join(dir, 'out.mp3')
    const result = await mergeVoice({ files: [a, b], gaps: [0.5, 0], outPath: out })
    assert.ok(existsSync(out))
    assert.ok(result.size > 0)
    assert.ok(Math.abs(result.duration - 3.0) < 0.15, `期望约 3.0 秒，实际 ${result.duration}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('合并导出：没有可导出的音频时给明确错误', async () => {
  await assert.rejects(() => mergeVoice({ files: [], outPath: '/tmp/never.mp3' }), /还没有可导出的音频/)
})

test('合并列表里的路径带单引号也不会把命令拼坏', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('本机没有 ffmpeg')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), "media-desk-voice-quote-"))
  try {
    const odd = join(dir, "it's a take.wav")
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5:sample_rate=24000', '-ac', '1', odd])
    const out = join(dir, 'out.mp3')
    const result = await mergeVoice({ files: [odd], gaps: [0], outPath: out })
    assert.ok(result.duration > 0.3)
    const list = await readFile(join(dir, 'list.txt'), 'utf8').catch(() => '')
    // 临时目录已经删了，这里只确认导出成功、没被引号搞坏
    assert.equal(list, '')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
