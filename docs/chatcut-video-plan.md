# 写稿模块集成 ChatCut 自动剪辑 · 方案

> 目标：在「帖子 → 写稿 → 口播稿」之后加一份**视频稿（镜头表）**，用户用一句自然语言描述，
> 系统把口播配音、关联素材（YouTube / 小红书 / 公众号）、分镜图、BGM 排成时间轴，
> 联动 ChatCut 生成可编辑工程并导出成片。

---

## 0. 结论先行

**做得到的，而且比想象的省事——因为最难的两件事你已经做完了。**

1. **配音已经是时间轴的地基**：`post.voiceScript` 里每段都有真实 `audio.dur`，
   `voicePlan()` 已经能算出精确的段落顺序和停顿。时间轴不需要"估"，可以"反推"。
2. **素材定位已经有锚点**：`draft.js` 的 citations 就是「正文句子 → 素材秒区间」的映射，
   `bestSegmentFor()` / `bestSentenceFor()` 已经在做语义对齐。

真正要新建的只有一层：**把「文字 + 声音 + 素材」投影成「镜头表」，再投影成 ChatCut 的时间轴**。

输入契约不是一句自由描述，而是**剪辑执行卡（Chat Card）**——一张人读得懂的导演台本，
格式和解析见 §5.4。一句话描述只是"生成/改这张卡"的手段。

推荐架构（已在本机实测跑通）：

```
写稿（现有）→ 口播稿（现有，含精确时长）→ [新] 镜头表 video.js
                                              ↓
                                     [新] ChatCut 适配层 chatcut.js
                                              ↓  stdio JSON-RPC（实测 99 个工具）
                                     ChatCut Desktop 工程（可编辑）→ 导出 mp4 → 七牛 → 回帖
```

---

## 1. 今天已经验证过的事实

不是纸上推演，下面这些是刚才在本机跑通的（探针工程已删除）：

| 事项 | 结果 |
| --- | --- |
| 插件能否自己拉起 ChatCut | ✅ `/Users/williamyorkl/Library/Application Support/ChatCut/chatcut-mcp`，`CHATCUT_MCP_CLIENT=deepseek_harness`，stdio JSON-RPC，`tools/list` 返回 **99 个工具** |
| ChatCut 版本 / 工程位置 | 0.12.14；`~/Library/Application Support/ChatCut/projects/<id>/project.chatcutproject`；默认 **30fps** |
| `push_asset` 绝对路径 | ✅ 音频、图片都直接吃本机绝对路径；语音文件要 `skipTranscription: true`，省一次云端 ASR |
| 建时间轴 | ✅ `edit_item` 一次可以放 3 条（音/画/BGM）；`startFrame` / `durationFrames` 帧、`sourceIn` 微秒 |
| 时长校验 | ⚠️ 9.04s 的 mp3，ChatCut 只认 **270 帧**（8.99s）。**必须 floor，不能 round** |
| 竖屏裁切 | 3:4 图放进 9:16 画布，`fit:'cover'` 自动 `sourceCropped: 0.25` |
| BGM + 自动避让 | 曲库 `library:music:pearl-ribbon`（195.87s，-14.41 LUFS，voiceSafe）；`audioDucking` 自动算出 **-22.2dB** 压缩量 |
| 字幕 | ✅ `create_track` + `batch` 建卡，帧级精确，**完全不需要 ASR** |
| 导出 | ✅ 9s / 1080×1920 / 30fps → 8.3MB mp4，不到 1 分钟 |

顺带发现两个可复用的东西：

- `browse_library` 的 `voiceSafe` 字段：标了它的 BGM 不会盖住人声，做「口播 + BGM」时优先选它。
- `retarget_audio`：BGM 比视频短/长时，能按拍点自动拉伸或裁剪到成片长度（`matchVideoDuration`），
  不用自己写循环拼接。

---

## 2. 拆开看：难的从来不是"调用 ChatCut"

### 2.1 自然语言 → 可执行时间轴

用户说的是"开头 3 秒放封面，讲到河北平原的时候切那段 YouTube，后面配张地图，BGM 轻一点"。
这句话里藏着四类信息：**锚点**（开头/第几段/讲完某句）、**画面**（封面/原片/图片/字卡）、
**素材引用**（那个视频里讲 XX 的那段）、**全局参数**（BGM 情绪、节奏）。

这张卡已经把下面这些写全了（格式见 §5.4），落到数据结构上就是一张很窄的对照表：

| 用户会说 | 解析成什么 | 落到哪 |
| --- | --- | --- |
| 「开头 3 秒」「讲完第二段之后」「结尾留白」 | 时间锚点 | `shots[].from/to`（指向候选段编号） |
| 「放封面」「放那张地图」「做成大字卡」 | 画面类型 | `visual.kind: card/still/clip` |
| 「用那个 YouTube 里讲河北平原那段」 | 素材引用 | `visual.pick: m1#23-31` |
| 「第二段配第 3 条素材」「这句要用原片」 | 文稿对应 | `citations` + `paraIds` |
| 「BGM 轻快一点，别太吵」「节奏快一点」 | 全局参数 | `style.bgm` / `style.pace` |

一句话都不用写也能出镜头表：citations 覆盖的句子用原片，其余按分镜图和字卡轮流补。
**「说一句」是加分项，不是前置条件。**

如果让模型直接输出毫秒，它一定会算错、会超长、会编造时间。所以：

> **模型只做"选择"，不做"算术"。**

给模型的不是空白的 `0:00–5:00`，而是一张**已经算好的候选切点表**：

```
# 口播候选段（按句切，已带真实毫秒）
s01 [0.00–4.20]  你有没有经历过这种瞬间？
s02 [4.20–9.80]  昨天还跟你一起加班…转头在背后狠狠捅了你一刀。
s03 [9.80–13.40] 气得你晚上睡不着…
...
# 素材候选段（来自逐字稿，已带源秒）
m1#23-31 [133–148s] 在河北，眼前是一望无际的大平原
m1#32-38 [149–162s] 过了秦岭淮河，是五岭一层一层隔开
```

模型输出的是**编号**：`{"from":"s01","to":"s02","visual":{"kind":"clip","pick":"m1#23-31"}}`。
毫秒由 JS 换算。这样模型再蠢也不会把时间轴算崩。

### 2.2 素材从哪来、怎么定位到秒

素材池其实是四类（你那条稿子关联了 8 条）：

| 来源 | 现成数据 | 用途 |
| --- | --- | --- |
| 关联素材的视频 | `item.clip.video.src`（七牛）+ `clip.transcript.segments[]`（秒） | 实拍 B-roll，按逐字稿精确切片 |
| 分镜图 | `item.production.shots[].src`（`media-desk/files/g_xxx.jpg`） | 风格统一的插画，Ken Burns 推拉 |
| 封面 / 配图 | `item.production.cover/images[].src` | 片头、章节卡、垫图 |
| ChatCut 侧 | 免费曲库、MG 字卡、纯色 | 补空镜、做字卡、BGM |

定位靠 citations：`composeDraft()` 已经把"哪句正文引用了哪条素材的哪几秒"存进 `post.citations`。
**有引用的句子天然就是一个镜头**——这是现成的锚点，不用重做检索。

### 2.3 谁说了算：时长真相

三种时长，优先级不同：

```
配音实际时长（毫秒，ffprobe 过）  ← 唯一真相
  > 配音估算（duration.js，4.3 字/秒）  ← 只在没配音时兜底
    > 模型给的 seconds              ← 不可信，只能当提示
```

所以流程必须是**配音优先**：先有分段配音 → 再排镜头。
如果用户想"先看画面再配音"，就出"预估版镜头表"（标注 `timing: 'estimated'`），
配音生成后再 re-time 一次，镜头按比例伸缩，不要重排。

### 2.4 改一句话之后怎么办

这是最容易做烂的地方。两条路：

- **重算 plan（便宜）**：视频稿是 `(稿, 配音, 素材, 指令)` 的纯函数，改一个字就整份重算。
- **增量更新工程（贵）**：ChatCut 侧按镜头 id diff，只动变化的段。

结论：**plan 永远全量重算，工程按 diff 增量更新**。
不要试图让 ChatCut 工程成为"真相"——用户手改工程的内容会被下一次重建覆盖，
这一点必须写进 UI（"以视频稿为准"）。

---

## 3. 六条设计原则

1. **三稿一体**：文稿（字）→ 口播稿（声，带时长）→ 视频稿（镜头）。每份都是上一份的投影，
   各自可编辑，但**只有文稿是内容真相，只有配音是时间真相**。
2. **配音是主时钟**：所有时间从配音反推，模型不碰毫秒。
3. **citations 就是镜头锚点**：引用即镜头，没引用的句子才需要"造画面"。
4. **模型提方案，代码做闭合**：模型输出符号层（段落 id / 素材区间 id），
   JS 负责展开、补齐、裁剪、帧对齐。
5. **全量重算 plan，增量更新工程**：plan 便宜且可解释；工程贵所以要 diff。
6. **自然语言改的是"意图"，不是"帧"**：用户说"节奏快点"改的是 `style.pace`，
   不是 60 个 `durationFrames`。

---

## 4. 数据模型

### 4.1 存在哪

`post.video`（和 `post.voiceScript` 平级，走 `store.mutate`，可撤销）：

```js
post.video = {
  at, model,
  brief: '用户原话',                    // 保留，方便"按这句话再来一版"
  options: { width: 1080, height: 1920, fps: 30, pace: 'medium', render: 'draft' },
  baseVoiceAt: '2026-12-11T…',          // 配音版本，配音变了就提示重排
  timing: 'audio' | 'estimated',
  plan: { … },                           // 见 4.2，已展开的时间层
  symbolic: { … },                       // 模型原始输出（符号层），排错用
  render: {
    stage: 'idle|building|built|exporting|done|failed',
    projectId, timelineId, fps,
    assetMap: { 'item:it_xxx#23-31': 'assetId' },
    shotMap:  { 'sh_03': 'itemId' },
    captionTrackId, bgmItemId,
    export: { path, url, durationMs, at },
    error, errorAt, attempts
  }
}
```

### 4.2 时间层 schema

```ts
type Plan = {
  version: 1
  title: string
  width, height, fps, durationMs
  style: {
    pace: 'slow'|'medium'|'fast'
    transition: 'cut'|'dissolve'
    caption: { preset: string; maxChars: number; position: 'bottom'|'center' }
    bgm: { mood: string; libraryId?: string; gainDb: number; duck: boolean }
  }
  voice: {
    file: string                       // 整条 wav（相对 files/），或分段 clip 列表
    durationMs: number
    marks: { paraId; sectionId; text; startMs; endMs }[]
  }
  shots: Shot[]
  warnings: string[]
}

type Shot = {
  id: string            // sh_<paraId>_<n>，稳定，重排不变
  paraIds: string[]     // 覆盖了哪几段口播
  startMs, endMs
  kind: 'clip'|'still'|'card'|'mg'
  // clip
  itemId?, sourceInMs?, sourceOutMs?, sound?: 'mute'|'bed'|'full'
  // still
  src?, motion?: 'none'|'zoom-in'|'zoom-out'|'pan-lr', fit?: 'cover'|'contain'
  // card
  text?, sub?, template?
  note?: string         // 给人看的一句话
}
```

**关键：`marks` 的算法必须和 `mergeVoice` 完全一致**，否则字幕和画面会差半秒。
`voicePlan(script)` 已经返回 `[{file, dur, gap}]`，累加即是：

```js
let t = 0
for (const row of voicePlan(script)) {
  marks.push({ startMs: t, endMs: t + row.dur * 1000 })
  t += (row.dur + clampPause(row.gap)) * 1000
}
```

⚠️ **成片主轨要用 WAV，不要 mp3**：mp3 每帧 26.1ms，拼接时按帧对齐会累积漂移
（40 段最坏 1 秒），字幕就废了。WAV 是 PCM，拼接样本级精确。
`voice/export` 现在只出 mp3（播客用），给视频加一个 `format:'wav'` 分支即可。

### 4.3 符号层（模型返回的样子）

```json
{
  "style": { "pace": "medium", "bgm": { "mood": "克制的钢琴", "gainDb": -24 } },
  "shots": [
    { "from": "s01", "to": "s01", "visual": { "kind": "card", "text": "你的世界观", "sub": "缺的是一张真实的地图" } },
    { "from": "s02", "to": "s04", "visual": { "kind": "clip", "pick": "m1#23-31", "sound": "mute" } },
    { "from": "s05", "to": "s06", "visual": { "kind": "still", "pick": "it_xxx:shot3", "motion": "zoom-in" } },
    { "from": "s07", "to": "s09", "visual": { "kind": "clip", "pick": "m1#32-38" } }
  ]
}
```

代码负责：把 `s01..s09` 展开成毫秒、把 `m1#23-31` 换算成 `sourceInMs/OutMs`、
校验素材是否真的够长、不够就延长/循环/降级。

---

## 5. 生成流程

两种入口，走同一条流水线：

- **执行卡模式**（主线）：粘贴/生成一张 Chat Card → 解析 → 对齐稿子 → 展开时间轴
- **一句话模式**（兜底）：没卡时，按 citations + 素材自动排一版，或让模型先起草一张卡

```
① 装配上下文（本地，无模型）
   ├─ 候选切点表：voiceScript 段落 → 句子 → s01…sNN（带毫秒）
   ├─ 素材候选：每条 item 的 transcript → 按 8–12s 窗口打包 → m1#23-31（带源秒）
   ├─ 已有 citations：正文句子 → 素材区间（直接标注"这句有原生画面"）
   ├─ 分镜图清单：item.production.shots[].src（可当 still 用）
   └─ 帖子元信息：标题、篇幅、目标时长
② 模型出符号层（callModel，一次，~5–15s）
③ JS 展开成时间层 + 校验修复（纯函数，单测覆盖）
④ 落到 post.video.plan，前端渲染镜头表
⑤ 用户确认/微调 → 触发 ChatCut 构建
```

### 5.1 提示词骨架

```
你是视频导演。把一篇口播稿排成镜头表。只输出 JSON。

<voice>每段的编号、文字、起止毫秒</voice>
<materials>每条素材的编号、时长、可用区间（编号 + 源秒 + 原文）</materials>
<citations>哪些口播句子已经引用了哪段原片</citations>
<request>用户的描述（可为空）</request>

规则：
- 镜头必须首尾相接，覆盖 [0, 总时长]，不许重叠、不许留空
- 每个镜头 4–10 秒；同一画面不超过 12 秒
- 有 citations 的句子优先用它引用的原片区间
- clip 必须从 material 列表里挑 pick，不许自己造编号
- 素材不够就用 still/card，不要硬凑
- 输出 {"style":{…},"shots":[{from,to,visual}]}
```

### 5.2 展开与修复（这一步一定要用代码，不能用模型）

| 问题 | 检测 | 修复 |
| --- | --- | --- |
| 镜头没铺满 | `sum(dur) != voiceDur` | 末镜延长，或插一张 card |
| 镜头重叠 | `start < prev.end` | 截断到 `prev.end` |
| 素材区间超长 | `sourceOut > clip.duration` | clamp 到 `duration - 0.3s` |
| 素材区间太短 | `out - in < 1.5s` | 循环播放 / 冻结尾帧 |
| itemId / pick 不存在 | 查 `state.items` | 降级成 card，并记 `warnings` |
| 单镜 > 12s | 时长 | 均分，或加 Ken Burns |
| 帧数取整 | `ms * fps / 1000` | **floor**，时长以帧为准反算 ms |
| 字幕卡太长 | 字符数 > `maxChars` | 按标点再切 |

产出的 `plan.warnings` 直接显示在镜头表顶部（"第 14 镜素材不够，已用封面替代"），
用户能看见、能修——不要静默降级。

### 5.3 举个真实的例子（你那条「世界观 = 地理」）

```
s01 [0.00–4.20]  你有没有经历过这种瞬间？
s02 [4.20–9.80]  昨天还跟你一起加班…捅了你一刀。
...
s12 [48.6–55.1]  在河北，眼前是一望无际的大平原
s13 [55.1–61.4]  过了秦岭淮河，是五岭一层一层隔开
```

排出来大概是：

| # | 时间 | 画面 | 来源 | 说明 |
| --- | --- | --- | --- | --- |
| 01 | 0.0–4.2 | 字卡 | — | 「你的世界观 / 缺的是一张真实的地图」 |
| 02 | 4.2–9.8 | 原片 | m1#12-19 | 职场镜头 |
| 03 | 9.8–14.0 | 分镜图 | it_xxx:shot3 | zoom-in |
| … | | | | |
| 12 | 48.6–55.1 | 原片 | m1#23-31 | 「河北大平原」那句，正好对上 |
| 13 | 55.1–61.4 | 分镜图 | 地形剖面 | 三种地形并置 |

12 和 13 就是 citations 直接生效的地方——**这句正文引用了那段原片，镜头就该切过去**。

### 5.4 剪辑执行卡：真正的输入契约

你贴的那张《ChatCut 视频剪辑执行指令》就是**导演台本**：全局设定 + 逐片段（口播 / 画面 / 字幕音效）。
它比"一句话"稳定得多——可复用、可审查、可解析、可绑定素材。

**一个已核对的事实**：那张卡的 9 个片段，正好是这篇稿子的 **9 个自然段**，口播逐字一致。
所以「片段 ↔ 段落」不是模糊对齐，是**字符串匹配**。这条决定了整条流水线的确定性。

#### 建议的卡格式（向下兼容你现在这份）

保留人写的那份自由文本也行（模型抽取），但如果按下面这个"行 DSL"写，解析就是确定性的：

```markdown
# 【剪辑卡】世界观 · 地理
## 全局
风格: 电影感认知解说 / 深度口播
画幅: 9:16（宽银幕上下微压黑边）
节奏: 每 2-4 秒切一个景别
字幕: 白色无衬线，【高亮】暖黄放大，金句居中大字
色调: 冷青 / 胶片质感
BGM: 01-02=低沉大提琴 | 03-05=低频脉冲 | 06-07=空灵管风琴 | 08-09=史诗交响

## 片段 01｜开篇背刺钩子
口播: 你有没有经历过这种瞬间？昨天还跟你一起加班……
画面:
  1. @教父 | 葬礼上泰西欧笑着走近迈克尔、搭肩提议和谈 | 触发=开头
  2. @教父 | 迈克尔眼神瞬间变冷的特写 | 触发=念到"狠狠捅了你一刀" | 快闪 0.5s
字幕: 【KPI】【狠狠捅了你一刀】
音效: Boom | 触发=切镜处

## 片段 02｜深夜内耗代入
画面:
  1. @空镜 | 深夜写字楼孤灯 / 失眠特写 | 触发=开头 | 2s
  2. @教父 | 迈克尔独自在昏暗书房沉思 | 触发="以前我也特别容易" | 慢推
音效: 时钟滴答 | 触发=开头 | -20dB
```

解析出来的结构（卡片对象，存在 `post.video.card`）：

```js
card = {
  id, title, at,
  raw: '原文，逐字保留',          // 永远存原文，解析坏了能重来
  format: 'chatcut-card@1',
  global: {
    style, aspect: '9:16', pace: [2, 4],
    caption: { font: 'sans', color: '#fff', highlight: '#f5c451', bigStyle: 'center' },
    look: 'Moody Teal',            // = SF-MOODY-STD.cube，见 5.7
    bgmCurve: [{ from: 1, to: 2, mood: '低沉大提琴', libraryId: null, gainDb: -18 }],
  },
  segments: [{
    no: 1, title: '开篇背刺钩子',
    paraId, text, startMs, endMs,
    beats: [{
      id, trigger: { type: 'start'|'word'|'sentence'|'end'|'ms', value, atMs, confidence },
      material: { title: '教父', itemId, sourceInMs, sourceOutMs, located: 'auto'|'manual'|'none' },
      scene: '葬礼上泰西欧笑着走近迈克尔',
      fx: { cut: 'hard', flashMs: 500, freeze: false, split: null },
      caption: { highlight: ['KPI', '狠狠捅了你一刀'], big: false },
      sfx: { id: 'library:sound:deep-sub-whoosh', atMs, gainDb: -8 },
    }],
  }],
  binds: { '教父': 'it_mx…', '空镜': 'it_mx…' },   // 片名 → 收藏视频
}
```

### 5.5 三层对齐：把"念到 X 时"变成毫秒

| 层 | 对齐什么 | 怎么算 | 精度 |
| --- | --- | --- | --- |
| 片段 → 段落 | 卡里的口播 | 逐字匹配（标点/换行不敏感）→ `paraId` | 确定 |
| 触发词 → 时间 | 「念到"狠狠捅了你一刀"时」 | `locateQuote()` 找字符偏移 → 按段内字数比例折算毫秒 | ±0.2–0.3s |
| 高亮词 → 字幕 span | 【KPI】【内耗】 | 在片段文本里 substring 定位 → `set_card_span_style` | 确定 |

**直接复用 `draft.js` 里现成的两个函数**（它们已经在做这件事）：

```
locateQuote(text, phrase)      // 精确 → 忽略标点空格，两步匹配
bestSentenceFor(text, source)  // 都不中时按二字组打分，挑最像的一句
```

所以「念到'地理和气候塑造人'时」这种**转述**（原文是"一个地方的地理和气候，会直接塑造那儿的人"）
也能落到正确那句上，只是 `confidence` 会低一档，UI 上标黄让用户确认。

**段内插值**：一个片段可能跨几段配音（段落按 60 字切过），所以先定位到具体那段，
再在**那一段**的 `[startMs, endMs]` 内按字符比例插值，不要跨段线性外推。

### 5.6 素材绑定与镜头定位（这才是真正难的一环）

卡里写的是「@教父 | 葬礼上泰西欧笑着走近迈克尔」。这里有两层匹配：

**第一层：片名 → 收藏的视频**（确定性高）

```
@教父 → 在 state.items 里找 title 含"教父"的收藏视频
      → 命中 0 个：进待选（让用户选/去收藏）
      → 命中多个：优先最近收藏，其余让用户挑
      → 手写时间码卡：@教父#02:13-02:19 直接跳过下面这层
```

**第二层：场景描述 → 视频里的第几秒**（这是真难点）

「葬礼上泰西欧笑着走近迈克尔」**没有台词**，逐字稿搜不到，只能看画面。三条路：

| 办法 | 怎么做 | 成功率 | 成本 |
| --- | --- | --- | --- |
| 台词 / OCR 命中 | 有台词或字幕烧录的素材，用逐字稿 + OCR 索引，按卡里的引语搜 | 中 | 0 |
| 场景切分 + 人工点选 | `detect_scene_cuts`（本地免费）出镜头边界 → `inspect_asset` 出关键帧九宫格 → 人点一下 | 高 | 人工 2–3 秒/镜 |
| 视觉模型自动匹配 | 抽帧交给多模态模型判断"哪一帧是葬礼搭肩" | 未知 | 要视觉模型，插件目前只有文本模型 |

**建议：以「人工点选」为默认，自动匹配只做预选。**
理由很实在：一条 4 分钟片 30–40 个镜头，人工点一遍不到 2 分钟；
而模型猜错一次，用户要回去找、要重排，代价更高。这也符合"模型提方案、人做决定"的分工。

交互上就是卡片里每行右边一个缩略图格子：
`✅ 已定位 02:13` / `⚠️ 待选（点开九宫格）` / `✖ 没这条素材`。

### 5.7 指令 → ChatCut 能力映射（哪些能自动，哪些不能）

把卡里的每条导演语言翻译成具体工具，这张表决定了"自动化率"：

| 卡里的写法 | ChatCut 里的做法 | 自动化 |
| --- | --- | --- |
| 9:16 + 宽银幕上下黑边 | 画布 1080×1920，影片 `fit: contain`（自带黑边） | ✅ |
| 每 2–4 秒切一个景别 | beat 展开，时长 = 帧数（floor） | ✅ |
| 金句处留 0.3–0.5s 气口 | 配音段的 `pause` 字段 + 段间留白（改配音稿，不是改视频） | ✅ |
| 白字幕 + 【高亮】暖黄放大 | `edit_captions set_card_span_style`（span 级 CSS）/ `set_card_emphasis` | ✅ |
| 金句居中大字定格 | caption 模板或独立 MG 字卡（`push_asset` motion-graphic） | 🔶 半自动 |
| BGM 四段情绪曲线 | 4 段曲库音乐各放一轨/一段，每段 `decibelAdjustment`；避让交给 track ducking | ✅ |
| 人声压低到 -18dB | `edit_track` 的 `duckDepthDb: -18`（不填则自动按响度算） | ✅ |
| 硬切 / 快闪 0.5s | 15 帧的 clip，`transition: cut` | ✅ |
| Boom / Whoosh 音效 | `library:sound:*`（带 `anchorSeconds` 对齐点），落在切镜帧 | ✅ |
| 三竖格分屏同框 | 3 条视频轨 + `left/top/width/height` 各占 1/3 | ✅ |
| 定格 | `edit_item` 的 `freezeAtFrame` | ✅ |
| 冷青 / 胶片质感 | `edit_item updates:[{id, color:{lookLut, lookLutIntensity:0.5, filmLookBlend:1}}]` | ✅ |
| 插入 1 秒原声 | 素材音轨 `decibelAdjustment: -12`，只留 1 秒 | ✅ |
| 渐黑收尾 | 黑场 + 淡出关键帧 | ✅ |
| 动势转场（沙虫 → 飞船） | 要人挑"两个镜头的动势接得上"的那一帧 | ❌ 人工 |
| 情绪表演（该快该慢） | 只能给建议，最终靠人看片 | ❌ 人工 |

> 内置 film look 实测可用（`browse_library category:'luts'` 一共 7 条）：
> **Moody Teal**（`SF-MOODY-STD.cube`，阴冷青，皮肤会掉色，强度 0.35–0.65）、
> **Cool Blue**（`BLUE_TINT`，冷蓝更硬，暗部/人像别超过 0.4）、
> **Clean Contrast**（干净，适合做底）。
> 卡里写"胶片质感 / 冷青"，默认 `Moody Teal` + 强度 0.5，再让人一眼确认。

**一个必须写进卡的约束**：BGM 曲线和"自动避让"会打架。
如果一条 BGM 轨既做 follower 又要手工画音量关键帧，结果是不可预期的。
建议：**一段情绪一段曲子，音量靠片段自己的 gain，避让统一交给 track ducking**，别混用。

---

## 6. ChatCut 执行层

### 6.1 连接

新建 `src/chatcut.js`，起一个常驻 stdio 子进程：

```js
spawn('/Users/williamyorkl/Library/Application Support/ChatCut/chatcut-mcp', [], {
  env: { ...process.env, CHATCUT_MCP_CLIENT: 'deepseek_harness' },
})
```

- JSON-RPC 一行一条；`initialize` → `notifications/initialized` → `tools/list`
- **连上先校验必需工具在不在**（`create_project/push_asset/edit_item/edit_track/edit_captions/export`），
  缺了就报「ChatCut 版本不支持」，不要等到构建中途才发现
- 一个进程串行处理请求；失败重连；插件 dispose 时 kill（和 TTS worker 一样的模式）
- 健康检查：`~/Library/Application Support/ChatCut/mcp.sock` 存在 = app 在跑

### 6.2 构建步骤（每步幂等）

| 步骤 | 工具 | 幂等键 |
| --- | --- | --- |
| 建工程 | `create_project {name:'[工作台] 标题', w, h}` | `render.projectId` 已存在就复用 |
| 定帧率 | `manage_timelines update {fps}` | 已是目标帧率就跳过 |
| 导入配音 | `push_asset {filePath, skipTranscription:true}` | `assetMap.voice` |
| 导入素材片段 | ffmpeg 裁 8–30s → `push_asset` | `assetMap['item#in-out']` |
| 导入静帧 | `push_asset` | `assetMap['src']` |
| 放主轨 | `edit_item adds:[{type:'audio', trackId:'A1', startFrame:0, durationFrames:floor(dur*fps)}]` | 已有 A1 全长就跳过 |
| 放画面 | `edit_item adds:[…]` 批量（≤20/次） | `shotMap` |
| 放 BGM | `edit_item adds:[{assetId:'library:music:xxx'}]` + trim | `bgmItemId` |
| 自动避让 | `edit_track A1 {role:'anchor'}` + `A2 {role:'follower'}` | 已设就跳过 |
| 字幕 | `edit_captions create_track` → `batch create_card`（≤100/批） | `captionTrackId` |
| 转场 | `edit_item adds:[{type:'pixel-transition', outgoingItemId, incomingItemId, durationFrames}]` | 按 style |
| 检查 | `preview_timeline {views:['timeline','viewer'], viewerFrameCount:8}` | — |
| 导出 | `export {format:'video', resolution}` → `track_progress` | `render.export` |

> 实测：`push_asset` 吃绝对路径；`edit_item` 的 `sourceIn` 是**微秒**，`startFrame` 是**帧**；
> 图片 `fit:'cover'` 会自己裁（3:4 → 9:16 裁掉 25%），竖屏要留意人脸位置。

### 6.3 素材导入策略（省磁盘、省时间）

> ⚠️ **先解决一个硬问题：剪藏版是压过的，不能直接做成片。**
> `clip.js` 下载时 `-f …[height<=720]`，再 `scale=720:-2 -crf 33`（超限再压到 480 宽）。
> 实测一条竖屏剪藏只剩 **360×640**。放大到 1080×1920 会明显糊。
>
> 两条路：
> - **按需重下原片**（推荐）：构建时用 `clip.sourceUrl` 走 yt-dlp 拉原片，按区间裁完就删。
>   YouTube 的 cookies 已经自动化（`~/.dsh/tools/arc-youtube-cookies.py`），不用管登录。
> - **剪藏时留一份原片**：磁盘换速度，10 分钟 1080p 约 200–800MB，只在设置开启时做。
>
> UI 上给个「画质：原片 / 剪藏版（快）」开关，默认原片，用户嫌慢可以降级。

- **素材时长导入时 ffprobe 确认**：`item.clip` 里没存 duration，只在转录里有末段时间；
  建议区间必须按实测时长 clamp，别信转录。
- **只导入用到的区间**：`ffmpeg -ss A -to B -c copy` 裁出 8–30s 小片段再 `push_asset`。
  一条 10 分钟 1080p 原片几百 MB，裁完只剩几 MB，导入快 10 倍。
- **同一素材缓存 assetId**：`assetMap` 以 `itemId#in-out` 为键，重建时不动。
- **上限**：单工程素材总量 > 800MB 时提示，不要闷头导。
- **清理**：删除帖子时提示"要不要一起删 ChatCut 工程"（`delete_project` 不可恢复）。

### 6.4 字幕：不要跑 ASR

我们**已经有**逐字稿（口播段落文本）和精确时间，直接建卡：

- 段落 → 按 `。！？；，` 切句 → 合并到 ≤ `maxChars`（建议 16–18 字）
- 卡时长按字数比例分配在 `[startMs, endMs]` 内
- `edit_captions batch` 一次 100 张，5 分钟片约 60–90 张，1–2 次调用

比 ASR 准（没有识别错误、没有时间漂移），还省一次云端转写。

### 6.5 BGM

- 曲库搜索：`browse_library {category:'music', query: mood}`，优先 `voiceSafe: true`
- 放进去后 `retarget_audio {matchVideoDuration:true}` 自动裁/拉
- 避让：A1 `anchor` + A2 `follower`，深度让 ChatCut 自己按响度算（实测 -22.2dB）
- 情绪到曲目的映射做成一张表（`轻快/克制/悬疑/温暖` → 关键词），不要每次都让模型瞎搜

### 6.6 增量重剪

**MVP 策略：整条 V1 重建，A1/A2 和字幕保留。**

理由：V1 上的 clip 没有用户手工调整（视频稿是真相），重建只花几秒；
真正贵的是素材导入和导出，这两步不受影响。

**P2 策略：逐镜 diff**

```
按 shot.id 对齐
  内容不变（同 item、同 in/out、同 start）→ 跳过
  同 start、内容变          → delete + add（原地换）
  时长变 / 增删              → 从第一处变化起，整段 V1 重排（ripple）
  字幕                      → set_card_timing 平移
```

不要一上来就做 P2：`ripple` 会牵动后面的所有 clip 和字幕，bug 面很大。

### 6.7 导出与回帖

`export {format:'video', resolution:'1080p'}` → 轮询 `track_progress target:'export'` →
拿到本地 mp4 → 上传七牛（复用 `settings.clip` 的 bucket/domain）→ 写回
`post.video.render.export.url` → 帖子里出现"成片"卡片（可播、可下载）。

导出目录沿用 `resolveExportDir(settings.exportDir)`，和口播 mp3 放一起。

### 6.8 状态机与失败恢复

```
idle → planning → planned → building → built → exporting → done
                        ↘ failed(reason, stage)  ——可重试
```

每一步都把中间结果写回 `post.video.render`，所以：
- 插件重启 / 页面刷新 → 接着做，不从头
- 构建失败 → 只重试失败那一步（工程和资产都在）
- 导出失败 → 工程还在，重跑 export 即可

---

## 7. 界面

### 7.1 入口

帖子页顶栏「口播稿」旁边加「视频稿」。点开右侧栏切成镜头表（和口播稿同级）。
没配音时禁用，提示"先分段生成配音"（可一键在后台跑 `voice/all`）。

### 7.2 视频稿面板：两个页签

**页签 A「卡片」**——粘贴/编辑那张 Chat Card 的原文，右边实时显示解析结果。
写完点「解析」，解析失败的地方标红（比如 `@教父` 没绑到素材）。

**页签 B「镜头表」**——解析 + 展开之后的可执行版本：

```
┌──────────────────────────────────────────────────────────────┐
│ [粘贴剪辑卡 / 一句话描述…            ] [解析] [生成镜头表]    │
│ 画幅 9:16 ▾  节奏 2–4s ▾  look SF-MOODY ▾   [在 ChatCut 里剪]│
├────┬─────────┬──────────────┬────────────────┬───────────────┤
│ #  │ 时间     │ 画面          │ 素材 / 定位     │ 字幕·音效      │
├────┼─────────┼──────────────┼────────────────┼───────────────┤
│ 01 │ 0:00–4.2│ 教父·搭肩     │ ✅ 02:13–02:19 │ 【KPI】Boom   │
│ 02 │ 4.2–9.8 │ 教父·眼神变冷 │ ⚠️ 待选（点开） │ 【内耗】       │
│ 03 │ 9.8–14  │ 空镜·写字楼   │ ✖ 没这条素材   │ 时钟滴答       │
└────┴─────────┴──────────────┴────────────────┴───────────────┘
         ↑ 每行可点开：换素材 / 改时长 / 改动静 / 写一句改写
```

- **定位状态是重点**：`✅ 已定位 / ⚠️ 待选 / ✖ 无素材`，一眼看出哪几行要人管
- 点「⚠️ 待选」→ 弹出该素材的关键帧九宫格，点一帧即回填 `sourceIn/Out`
- 缩略图：构建后从 `preview_timeline` 的 contact sheet 里取（构建前用 `<video>` + `#t=` 预览）
- 每行右侧一个 ✎：输入"这里换成地图那张图"，只改这一行
- 顶部一个时间条：每个镜头一块，鼠标悬停显示口播原文

### 7.3 稿面联动

正文每个段落右边加一个小徽标：

- 🎬 有画面（点一下跳到镜头表对应行）
- ⚠️ 没画面（提示会被补成字卡）

这是"文稿对应关系"最直观的表达——用户看着稿子就知道哪句有画面、哪句没有。

### 7.4 两档渲染

- **草稿**：480p，不烧字幕，只出 contact sheet，30 秒内看完结构
- **成片**：1080p，带字幕和 BGM

先看草稿再出成片，避免每次改一个字等 5 分钟。

---

## 8. 素材库（片场）：把灵感和片源分开

### 8.1 为什么必须分开

两条流水线根本不是一件事：

| | 灵感（写稿用） | 片源（剪辑用） |
| --- | --- | --- |
| 要什么 | 正文、逐字稿、拆解结论 | 视频本身、镜头边界、场景标签 |
| 跑什么 | 转录 → 拆解 → 喂初稿 | 切镜头 → 建索引（**不转录**） |
| 典型 | 公众号文章、YouTube 知识视频 | 《教父》《沙丘》电影切片、航拍空镜 |
| 混在一起的代价 | 写稿上下文被电影对白污染；电影片段白跑一遍 ASR 和拆解 | 找片源要在几十条灵感里翻 |

现在 `items` 是单桶（`isIdea()` 只看有没有 `parentId`），所以确实要分。

### 8.2 数据：加一个字段，两个池

```js
item.pools = ['idea']              // 默认：只当灵感
           | ['footage']           // 只当片源
           | ['idea', 'footage']   // 两用（知识视频既拆解又切片）
```

- **导入时选"用途"**，直接决定跑哪条流水线：
  `当灵感读`（下载 → 转录 → 拆解） / `当片源剪`（下载 → 切镜头 → 建索引，不转录）
- 默认值：网页/文章/quote/note → `idea`；视频 → 让用户选一次（两个都勾也行）
- **迁移**：现有 items 保持 `idea` 不动；素材页给一个「把视频全部加入素材库」的批量按钮

> 为什么不做成新集合？下载、缩略图、七牛上传、灯箱、网格排版这些代码都在 `items` 上，
> 新开一张表等于把它们重写一遍。加一个字段 + 两个视图，改动量小一个数量级。

### 8.3 导航：顶部加「素材」

```
灵感 | 素材 | 内容 | 排期 | 复盘 | 风格
```

- **灵感墙**：只显示 `pools` 含 `idea` 的（写稿时的默认上下文）
- **素材页**：只显示 `pools` 含 `footage` 的，卡片信息按剪辑需要排：
  片名 / 时长 / 分辨率 / 场景数 / 原片是否就绪 / 被哪几张卡引用

### 8.4 素材页不是仓库，是**镜头库**（这条最关键）

点开一条素材，不是播放器，而是**场景九宫格**：

```
教父 · 12 个场景
┌──────┬──────┬──────┬──────┐
│ 00:12│ 00:38│ 01:02│ 01:44│   ← detect_scene_cuts 自动切，本地免费
│      │[葬礼搭肩]│    │      │   ← 点一格，起个名
└──────┴──────┴──────┴──────┘
```

起了名的场景存进 `clip.scenes = [{startMs, endMs, label}]`。
之后卡片里写 `@教父|葬礼搭肩` 就能**直接命中**，不用再点。

> 这是整个方案里性价比最高的一处：
> **人工点选一次 → 永久复用**。不标注的话，每张卡都要重新点一遍；
> 标一次之后，素材库越长，写卡越省事。

### 8.5 写稿页的两个抽屉

帖子右侧的关联面板拆成两组：

```
参考（写作用）  8 条   [+ 加灵感]
片源（剪辑用）  6 条   [+ 加素材]
```

- 初稿、口播稿、帖子讨论**只喂「参考」**
- 卡片的 `@片名` **只在「片源」里找**
- 一篇帖子可以只有参考（纯文字），也可以只有片源（纯剪辑）

### 8.6 卡片先写、素材后补

卡片里可以大胆写 `@沙丘`、`@星际穿越`，素材还没收藏也没关系——
素材页会显示一张「这张卡还缺 3 条素材」的清单，点 `+` 去收藏/导入，
补齐之后重新解析就全部命中。

这正好对上你说的"这些指令后续会配上对应的视频"。

---

## 9. 为什么不直接把活交给 agent（方案对比）

| 方案 | 做法 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| **A 插件直连 MCP** | 插件起 stdio 子进程调 ChatCut | 能力全、状态落库、可增量、可重试 | 依赖 ChatCut 版本；要维护适配层 | ✅ **推荐** |
| B 生成剪映草稿 | 出 draft 文件夹，用户拖进剪映 | 松耦合、可离线、可交付 | 字幕/避让/MG 全丢；导入保真度未知 | 降级路径 |
| C 交给会话里的 agent | 插件出任务单，agent 执行 | 实现最省 | 要人在场；状态在会话里不在库里；不可复现 | 辅助（人工兜底） |
| D 用户自己粘给 ChatCut | 不做集成 | 零开发 | 不可控 | ❌ |

选 A 的关键理由不是"能力多"，而是**状态可以落库**：
`post.video.render` 记着工程 id、资产映射、镜头映射，所以能重试、能增量、能换机器接上。
这是 B/C 都做不到的。

**降级设计**：`chatcut.js` 里把"生成计划"和"执行计划"彻底分开。
ChatCut 不可用时，计划照出，按钮变成「导出剪映草稿 / 复制镜头表」。
以后要加剪映适配器，只需再写一个 `toJianYingDraft(plan)`，计划层不用动。

---

## 10. 成本与时延

| 环节 | 成本 | 时延（实测/估计） |
| --- | --- | --- |
| 镜头表生成（DeepSeek） | 几乎为 0 | 5–15s |
| 素材裁剪 + 导入（3 条） | 0 | 30–90s（取决于原片大小） |
| 时间轴构建（60 镜） | 0 | 10–20s |
| 字幕（90 张） | 0 | 5s |
| BGM（曲库） | 0（免费库） | 2s |
| 导出 1080p | 0 | 9s 片实测 < 1 分钟；4 分钟片估计 5–10 分钟 |

**整条链路不花积分**：配音是本机 ChatTTS / 百炼（已有额度），素材是自己七牛的，
BGM 是 ChatCut 免费库，渲染是本地。只有"AI 补画面"（`submit_image` / `submit_video`）才花钱，
做成可选开关。

---

## 11. 风险清单

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| ChatCut 升级改工具签名 | 构建失败 | `chatcut.js` 集中做工具映射；启动时 `tools/list` 校验必需工具 |
| ChatCut 没开 | 无法构建 | 计划层照常；按钮置灰 + 提示"打开 ChatCut"；健康检查 `mcp.sock` |
| 帧/微秒/毫秒单位搞混 | 时间轴错位 | 转换函数只放在 `video.js` 一个地方（`toFrames/toUs/toMs`），单测覆盖 |
| 素材时长不足 | 黑帧/卡住 | 展开时 clamp + 循环/冻帧；写进 `warnings` |
| 竖屏裁掉人脸 | 画面废 | 静帧 `fit:'cover'` + 可选 `contain` 模糊底；原片按 `preview_timeline` 抽查 |
| 模型编造素材 | 构建失败 | 只接受枚举 id；不认识的直接降级 |
| 4 分钟片导出慢 | 体验差 | 草稿 480p 先看；导出走后台任务 + 通知 |
| 工程占磁盘 | 越来越大 | 单工程上限 + 删帖时提示删工程 + 设置里"清理 N 天没打开的工程" |
| 用户手改工程被覆盖 | 丢工作 | UI 明说"以视频稿为准"；P2 再做"从工程回收" |

---

## 12. 落地路线（6 个分支，每步可独立验收）

### M0 `feat/footage-pool`（1–2 天，先做这个，不动剪辑）

- `item.pools` 字段 + 默认值（视频导入时选"当灵感读 / 当片源剪"）
- 顶部「素材」页；灵感墙过滤掉纯片源
- `当片源剪` 跳过转录和拆解（省一次 ASR + 一次模型）
- 帖子关联面板拆「参考 / 片源」两组

**验收**：剪一条电影切片 → 只进素材页、不跑转录；写稿页的参考列表里看不到它；
一条知识视频勾"两用" → 两边都在。

### M1 `feat/voice-marks`（0.5–1 天）

- `voice/export` 加 `format: 'wav'`，返回每段的 `marks`
- `post.voiceScript.lastExport.marks` 落库
- 单测：marks 累加 == `voiceTotalDuration()`

**验收**：导出的 wav 时长与 marks 末值相差 < 10ms。

### M2 `feat/video-card`（2–3 天，先不接 ChatCut）

- `src/video.js`：卡片解析（严格 DSL 优先、模型抽取兜底）、片段↔段落逐字对齐、
  触发词→毫秒（复用 `locateQuote` / `bestSentenceFor`）、展开成时间层
- `POST /video/card`、镜头表 UI（每行：时间 / 画面 / 素材 / 定位状态）
- 单测：畸形卡片 + 畸形模型输出 → 展开后必须无缝无叠、时长精确

**验收**：把你那张 9 片段的卡粘进去，解析出 9 段、20+ beats、
触发点误差 < 0.3s、高亮词全部命中。

### M3 `feat/scene-bind`（2–3 天）

- 片名 → 收藏视频匹配（`binds`）；`@教父#02:13-02:19` 手写时间码直通
- `detect_scene_cuts` 出场景九宫格（素材页和卡片里共用同一个组件）
- **场景命名**：点一格起名 → `clip.scenes[{startMs,endMs,label}]`，之后 `@教父|葬礼搭肩` 直接命中
- 没定位的镜头进"待选"队列，UI 标黄

**验收**：`@教父` 能选中素材；标 3 个场景名后，重写一张卡能零点击命中这 3 个镜头。

### M4 `feat/chatcut-bridge`（3–4 天）

- `src/chatcut.js`：stdio 客户端 + 构建器（6.2 的步骤表 + 5.7 的映射表）
- `POST /video/build`、`GET /video/job`、状态机、失败重试
- 素材裁剪（原片）/ 缓存 / 上限

**验收**：一张卡 → 5 分钟内出 ChatCut 工程；`preview_timeline` 抽 8 帧画面正确；
重跑一次构建不产生重复 clip。

### M5 `feat/video-export`（2 天）

- 导出 → 七牛 → 回帖；成片卡片
- 草稿/成片两档；增量重建；剪映草稿降级（可选）

**验收**：导出 mp4 时长 = 配音时长 ±1 帧；帖子页能直接播。

---

## 13. 需要你拍板的四件事

1. **卡里的口播是否永远逐字照抄稿子？**
   逐字 → 片段/触发点都是确定性对齐（推荐）；允许润色 → 要退回模糊对齐，误差变大。
2. **镜头定位接受"人从九宫格里点一下"吗？愿意顺手给场景起名吗？**
   接受 → 今天的技术就能做；愿意起名 → 素材库越用越省事；不接受（要求全自动找画面）→
   要接多模态模型，成功率未知。
3. **一张卡是"一条片子的台本"，还是"可复用模板"？**
   模板更符合你"这些指令后续会配上对应的视频"的用法（多一张绑定表）。
4. **新导入一个视频，默认进哪个池？**
   全部进素材库（写稿要用的再勾"当灵感读"）/ 每次问一次 / 按有没有逐字稿自动判断。

我的默认答案：**逐字 / 接受点选并起名 / 卡可复用（按 @片名 绑定） / 每次问一次**。
**另外建议先做 M0（分区）：它和剪辑完全解耦，但能立刻让写稿页干净下来。**

---

## 附：为什么这件事值得做

现在的工作流是：写稿 → 生成口播 → 手动在 ChatCut 里一条条拖素材、对字幕、配 BGM。
一条 4 分钟视频，剪辑本身 1–2 小时，而其中 80% 是机械劳动（找片段、对齐、卡时长）。

这套集成把机械部分交给代码，把创作部分留给人：
**镜头表是导演的工作台，ChatCut 是执行团队。**
