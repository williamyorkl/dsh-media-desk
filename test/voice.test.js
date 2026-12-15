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
  clampPause, findVoiceParagraph, mergeVoice, normalizeVoiceScript, qwenBody, qwenSynthesize, repairWavHeader, splitVoiceScript,
  joinWholeText, stripVoiceTags, sweepVoiceFiles, VOICE_PAUSE, VOICE_SECTION_GAP, voiceFileName, voiceHash, voicePlan, voicePython,
  voiceBuildReadiness, voiceMarks, voiceScriptForStore, voiceStatus, voiceTotalDuration,
} from '../src/voice.js'
import { publicSettings, Settings } from '../src/settings.js'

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
  const name = voiceFileName('post_mabc12345', 'pv0_1', voiceHash('甲。', 13), 2, 'local')
  assert.match(name, /^[\w.-]+$/)
  assert.ok(name.includes('_t2'))
  assert.notEqual(name, voiceFileName('post_mabc12345', 'pv0_1', voiceHash('甲。', 13), 3, 'local'))
  // 同一段在本地和云端各留一份，不能互相覆盖
  assert.notEqual(name, voiceFileName('post_mabc12345', 'pv0_1', voiceHash('甲。', 13), 2, 'qwen|x|y|'))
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

test('云端引擎：本地的标签不能发给 Qwen，气口换成逗号、笑声去掉', () => {
  assert.equal(stripVoiceTags('昨天还吐槽老板，[pause: 0.4s]今天就坑了你。'), '昨天还吐槽老板，今天就坑了你。')
  assert.equal(stripVoiceTags('他怎么能这样。[uv_break]难道以前都是装的。'), '他怎么能这样。难道以前都是装的。')
  assert.equal(stripVoiceTags('行吧。[laugh]我反正不信。'), '行吧。我反正不信。')
  // 句号后面跟逗号要说清楚，不能变成「。，」
  assert.equal(stripVoiceTags('说完了。[pause: 0.7s]下一句。'), '说完了。下一句。')
  // ElevenLabs 风格的情绪标签也一并丢掉，别让模型念出来
  assert.equal(stripVoiceTags('[excited] 真的吗？'), '真的吗？')
  assert.equal(stripVoiceTags('   '), '')
})

test('整篇拼接：段与段直接接上，标签全部清掉', () => {
  const script = {
    sections: [
      { title: '一', paragraphs: [
        { id: 'a', text: '第一句。[pause: 0.7s]', pause: 0.7 },
        { id: 'b', text: '第二句。[uv_break]接着。', pause: 0.5 },
      ] },
      { title: '二', paragraphs: [
        { id: 'c', text: '第三句。', pause: 0.9 },
      ] },
    ],
  }
  const text = joinWholeText(script)
  assert.equal(text, '第一句。第二句。接着。第三句。')
  // 不能残留任何方括号标签
  assert.equal(/\[/.test(text), false)
  assert.equal(joinWholeText({ sections: [{ paragraphs: [{ text: '' }] }] }), '')
  assert.equal(joinWholeText(null), '')
})

test('云端引擎：请求体只带该带的参数', () => {
  const plain = qwenBody({ text: '你好。' })
  assert.equal(plain.model, 'qwen-audio-3.1-tts-plus')
  assert.deepEqual(plain.input, { text: '你好。', voice: 'longanhuan_v3.1', format: 'wav', sample_rate: 24000 })
  const withInstruct = qwenBody({ text: '你好。', instruction: '沉稳克制' })
  assert.equal(withInstruct.input.instruction, '沉稳克制')
  // 没写指令就不该出现这个字段
  assert.equal('instruction' in plain.input, false)
})

test('云端引擎：拿链接 → 下载字节 → 记计费字符', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.includes('/services/audio/tts/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ output: { audio: { url: 'https://cdn.example/x.wav' } }, usage: { characters: 42 }, request_id: 'req-1' }) }
    }
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([82, 73, 70, 70]).buffer }
  }
  const result = await qwenSynthesize({ apiKey: 'sk-test', baseUrl: 'https://llm.example/api/v1', text: '你好。', fetchImpl })
  assert.equal(result.characters, 42)
  assert.equal(result.requestId, 'req-1')
  assert.equal(result.bytes.length, 4)
  assert.ok(calls[0].endsWith('/api/v1/services/audio/tts/SpeechSynthesizer'))
  assert.equal(calls[1], 'https://cdn.example/x.wav')
})

test('云端引擎：Key 不对、没地址、没返回链接，都说人话', async () => {
  await assert.rejects(() => qwenSynthesize({ apiKey: '', baseUrl: 'https://x', text: '你好。' }), /API Key/)
  await assert.rejects(() => qwenSynthesize({ apiKey: 'sk', baseUrl: '', text: '你好。' }), /接口地址/)
  const deny = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ message: 'Invalid API-key' }) })
  await assert.rejects(() => qwenSynthesize({ apiKey: 'sk', baseUrl: 'https://x', text: '你好。', fetchImpl: deny }), /Invalid API-key/)
  const noUrl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ output: {} }) })
  await assert.rejects(() => qwenSynthesize({ apiKey: 'sk', baseUrl: 'https://x', text: '你好。', fetchImpl: noUrl }), /没返回音频地址/)
})

test('换引擎：文字没改就不算 stale，但标成「换过引擎」等着重做', () => {
  const row = {
    id: 'pv0_0', text: '同一句。', pause: 0.6,
    audio: { file: 'a.wav', dur: 2, hash: voiceHash('同一句。', 13), take: 0, backend: 'local', variant: 'local' },
  }
  const script = { seed: 13, sections: [{ title: '', paragraphs: [{ ...row }] }] }
  const same = normalizeVoiceScript(script, 13, 'local')
  assert.equal(same.sections[0].paragraphs[0].swapped, false)
  assert.equal(same.sections[0].paragraphs[0].stale, false)

  const switched = normalizeVoiceScript(script, 13, 'qwen|qwen-audio-3.1-tts-plus|longanhuan_v3.1|')
  const para = switched.sections[0].paragraphs[0]
  // 换了引擎：音频本身还是好的（能播），但「生成全部」会重做这一段
  assert.equal(para.stale, false)
  assert.equal(para.swapped, true)
})

test('老数据没有 backend 字段时当成本地，不会误标换引擎', () => {
  const legacy = normalizeVoiceScript({ seed: 13, sections: [{ title: '', paragraphs: [{
    id: 'pv0_0', text: '甲。', pause: 0.5,
    audio: { file: 'old.wav', dur: 1, hash: voiceHash('甲。', 13), take: 0 },
  }] }] }, 13, 'local')
  assert.equal(legacy.sections[0].paragraphs[0].audio.backend, 'local')
  assert.equal(legacy.sections[0].paragraphs[0].swapped, false)
})

test('收藏音色：只传一个 id 做切换，重复和脏数据都被收拾干净', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-desk-fav-'))
  try {
    const settings = new Settings(dir)
    let saved = await settings.update({ voiceAudio: { toggleFavorite: 'baianran_v3.1' } })
    assert.deepEqual(saved.voiceAudio.favorites, ['baianran_v3.1'])
    // 再传一次 = 取消收藏
    saved = await settings.update({ voiceAudio: { toggleFavorite: 'baianran_v3.1' } })
    assert.deepEqual(saved.voiceAudio.favorites, [])
    // 整份覆盖时去重、丢掉空值
    saved = await settings.update({ voiceAudio: { favorites: ['a', 'a', 'b', '  ', 'a'] } })
    assert.deepEqual(saved.voiceAudio.favorites, ['a', 'b'])
    // 重开一次还在
    assert.deepEqual((await new Settings(dir).read()).voiceAudio.favorites, ['a', 'b'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('设置里的云端 Key 不会发给浏览器，只留「有没有 + 末四位」', () => {
  const view = publicSettings({
    image: { apiKey: 'img-key-1234' },
    voiceAudio: { backend: 'qwen', qwen: { apiKey: 'sk-ws-secret-abcd', baseUrl: 'https://x', voice: 'v' } },
  })
  assert.equal(view.voiceAudio.qwen.hasKey, true)
  assert.equal(view.voiceAudio.qwen.keyHint, 'abcd')
  assert.equal('apiKey' in view.voiceAudio.qwen, false)
  assert.equal(JSON.stringify(view).includes('sk-ws-secret'), false)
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


test('云端 wav 头：2GB 占位长度改成真实长度，浏览器才播得动', () => {
  const data = Buffer.alloc(100, 7)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(0x7fffffbf, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(24000, 24)
  header.writeUInt32LE(48000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(0x7fffff9b, 40)
  const fixed = repairWavHeader(Buffer.concat([header, data]))
  assert.equal(fixed.readUInt32LE(4), fixed.length - 8)
  assert.equal(fixed.readUInt32LE(40), data.length)
  // 已经是对的长度：原样返回
  assert.ok(repairWavHeader(fixed).equals(fixed))
  // 不是 wav：原样返回
  const raw = Buffer.from('不是音频的一段文字，长度超过四十四个字节，用来确认不会被误改。')
  assert.ok(repairWavHeader(raw).equals(raw))
})

test('时间表：配音不全或过期时不拿半截音频去重排全篇', () => {
  const audio = (text) => ({ file: 'voice.wav', dur: 1, hash: voiceHash(text, 13) })
  const full = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '开场', paragraphs: [
      { text: '第一句。', pause: 0.7, audio: audio('第一句。') },
      { text: '第二句。', pause: 0.7, audio: audio('第二句。') },
    ] }],
  }, 13, '')
  assert.equal(voiceMarks(full).length, 2)
  assert.equal(voiceMarks(full)[0].text, '第一句。')

  const partial = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '开场', paragraphs: [
      { text: '第一句。', audio: audio('第一句。') },
      { text: '第二句。', audio: null },
    ] }],
  }, 13, '')
  assert.deepEqual(voiceMarks(partial), [], '还有一段没配音，不能用局部时间')

  const stale = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '开场', paragraphs: [
      { text: '改过的第一句。', audio: audio('第一句。') },
    ] }],
  }, 13, '')
  assert.equal(stale.sections[0].paragraphs[0].stale, true)
  assert.deepEqual(voiceMarks(stale), [], '音频哈希过期，时间不可用')
})

test('出片体检：旧稿或半截配音要在本地挡住，不能硬拉时间轴', () => {
  const audio = (text) => ({ file: 'voice.wav', dur: 1, hash: voiceHash(text, 13) })
  const current = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '开场', paragraphs: [
      { text: '别再信带娃轻松这种鬼话了。', pause: 0.5, audio: audio('别再信带娃轻松这种鬼话了。') },
      { text: '你的前额叶今天还没下班。', pause: 0.5, audio: audio('你的前额叶今天还没下班。') },
    ] }],
  }, 13, '')
  const ready = voiceBuildReadiness({
    script: current,
    draft: '别再信带娃轻松这种鬼话了。你的前额叶今天还没下班。',
    marks: voiceMarks(current),
    durationMs: 2000,
    expectedMs: 2000,
  })
  assert.equal(ready.ok, true)
  assert.equal(ready.paragraphs, 2)
  assert.equal(ready.ready, 2)

  const oldScript = voiceBuildReadiness({
    script: current,
    draft: '这是我后来改过的新正文。',
    marks: voiceMarks(current),
    durationMs: 2000,
    expectedMs: 2000,
  })
  assert.equal(oldScript.ok, false)
  assert.match(oldScript.reason, /口播稿和当前正文对不上/)

  const partial = normalizeVoiceScript({
    seed: 13,
    sections: [{ title: '开场', paragraphs: [
      { text: '别再信带娃轻松这种鬼话了。', audio: audio('别再信带娃轻松这种鬼话了。') },
      { text: '你的前额叶今天还没下班。', audio: null },
    ] }],
  }, 13, '')
  const half = voiceBuildReadiness({
    script: partial,
    draft: '别再信带娃轻松这种鬼话了。你的前额叶今天还没下班。',
    marks: [],
    durationMs: 18230,
    expectedMs: 268269,
  })
  assert.equal(half.ok, false)
  assert.match(half.reason, /配音还没齐（1\/2 段有音频，合成后只有 18\.2 秒）/)
})
