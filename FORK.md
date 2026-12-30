# 这个 fork 怎么维护

个人二次开发用的 fork。上游是 [woniuniuniu/dsh-media-desk](https://github.com/woniuniuniu/dsh-media-desk)，
这里记录分支纪律、和上游同步的流程，以及本地构建安装的办法。

```
origin    https://github.com/williamyorkl/dsh-media-desk.git     # 自己的
upstream  https://github.com/woniuniuniu/dsh-media-desk.git      # 上游
```

## 分支模型

`main` 永远是可运行状态（测试全绿）。任何功能都从 `main` 拉分支，做完合回 `main`。

```bash
git checkout main && git pull
git checkout -b feat/素材导入
# …改代码、补测试…
npm test
git checkout main
git merge --no-ff feat/素材导入
git push origin main
```

分支前缀：`feat/` `fix/` `chore/` `docs/`。提交信息用中文，一句话说清「改了什么、为什么」。
改了行为就补 `test/` 下对应用例——这是合回 main 的门槛，不是可选步骤。

## 界面字号缩放（⌘+ / ⌘0，2026-12-24）

- 快捷键：⌘+（macOS 实际按的是 ⌘=，Shift 的 + 也认）放大，⌘− 缩小，⌘0 回到 100%；Windows/Linux 用 Ctrl。
  `.md-root` 可见时由 window capture 监听拦走（preventDefault + stopImmediatePropagation），不会触发浏览器整页缩放；
  切去别的 DSH 面板后监听随组件卸载，不抢快捷键。
- 实现：`client/zoom.js` 只管数字（档位 `[1, 1.1, 1.25, 1.5, 1.75, 2]`、快捷键判定、localStorage 键
  `dsh-media-desk:zoom`）。缩放写在 `.md-root` 的 `--md-zoom` 上，`styles.css` 里 `zoom: var(--md-zoom, 1)`。
  width/height 仍是 100%：CSS zoom 让 md-root 的容器查询看到缩放后的 CSS 宽度（1512 宽、150% → 1008），
  原有的 `@container md-root` 断点自己重排——不是 transform 硬拉。
- 封顶 200%：再往上（250% 时 1512 宽只剩 605 CSS px）330px 的右侧栏会把正文挤到一行一两个字，
  原布局没有更窄的断点，所以不把那些档位露出来。另补了一段 `@container md-root (max-width: 760px)`：
  顶栏导航改成可横滑、按钮不再被挤得溢出、收起版本号——真实宿主主区 1230 宽 + 200% 时也不挤叠
  （`zoom-test` 里专门有这一段）。
- 缩放后顶栏出现比例徽标（点一下回 100%），toast 报「界面缩放 125%」；刷新/重开保留比例。
- 坐标换算：CSS zoom 下 `getBoundingClientRect` / `clientX/Y` 仍是屏幕像素，但元素内联的 left/top 是缩放前的 CSS 像素。
  `zoomOf(el)` 读 `.md-root` 的 `--md-zoom`；换算过的地方：post 的选区菜单 / 悬浮提示 / AI 圆点镜像、canvas 拖动与滚轮、
  studio 选中气泡与展开动画、insights 图表 pointer、lightbox 手势与滚轮、video 预览的视口尺寸。都除以 z；z=1 时行为不变。
- 回归：`test/zoom.test.js`（档位 / 快捷键 / localStorage）；`test/ui/harness-zoom.jsx` + `test/ui/zoom-test.mjs`
  （真 Desk、CDP 逐档核对不横向溢出 / 顶栏不挤出去 / 正文和右侧栏不重叠、⌘0 复位、徽标点击、刷新保留）。
  `node test/ui/build.mjs` 会多打 `out/harness-zoom.js`。
- 注意：`npm run ui-test` 里 video-test 的 3 条「跳完接着播 / 点完自动播起来 / 播放器在走」在当前 Chrome 上
  baseline（main）也失败（自动播放策略），与缩放无关。

## 灵感详情标题条（2026-12-29）

- 未成稿的灵感详情页：原来的主视觉只用来放标题，216px 高太占地方。现在 `.md-tile-hero.is-compact`
  固定 72px（原高度的 1/3），标题从 `AutoText` 的大字排版改为 21px 的 `h1`（两行封顶），右侧空出来的位置
  放帖子的标签分类：`TagChips` 先列自定义标签、再列平台话题，`max=9`，多余收进 `+N`（悬浮看全名）。
- 标签用 `client/tags.jsx` 现有 `.md-tag` 体系，hero 内只增强玻璃底与对比度，不引入新组件或新配色；
  没有标签时标签区 `display:none`，标题条保持 72px。窄容器（内容宽 ≤1080px，含放大字号后的窄屏）自动改成
  标题在上一行、标签在下一行，高度随行数增长。
- 已成稿的 `.md-tile-hero`（`production.status === 'done'`）保留原来的 216px 主视觉：统计、7 个操作按钮、
  封面拼贴都还在，没有被压扁。`compact` 只由「还没成稿」触发。
- 回归：`test/ui/harness-studio.jsx` + `test/ui/banner-test.mjs`，核对 1512 宽 72px / 21px、
  标签数量与不重叠不溢出、长标题两行、无标签不占位、900 宽换行、已成稿恢复 216px。

## 分享给 Agent：本地短链 + 临时快照（2026-12-30）

- 入口：灵感详情顶栏（`SheetBar`）的「分享」按钮 → `POST /media-desk/share/item {id}`。成功后自动
  把短链写进剪贴板，并弹出结果框：短链、包含内容（视频/图片/逐字稿段数）、有效期、本地 `content.md` 路径；
  短链输入框和路径都支持点选/再次复制。
- 临时快照落在 `~/.dsh/media-desk/shares/<token>/`（`store.root/shares`）：
  - `content.md`：给 Agent 直接读的 Markdown 全文（标题、来源、分类/平台标签、视频与图片地址、原帖正文/
    公众号原文逐块渲染、OCR、带时间轴的完整逐字稿、拆解/知识点/选题/参考来源、成稿正文/分镜/草稿）。
  - `share.json`：完整 item 快照 + 资产映射 + 时间信息，`?format=json` 时也直接返回它（附媒体 URL）。
  - `media/`：本机视频/图片复制，远程视频/封面/图片下载后落盘（远程地址先经 `assertPublicUrl` 逐跳校验，
    单视频 400 MB / 单图 60 MB 上限）。下载失败不阻塞文字分享，Markdown 保留原地址和失败原因。
- 短链：`http://<本次请求的 Host>/media-desk/share/<token>`，默认 `text/markdown`，`?format=json` 返回
  JSON，`/media/<file>` 提供支持 Range 的视频/图片。token 是 8 字节随机 base64url（11 位），只允许
  `GET/HEAD` 匿名读这条前缀；创建接口仍需宿主登录。老宿主兼容：`requestRejection` 同样放行分享 GET/HEAD。
- 有效期 72 小时（`SHARE_TTL_MS`）。启动时、每次创建时清理过期目录；访问过期的分享返回 410 并删除目录。
  同一台机器的 Agent 也可以不经过 HTTP，直接读弹窗里给出的 `content.md` 或 `share.json` 路径。
- 回归：`test/share.test.js`（资产收集/去重、Markdown 全文、本地复制、失败降级、过期清理）、
  `test/share-route.test.js`（真 HTTP 路由：POST→Markdown/JSON/Range/过期 410）、
  `test/host.test.js`（分享短链的匿名准入）；`test/ui/share-test.mjs`（按钮→弹窗→自动复制/复制路径/关闭）。

## 六步创作流程（收集 → 拆解 → 视频稿 → 配音 → 修改 → 剪辑）

帖子页不再把「审稿润色 / 口播稿 / 视频稿」和「参考 / 片源 / 标注」两套入口混在页头；
顶部是一条六步流程条，右侧只显示当前这一步的面板，编辑器一直在左边。

- 纯逻辑在 `src/flow.js`：`FLOW_STAGES`、`flowState()`（每步是否有产物）、`suggestedStage()`、`sliceDraft()`（按非空行切片并返回原文区间）；单测 `test/flow.test.js`
- 界面在 `client/flow.jsx`：`FlowSteps`（流程条）和 `DecomposePanel`（拆解与立意）
- 阶段映射：收集=原有参考/片源/标注；拆解=新面板；视频稿=`VideoPanel mode="video"`（只排画面，不显示成片列，也不提前把成片读进内存）；配音=`VoicePanel`；修改=`PolishPanel`；剪辑=`VideoPanel mode="edit"`（成片 + 审片 + ChatCut）
- 拆解面板把每条参考的 `insight.core` / `viewpoints` 摆出来，可一键「加入我的观点」；没有拆解的参考可当场调 `/analyze` 补拆
- 新增帖子字段 `post.thesis`（核心命题，≤2000 字，走 `post action=update`）：注入初稿 `draftPrompt`、审稿 `polishPrompts`、剪辑卡 `cardGenPrompts`，防止写着写着跑题
- 审稿接口新增 `beats`：`{summary, items:[{role, target, strength, note, fix}], missing}`，role 是 `hook/empathy/turn/payoff/ending`；`diagnosis` 新增 `empathy`、`payoff` 两种动作。旧结果没有 `beats` 时为 `null`，界面自动隐藏这一块
- 「按片段修改」：修改面板底部列出 `sliceDraft(draft)` 切出的片段，点「改这段」用 `openChatThread` 带着该段选区开一个独立会话并自动提问；选中草稿任意文字提问的原有路径保留
- 视频稿阶段的剪辑卡标签改为「剪辑卡 / 分镜」，「解析」按钮改为「拆成分镜」；收集页的 Antigravity 生成/导入收进 `<details>`「高级」折叠里
- UI 回归已覆盖：`test/ui/click-test.mjs` 新增六步流程条、拆解立意、情绪节拍、按片段修改；`test/ui/video-test.mjs` 改为从流程条点「剪辑」进入成片区
- 改了这里再跑：`npm test`、`npm run build`、`node test/ui/build.mjs`、`CDP_PORT=<port> node test/ui/click-test.mjs` 和 `video-test.mjs`

## 风格库：博主 → 视频 → REA Video 拆解

原来的「风格」页是写作风格预设 + 写作规则，现在拆成两块：

- **风格库**（导航「风格库」）：只做博主收藏、视频挂载、单条视频的 REA 拆解。数据在 `state.creators` / `state.creatorVideos`（SQLite 文档层自动落库），旧的 `styles` / `skills` 不动
- **写作风格与规则**：原页面内容搬到 `client/writing.jsx`，入口在写稿顶栏风格下拉旁边的铅笔图标；抓账号、贴内容、贴链接、写作规则、导出 Skill 全保留

### 数据和接口

- `creators`：`{id,name,platform,handle,url,note,avatar}`；`creatorVideos`：`{id,creatorId,title,url,platform,clip,analysis}`
- `POST creator/add|update|delete`；`POST creator-video/add|delete|analyze|clip|open-report`；`GET creator-video?id=`
- 添加视频后后台调用 `buildClip({purpose:'footage'})` 只抓原视频（不做 ASR/OCR）；逐字稿交给 REA Video 自己产出
- 输入框支持整段分享文案：`src/url.js` 抽出第一条 http(s) 链接；`src/creator-profile.js` 跟小红书/抖音/B 站/TikTok 短链到最终页，再判断是主页还是单条内容。收藏博主时会用公开主页抓名称、简介、头像、粉丝数（小红书走移动端 UA 并保留 `xsec_token`），抓不到也照常保存链接；加视频时自动抓原视频
- 纯逻辑在 `src/creator.js`：链接识别（主页 / 单条 Post / short link）、REA breakdown 裁剪、第二轮归纳的提示词、结果规范化、无模型时的保底
- `src/rea.js` 找本机 `rea-video`，跑 `decompose --lang zh|en --no-moments`；没装时接口返回人话，风格库仍可收藏
- 拆解是后台任务（`desk.creatorJobs` / `desk.creatorClips`），页面按视频轮询；进程重启后 GET state 会把孤儿 `running` 标成中断，避免一直转圈
- 第二轮用助手模型只做用户要的「哪一段爆 / 为什么爆 / 哪段共鸣 / 视频结构 / 表达方式」；模型不可用时用 REA 的叙事线、字幕、包装自动提取，界面标明 `AI 归纳未完成`
- REA 报告的 VLM 状态从 `analysis.vlm.status` 取短值（旧版 `summary.vlm` 是一长段提示），界面显示「画面识别未开启/已开启/部分开启」
- 导入博主后自动关联已有灵感：`src/creator-match.js` 先按正文/字幕/OCR/公众号文章片段里出现的博主名或账号匹配，再给小红书补笔记作者、给 YouTube 用公开 oEmbed 补频道；作者对上（小红书 userId = 博主 handle，或频道 handle / 名称）也关联。结果写到 `item.creatorIds`，博主详情底部有「关联的灵感」，可「重新匹配」和「解除关联」
- 旧版首页把整段小红书分享文案存成了笔记。`migrateState` 会把这类含社交平台 Post/短链、但没有 `clip` 的笔记修成链接条目（标题去掉 URL，保留在 `item.url`）；GET state 看到 `autoClip` 会主动开始补剪藏，不用用户重新粘贴
- 风格库按「一源一卡」展示：素材本体是源，拆解是素材上的状态。`sourceKey` 是规范化后的来源地址（短链先解析，去掉 xsec/utm 等临时参数），`items` 和 `creatorVideos` 用同一个 key 合并；同一来源的灵感不再和视频拆解并排出现，只在素材卡上显示「关联灵感」，没有视频的灵感降到「其他相关灵感」。旧数据读取时补直接地址的 key，短链由剪藏/匹配补；`npm run build` 前可用 `src/source.js` 一次性回填
- 素材卡左上角的圆形手柄可拖到「REA 拆解区」：未拆解的视频自动开始拆解；已有拆解则直接打开结果，不静默重跑。没有 `creatorVideos` 记录的视频型灵感通过 `creator-video/from-source` 提升为拆解素材，同时保留灵感本身

### 验证

- 单测 `test/creator.test.js`：链接识别、REA 裁剪、保底归纳、主机路由（收藏/去重/编辑/删除/错误提示）
- 真实 REA 冒烟（14 秒样例）：CLI 17.6 秒跑完；用假 LLM 验证模型归纳结果能落库并生成报告
- UI 回归 `test/ui/style-test.mjs` + `test/ui/harness-style.html`：博主卡→详情→拆解弹窗、时间跳转、添加视频弹窗、窄屏不溢出；`test/ui/harness-writing.html` 检查写作风格与规则弹窗
- 改了这里：`npm test`、`npm run build`、`node test/ui/build.mjs`，有 CDP 再跑 `CDP_PORT=<port> node test/ui/style-test.mjs`

## 小红书 App 分享直链：登录 302 不能当成原帖（2026-12-23）

- `www.xiaohongshu.com/discovery/item/...?...xsec_source=app_share` 用桌面 UA 抓预览会 302 到 `/login?redirectPath=<原帖>`。此前 `addFromUrl` 把 `harvest().url` 存进 `item.url`，随后 `xhs_download.py` 只拿到登录页，剪藏报 `Command failed`（脚本真实错误在 stdout，`err.message` 看不到）。
- 修复：`src/url.js` 的 `unwrapXhsLoginUrl()` 从 `redirectPath` 还原原帖；`previewAfterHarvest()` 丢弃登录页标题/图标；`addFromUrl` 与 `startClip` 都会解包；`migrateState` 修旧数据并重算 `sourceKey`。
- 回归：`test/creator.test.js`（解包、迁移）、`test/host.test.js`（预览不被登录页污染、weakTitle）。

## 剪藏等待提示与中断恢复（2026-12-24）

- 长 YouTube 视频的剪藏要下载→压缩→上传→转写，可能等数分钟；`Skeleton` 虽然接了 `label`（「正在下载原视频…」等），但只写进 `aria-label`，用户看到的是空白骨架，误以为提取失败。现在 label 会渲染成可见文字（block 模式居中显示在骨架上）。
- 插件重载 / 进程重启后，内存里 `desk.clips` 的任务没了，但条目还可能是 `clip.status = 'running'`，前端会永远轮询。GET state 时跑 `healClipJobs()`：没有活任务的 running 记录改成可重试的 error，并把中断提示写进 `transcriptError`（避免逐字稿区域继续转圈）。
- 回归：`test/skeleton.test.js`（SSR 验证 label 可见）、`test/host.test.js`（heal 只动无活任务的 running）。

## 和上游同步

上游发新版时不要直接 `git pull` 了事，先看清它改了什么。

```bash
git fetch upstream
git log --oneline main..upstream/main          # 上游新增的提交
git diff main...upstream/main --stat           # 三点比较：从共同祖先到上游
```

**Breaking Change 判断清单**（逐条过一遍）：

- [ ] 插件清单：`package.json` 的 `exports`、`dsh.bundle`、`dsh.client` 字段有没有变
- [ ] 宿主接口：`webServer.register`、`ctx.get('llm')`、`connection.requestRejection`、`tools.executable()` 的用法有没有变
- [ ] 数据格式：`state.json` 迁移逻辑、`settings.json` 字段、`production` 结构有没有变
- [ ] 客户端：`dist/client.js` 的构建方式、slot 注册有没有变
- [ ] **我们的补丁落点还在不在**：`extractJson()`、`chatTurn()` 的兜底分支、`REVISE_DOC()` 提示词
- [ ] 引擎要求：`engines.dsh`、`engines.node` 是否抬高了

**合并策略**：

| 情形 | 做法 |
| --- | --- |
| 无冲突、不破坏定制 | `git merge upstream/main`，跑测试 |
| 有冲突、但意图不冲突 | 手工合并：以我们的定制为准，同时吸收上游的修复，合完重新生成 `patches/*.patch` |
| 上游有破坏性变更 | 单独开 `sync/upstream-<版本>` 分支适配，测试通过再合 `main`，不合就别合 |
| 上游采纳了我们的补丁 | 删掉对应 patch 文件，避免重复套用 |

同步完记得：

```bash
npm ci && npm test
git tag sync/$(date +%Y.%m.%d) && git push origin --tags   # 标记同步点，方便下次对比
```

## 补丁机制

`patches/` 里是相对上游的补丁，`scripts/apply-patches.sh` 负责套用：

```bash
scripts/apply-patches.sh check    # 只检查
scripts/apply-patches.sh          # 套用
scripts/apply-patches.sh revert   # 反向撤销
```

上游合并后如果补丁套不上，按 `git apply` 报错的位置手工合并，然后重新生成：

```bash
git diff <上游基准提交> -- src/ai.js src/host.js test/chat-json.test.js > patches/0001-chat-json-tolerance.patch
```

## 帖子内讨论的会话模型（v2.8.0）

- 每次点 AI 圆点或选中一句问助手 = 一个会话（`post.threads[]`），只带这个会话自己的历史进模型；
  换一段就是干净上下文，旧的在「历史」抽屉里按帖子分组、按段（`sectionId`）标记
- `sectionId` 是段落文字指纹（`src/draft.js: sectionIdOf/sectionOf`）：同一段同一个 id，改写后自然变成新的一段
- 老数据 `post.chat` 在 `migrateState` 里自动迁成一条 `th_legacy` 会话，可重复调用
- 纯数据部分在 `src/threads.js`（前端也用），调模型的那一步在 `src/post-chat.js`

## 素材详情的模块网格（v2.12.0）

- 用了 `react-grid-layout`（依赖 react-draggable / react-resizable）：素材详情拆成
  `media / meta / transcript / insight` 四个模块，可拖动、可拉右下角改大小
- **`react-dom` 必须 alias 到 `client/shims/react-dom.js`**：RGL 会 import `flushSync`，
  react-draggable 在传了 `nodeRef` 时不会用 `findDOMNode`；alias 掉就不会打进第二份 ReactDOM
  （打包配置在 `scripts/build.mjs`）
- 布局按媒体分档存在 `state.layouts`（SQLite）里：`xhsVideo / xhsImage / wechat / landscape / portrait`，
  `layoutProfileOf()` 按剪藏结果挑档案，前台拖动和设置里的「素材排版」写的是同一份；旧的 `settings.layout.clipGrid`（< 1，
  按 `clip.video.w/h` → `item.media.w/h` → 第一张图的自然尺寸 判断画幅），外加 `layout.chatWidth`；
  全局共用；服务端用 `src/layout.js` 的 `normalizeClipGrid` 夹范围、丢未知模块
- 2026-12-24：新增 `landscapeVideo`「横版视频」档案：视频按真实 `clip.video.w/h` 判，**宽>高**（16:9、4:3）的跨平台共用
  （YouTube / B站 / 小红书横视频都走它），竖视频保留各自竖版档案（小红书 `xhsVideo`、其他 `portrait`）。
  默认网格照截图里的 `landscape` 定制：`media | transcript | meta` 三栏并排，`insight` 整行在下；
  原 `landscape` 留给网页、图片等非视频横屏素材。`migrateState` 会给已有带宽高的视频重算 `clip.profile`。
- 帖子编辑器有「口播稿」对照：右侧栏切成 ChatTTS 脚本（`post.voiceScript`），字号存 `settings.layout.voiceSize`；
  `POST /media-desk/voice-script` 用当前成稿让模型按 `[pause: 0.7s] / [uv_break] / [lbreak] / [laugh]` 生成
- 公众号文章（`mp.weixin.qq.com/s/...`）走 `src/wechat.js` 直接解析 `#js_content`：正文按「文字段 + 图片」顺序存进 `clip.article`，配图下载后上传七牛；界面在「原素材」里当文章排
- 图文笔记的原图按 `--cols/--rows` 铺成网格（2 列 × N 行，1 张时单栏 contain），整块铺满素材模块
- 图片 OCR 的文字先 `joinOcrLines` 接回硬换行再渲染，避免变成一条竖窄条
- 稿面宽度 < 720px 时退回上下堆叠（不启用拖拽）
- 素材详情不再有常驻左栏（v2.13.0）：体裁/风格/一键成稿收进稿面顶栏，助手改成点顶栏图标滑出的浮层，不占布局

## 口播音频分段生成（v2.30.0）

本地 ChatTTS 按「段」合成口播音频，每段可单独试听、改字重生成、换一版，最后合成一条 mp3。
**段落是最小单位**——这正是上一版「整篇一条音频、错了只能整篇重跑」的解法。

- **数据**：`post.voiceScript` 从 `{text}` 升级成 `{at, model, seed, sections:[{title, paragraphs:[{id, text, pause, audio}]}], lastExport}`。
  读的时候 `normalizeVoiceScript()` 现场认老的 `{text}`（拆段 + 补 id），**不需要迁移脚本**；`GET /state` 出去的都是结构化版本
- **分段规则**：`## 小节` 开新节，每个非空行先算一段，再按 `[pause]` 切成气口单元、打包成 **≤60 字**（`VOICE_PARA_MAX`）的段。
  为什么不是「一行一段」：实测真实口播稿一行中位数 63 字、最长 165 字，整行当一段点一次要等一两分钟，试错又变贵了。
  打包时**段内的 `[pause]` 写回正文**，交给 worker 合成真静音（原文节奏不能丢）；只有**段尾**那个摘成 `pause` 字段，
  所以改段尾停顿不用重新推理。实测 3002 字的稿子：24 行 → 40 段，中位 40 字、单段约 23 秒
- **缓存**：`voiceHash(text, seed)`；文字或音色变了才失效。同一段再点播放 2ms 返回，不碰模型
- **常驻 worker**：`scripts/tts-worker.py`，stdin/stdout 一行一个 JSON。模型只加载一次（2–20 秒），
  空闲 10 分钟自动退出，插件卸载时 `ctx.effect` 的 dispose 会 kill。
  预处理（`clean` / `parse_chunks` / `split_segments`）是从 Work Buddy 的 `podcast-dm-voice` 抄过来的，
  那套是听感调过的：**别在 JS 里重写**（全角 `？！` 会吞字、数字要转中文、念之前要去引号）
- **换一版**：`voice/reroll` 把 `take + 1` 写进文件名，文字哈希不变但重新采样一次语气。
  ChatTTS 推理本身是随机的，所以「重新生成」换语气是正常的，也没法复现同一版
- **导出**：`ffmpeg -f concat`，段间按 `pause` 补静音，小节末尾多 `VOICE_SECTION_GAP`(0.35s)，最后一段不留；
  音频落到 `resolveExportDir(settings.exportDir)`（默认 `~/Documents/自媒体工作台/`），**不进 `files/`**
- **`/media-desk/files` 必须能返回音频**：`MIME` 表补了 `.mp3 / .wav / .m4a`，否则 `sendFile()` 直接 404「不支持的文件类型」。
  上传用的是另一张表 `UPLOAD_MIME`，别把音频放进去（`handleUpload` 只会判 image/video）
- **后台补齐**：`voice/all` 先把队列算清（立刻返回 `total`）再开跑，`voice/job` 轮询进度；连续失败 3 次就停，不把剩下的都撞一遍
- **缓存清理**：删帖子时 `sweepVoiceFiles()` 顺手清掉没人引用的 `voice_*` 文件
- **设置**在 `settings.voiceAudio = {seed, threads, gap, pythonPath, modelDir}`（原来那个字符串 `settings.voice` 没动，别混）
- 实测（M1 Pro）：**热推理约 2.9 倍实时**——一段 1 行（约 5 秒音频）等 15 秒左右；
  首次点击 +模型加载约 12–15 秒；48 段的整篇首次补齐约 13 分钟。**MPS 走不通**（报 `Passed CPU tensor to MPS op`），别浪费时间
- **播放和生成是两条独立的路**：别在 `playParagraph` 里按「有没有段在生成」拦播放——本地推理只吃 CPU，
  播放只是从 `/media-desk/files` 读文件（实测生成期间取音频 3–8ms）。曾经加过 `if (busyId) return`，结果
  一段在生成，全部播放键都点不动。多段可以同时排队（`busy` 按段记 + `pendingRef` 存同一段的在途 promise，
  重复点只跑一次，worker 自己串行）
- **顺序播放往后预生成 3 段**（`prefetchAhead`）：推理约 2.9 倍实时，一段 8 秒音频要 23 秒生成，
  只预读 1 段必卡；每轮都读 `scriptRef.current` 的最新快照，预生成补上的音频立刻用上
- **编辑器的标签菜单只放真会生效的标签**：`[pause: X.Xs]`（三档预设 + 强调前小停）、`[uv_break]`、`[lbreak]`、`[laugh]`。
  ChatTTS 不认 ElevenLabs 那套 `[excited] [emphasis] [skeptical]`，`parse_chunks` 会直接丢掉——放菜单里等于骗人。
  「强调」在 ChatTTS 里没有对应标签，实际做法是句子前垫一个极短停顿再断句
- 菜单按钮必须 `onMouseDown={preventDefault}`：一 blur，`commitText` 就会提交并关掉编辑器，标签插不进去
- 段尾的 `[pause]` 服务端不认（段尾停顿归 `pause` 字段），所以 `commitText` 会把它摘出来落到字段上，
  用户写在句尾也照样生效
- **双引擎**：`settings.voiceAudio.backend = 'local' | 'qwen'`。云端走阿里云百炼
  `POST {baseUrl}/services/audio/tts/SpeechSynthesizer`（一次一段，返回 24h 有效的 wav 链接再下载），
  输出 24kHz 单声道 wav，跟本地 ChatTTS 完全一致，所以播放/合并/导出零改动。实测一段 2.5 秒的音频 **1.5 秒**出结果
- 云端不认 ChatTTS 的标签：`stripVoiceTags()` 把 `[pause]`/`[uv_break]`/`[lbreak]` 换成逗号、`[laugh]` 和情绪标签直接丢。
  段间停顿仍是元数据，不受影响；只有**段内**气口会退化成标点的自然停顿
- 引擎/模型/音色写进 `audio.variant`，切引擎后老音频标 `swapped`（能播，但「生成全部」会重做）；
  文件名带 `_l`/`_q` 后缀，本地和云端各留一份不互相覆盖。哈希只认文字 + seed，所以改字才算 `stale`
- **`publicSettings` 必须剥掉 `voiceAudio.qwen.apiKey`**：它跟 `image.apiKey` 一样是明文密钥，只回 `hasKey` + 末四位
- **音色选择器（整篇维度）**：`client/qwen-voices.js` 是 88 个音色的静态清单（plus 4 + flash 84，带性别、
  声线特质和官方试听地址）。试听直接播官方 demo，不走我们的 API、不花额度
- **收藏**存在 `settings.voiceAudio.favorites`（id 数组）。前端只传 `voiceAudio.toggleFavorite: id` 做切换，
  不要传整份列表，否则并发保存会互相覆盖。选音色会自动切到 `backend: 'qwen'` 并写入 `qwen.voice`/`model`
- **整篇一次生成**（`voice/whole`）：`joinWholeText()` 把 40 段揉成一篇（段与段直接相接，标签先清掉），
  一次请求合成一条音频，存 `post.voiceScript.whole`，配套 `voice/whole/export` 出 mp3。
  实测你那篇 1479 字：一次请求 **275 秒**音频、2767 计费字符；分段拼接版 **314 秒**——
  多出的 39 秒里 30.6 秒是刻意留的停顿，剩下 8.3 秒是每段自带的头尾空白（**接缝感就来自这 0.2 秒/段**）
- **并发要限流**：5 并发会撞 429。`voice/all` 是串行的所以没事，但外部脚本并发时务必 2 路 + 退避重试
- 单测在 `test/voice.test.js`；`test/server-imports.test.js` 会检查 `host.js` 用了 `voice.js` 的函数有没有 import，
  往 `host.js` 里加调用记得同步 import 列表

## 素材分区：参考 / 片源（v2.31.0）

写稿和剪辑是两条流水线，素材分成两个池，帖子分成两份清单：

- **库**（`item.pools`）：`idea` 进灵感墙、跑转录+拆解；`footage` 进素材页，只存视频不转录。
  两个都能有（知识视频两用）。老数据没这个字段 → 一律当 `idea`，不需要迁移。
- **帖子**（`post.inspirationIds` / `post.footageIds`）：参考给写稿，片源给剪辑，**互不影响**。
  从片源删一条不会动参考——之前两个页签共用 `inspirationIds` 时踩过这个坑（删一个两边都没）。
- 初稿、口播、帖子讨论只读 `inspirationIds`；`referenceItem` 的候选也只挑 `idea` 池。
- 老帖子第一次 GET 时自动把「纯片源」从 `inspirationIds` 挪到 `footageIds`（两用的留在参考）。

> **fork 定制：看板互斥（2026-12-29）**：`boardOf(item)` 给每条内容唯一的看板归属；历史数据里同时在
> `idea` 和 `footage` 的旧「两用」条目按素材归档，不再显示在灵感墙/邮票/灵感日历/侧栏计数里（`isIdea()`
> 已包含这个过滤）。收藏弹窗去掉「两用」选项；素材页/详情页的分区 chip 改成单选；素材页「加片源」默认
> 落到 `footage`；「把已有视频移到素材库」执行移动而不是复制。老帖子里已经引用的两用条目保持原样。

### 视频稿（剪辑执行卡）

- 帖子页顶栏「视频稿」按钮（口播稿旁边），右侧栏变成一整个 textarea，贴 ChatCut 的剪辑卡。
- 原文：`post.videoCard = { raw, at }`（`POST post {action:'update', videoCard:{raw}}`），空内容存 null。
- 解析：`POST /media-desk/video/plan` → `src/video-card.js`，**纯本地、不调模型**：
  - 拆 `[片段 01｜标题]` 和 `- 口播/- 画面/- 字幕音效`
  - 片段按文字对到稿子的字符区间（精确 → 去标点 → 忽略空白的模糊匹配）
  - 按字数估时间（`spokenLength / SPEAK_RATE`），还不是真实配音时长
  - 画面按 `；。①②③` 拆镜头，「念到 X 时」用 `findInVoice` 落位置（转述也能落到大概位置）
  - `《片名》` 去素材库按标题绑，绑不上记 warning
  - 结果存 `post.videoPlan`，面板「解析」页签显示镜头表
- **还没接**：真实配音时长（等 `feat/voice-marks`）、场景级定位、排时间轴、调 ChatCut。
- 卡片格式见 `docs/chatcut-video-plan.md` 的 §5.4。

### 一键出片：镜头表 → ChatCut → mp4

- `src/chatcut.js`：本机 MCP 客户端。spawn `~/Library/Application Support/ChatCut/chatcut-mcp`，
  环境变量必须带 `CHATCUT_MCP_CLIENT=deepseek_harness`，一行一条 JSON-RPC。
  连上先 `tools/list` 校验必需工具（`REQUIRED_TOOLS`），缺了就报版本不支持。
  结果在 `result.content[].text` 里，`payloadOf()` 取第一条能 JSON.parse 的。
- `src/video-build.js`：`buildVideoChatCut()` 依次做 工程 → 配音主轨 → 素材导入 → 画面 → 字幕 → BGM → 导出。
  - 画面**必须** `media:'video'`（否则会连带音轨，和配音抢轨），且**不能**同时带 `muted`（只加画面时没有音轨可调）
  - 同一帧只能有一个画面：按时间顺序排，被挡住的往后挪（`cursorFrame`）
  - 素材时长不够就只用现有长度，不硬撑
  - 字幕按句号/逗号切，每张 ≤18 字，时间按字数分
  - BGM 用 `retarget_audio {matchVideoDuration:true}` 拉长/裁短；避让是 A1 anchor + A2 follower
  - 导出用 `export` 拿 taskId，再 `track_progress action=wait` 轮询到 terminal
- 路由：`video/bind`（把《片名》手动绑到素材）、`video/build`（后台任务）、`video/job`（轮询进度）、
  `video/export`（工程已建好/人在 ChatCut 改过之后重新导出）、`video/open`（把工程窗口带到前台）。
  实测：5:27 的工程重新导出约 51 秒。
  成片会复制进 `files/` 并写 `post.videoRender`，网页里能直接播。
- 主轨用 **wav**（`mergeVoice format:'wav'`）：mp3 按帧对齐会累积漂移，字幕会错位。
  `voiceMarks()` 给出每段在音轨上的毫秒，`buildVideoPlan({marks})` 用它把估算时间换成真实时间。

### 场景绑定（每个镜头从素材的哪一秒开始）

- `src/scenes.js`：`detectSceneCuts`（ffmpeg `select=gt(scene,0.3)` + 解析 `pts_time`）和 `extractFrame`。
  纯本地，不花额度；切点 < 0.5s 的当淡入丢掉。
- 路由 `video/scenes`：下载素材 → 切镜头 → 抽 240px 缩略图到 `files/scene_*.jpg`，
  结果缓存在 `post.videoScenes[itemId]`（7 天）。
- 路由 `video/pick`：`post.videoPicks['<片段号>-<镜头号>'] = 秒`，构建时变成 `sourceIn`。
- UI：镜头行右边一个「场景」小按钮，点开是缩略图条，选一格就记住；「从头」清掉。
- 卡片里同一段后面的镜头没写片名时，继承前面那条（「使用《教父》——A；念到 X 时，B」里的 B 也是教父）。
- 同一段里几个镜头落在同一时刻时，`spreadShots` 把它们摊开，否则成片里会是一串 0.5 秒闪。

### 自动配片：只下名场面切片，不下整片

- 触发：视频稿面板「一键配片并索引」→ `POST video/prepare`（`startVideoPrepare`）。
- 取片（`src/film-fetch.js`）：`searchClipCandidates` 走 YouTube 搜索页的「4 分钟以内」过滤
  （`youtubeSearchUrl(q,'clip')`，`sp=EgIYAQ…`），检索词阶梯 `queryEn → 片名+场景 scene clip → queryZh`；
  够 3 条可用就停，不够才补 4–20 分钟（`sp=EgIYAg…`），最后才不过滤。
- 硬闸 `pickClipSource`：`looksLikeFullSource()` 判成整片的（>20 分钟，或标题带 DVD/中英字幕/完整版
  这类压制特征且 >10 分钟）永远不进下载队列；12 秒以下的卡点短视频也不要。
- 只剩 10–20 分钟长片源时：`probeYoutubeSource()` 读章节（没章节就读简介时间戳），
  `planClipSection()` 按场景词定位那一场，`buildClip({section})` 用
  `yt-dlp --download-sections` 只下这一小段（≤100 秒）。定位不到就报「没有可下的切片」，**绝不整片下载**。
- 切片把 `clip.section = {start,end}` 记在原片时间轴上；`clip.video.dur` 用 ffprobe 量落盘文件
  （只下一段时 yt-dlp 的 `info.duration` 是整条的，不能当素材时长）。
  `src/video-build.js` 的 `originalWindow()` 据此决定重下高清时下哪一段：切片素材按同一切口重下，
  本地 0 秒仍等于素材 0 秒。
- 进度文案会写「名场面切片 225s」或「切片 00:20–01:20」；单测在 `test/film-source.test.js`。

### 成片 review（成片和镜头表左右分栏，点时间跳转）

- 面板宽度从固定 460 改成 `min(64%, 880px, calc(100% - 340px))`：草稿区至少留 340。
- 列宽：左边成片 `clamp(232px, 32%, 330px)`，右边镜头表吃掉剩下的宽度；成片不动，镜头表自己滚。
- 点时间跳转在 `client/seek.js`：`seekVideo` 处理「元数据没到先等、超长贴到结尾前、
  播放器报错不冒泡」，`locate` 算播放头落在第几段第几镜（`onTimeUpdate` 一直跟着）。
- 每段标题（`.md-shot-head`）和每一镜的时间（`.md-shot-time`）都是按钮；没成片时 `disabled`，
  点了只记位置不崩。点完就 `play()`，review 时一下就能看到那段画面。
- 表头三处提示，防止「时间对不上以为剪错了」：
  `时间按字数估`（还没配音，时间按字数估）、`这版成片是改稿前剪的`（`plan.at` 比 `render.at` 新）、
  `N 条素材回退到低清`（构建里用原片/回退的数量）。

### 桌面端（dsh-app://）里媒体拖不动

DSH 桌面把页面跑在 `dsh-app://app/`，除静态资源外的请求都由主进程转发给宿主。
转发出来的响应没有 `content-length`，Chromium 当它是「不定长的流」：
`video.seekable` 只有 `[0,0]`，于是**点时间只能从头播、拖进度条也拖不动**（浏览器里正常）。

修法：宿主每次启动发一把媒体令牌（`src/media-token.js`），`/state` 返回 `media.base` 和
`media.token`；客户端 `mediaSrc()`（`client/media.js`）在非 http(s) 页面里把
`media-desk/files/x.mp4` 换成 `http://127.0.0.1:<port>/media-desk/files/x.mp4?t=<token>`，
直连宿主、绕开转发。带对令牌的 `GET/HEAD /media-desk/files/*` 跳过宿主鉴权（页面跨站带不上
SameSite=Strict 的 cookie），别的接口照旧。浏览器里仍用相对地址，URL 里不会多出令牌。

验证方式（需要桌面壳时才测）：把 `/Applications/DeepSeek Harness.app` 克隆一份、带上
`--remote-debugging-port=<port> --user-data-dir=/tmp/...` 启动（Electron 的
`ELECTRON_RUN_AS_NODE` 要 unset），CDP 连上去后读 `video.seekable` 和点时间后的
`currentTime`；`seekable` 应该是 `[[0, 总时长]]`。

### 页面点击回归

`npm run ui-test` 跑两个页面，都用本机 CDP（默认 9222），需要先有带调试端口的 Chrome
（见 `browser-cdp` skill）；没有就跳过，不挡 `npm test`：

- `test/ui/harness.html`：参考/片源增删互不影响。
- `test/ui/harness-video.html`：成片和镜头表并排、点时间真的跳（断言 `video.currentTime`）、
  播放头高亮；成片用 `ffmpeg` 生成的 14 秒测试图 `out/sample.webm`（带时间码，截图能看出跳了几秒）。
- `test/ui/harness-home.html`：灵感墙在「相关」视图下拖卡片要真的动、松手不弹回去、镜头不被重新构图、Esc 收起。
  这条是补真机上的坑：相关模式把卡片钉在那一圈里，`posOf` 不看用户拖过的位置，拖完就弹回原处；
  另外构图 effect 依赖 `relatedSpots`，items 每变一次（剪藏进度、别的卡片改动）就把镜头拽回去。
- `test/ui/harness-ideas.html`：灵感墙筛选，素材看板条目（含旧「两用」数据）不进灵感墙，侧栏计数同步。
- `test/ui/harness-studio.html`：灵感详情的紧凑标题条、右侧标签、窄屏换行和已成稿主视觉回归。
- 分享弹窗另见 `test/ui/share-test.mjs`，同样挂 `harness-studio.html`（`fake-desk.shareItem` 是假数据）。

## Antigravity 成果自动导入（2026-12-14，2026-12-15 改为自动）

导出给 Antigravity 的 Prompt 现在同时要求两份 Markdown：`初稿-Antigravity.md`（视频稿）和
`视频口播分镜脚本-Antigravity.md`（口播稿 / 视频镜头分镜稿）。Prompt 里明确写出两份文件的对应关系，
并在末尾带一段 `<!-- media-desk-deliverables {"draft":"…","storyboard":"…"} -->` 清单；
写完后点「导入 AntiGravity 成果」直接按指引文件和导出目录自动识别，不再让用户选文件：

- 导出任务写进 `post.agHandoff = { dir, promptPath, backgroundPath, draftPath, storyboardPath, at }`；
  导入时同时看 `agHandoff.dir` 和当前标题对应的目录，标题被导入改掉后仍能列出同一批文件
- `GET draft/import-files?id=...`：递归列导出目录里的 `.md`（跳过 `素材背景.md`、`Antigravity-初稿任务.md`），
  每个文件标出 `hasScript` / `hasStoryboard` / `kind`（`script`、`storyboard`、`both`）
- `POST draft/import`：`target: auto` 为主流程。`readAgGuide()` 读指引文件里的清单，
  `pickAutoImportFiles()` 先认清单里的文件名，找不到再按文件名和内容识别；
  视频稿从 `初稿-Antigravity.md` 取，口播稿写入 `post.videoCard.raw`；
  `target: draft | storyboard | both` 仍保留作为自动失败后的手动兜底，支持导出目录路径或浏览器上传的 `text`
- 自动导入会原子写回两份结果；只找到其中一份时只导入那一份并给出提示；导入分镜会自动重新解析镜头表
- 视频稿（`src/ag-import.js` 的 `parseVideoScriptMarkdown`）：分镜稿取每段「口播正文」拼成纯文本；
  初稿去掉 H1、`引用清单` 和 `（素材 1 · 原文）` 这类标注；写入 `post.draft` 和 `post.title`，
  同时清掉旧稿上的 citations / aiMarks / annotations / threads / chat
- 视频镜头分镜稿：原文写进 `post.videoCard.raw`（`origin: 'antigravity'`）后马上 `buildPostVideoPlan`。
  `src/video-card.js` 的 `parseCard` 兼容 Antigravity 的 `### 第 N 段 · 标题` +
  `- **口播正文**：` + `- **画面拆分建议**：` 写法，解析成段落和镜头；旧标准剪辑卡照旧
- 界面：参考页导出按钮下的「导入 AntiGravity 成果」点一下自动完成识别与导入；只有自动失败时才展开
  「手动选择 Markdown（备用）」面板，可重新检测列表或从本机选文件
- 分镜稿导入后自动打开「视频稿」面板；视频稿导入后正文和标题立即更新
- 单测在 `test/ag-import.test.js`；界面点击回归在 `test/ui/click-test.mjs` 尾部

## Antigravity 视觉产物同步修复（2026-12-15）

真机同步清单里出现两个会让「同步产物」看起来没反应的问题：

- 分镜稿正文用的是 `**出镜与画面安排**` / `**出镜与穿插彩蛋分镜（重点！）**`，
  旧解析只认 `**画面拆分建议**`，导致大多段落没有画面、0 镜、也没有资产位；
  `markdownFieldKey()` 现在把「出镜 / 画面 / 分镜 / 镜头」都认作画面栏，`---` 分割线不再混进镜头
- 视觉导演按段落 key（`s1-…`）把资产写在 `visualAssets` 里，旧 plan 只认 `段号-镜号`。
  `buildVideoPlan` 现在把 `visualAssets[segment.visualKey]` 当成整段视觉卡：
  synth 成一镜（`segmentWide: true`）盖住整段，UI 标「整段视觉」并显示缩略图/资产徽标；
  清掉这份资产后自动回到原卡片的分镜；`groupSegments` 与任务包也识别整段资产，不再重复算待生成
- 「同步产物」按钮补了反馈 toast；实际重新解析仍走 `video/plan`，所以先刷新页面再点一次，旧 plan 会被重建
- 视觉资产的「预览」按钮：静帧/静图看大图，SVG/HTML 动效在 sandbox iframe 里播放，mp4 用 video；
  弹窗支持前后切换、Esc/点遮罩关闭、打开原文件；`test/ui/click-test.mjs` 覆盖静帧和动效两种弹窗
- **iframe 黑屏坑**：动效 HTML 自己把 `?t=<秒数>` 当「定格渲染」参数，而桌面端媒体令牌正好也叫 `t`；
  直接把 `mediaSrc()` 塞给 iframe 会变成第 0 秒定格（黑）。预览 iframe 改用 `mediaFrameSrc()` /
  `mediaFrameUrl()` 把令牌挪到 `mt`，`media-token.js` 的媒体文件准入同时接受 `t` 或 `mt`
- 单测：`test/video-card.test.js`（标签/分割线/段落级资产），`test/ag-visual-assets.test.js`（段落 key 同步）

## 初稿模型：Gemini 优先 + 最高思考档（2026-12-14）

「生成初稿」不再固定用助手模型，而是按下面顺序挑一条：

1. `settings.draft.provider/model` 点名的模型（模型选择器里「初稿模型」写的就是它）
2. Harness 里已接入的 Gemini 里最强的一档（`src/ai.js` 的 `pickGeminiDraftModel`：
   `gemini-4-neon > argon > carbon > hydrogen > 3.1-pro > …`，生图/嵌入/语音变体排除）
3. 本机 Gemini App 自带的 `agy` CLI（`src/agy.js`，要先在终端 `agy login` 一次）
4. 助手默认模型兜底；这次到底用了哪个模型会写进 `post.draftSources` 并显示在界面上

- 思考档固定请求 `max`。Gemini 没有 max 这一档，`pickEffort()` 会收敛到模型支持的最高档
  （Gemini 4 Neon/Hydrogen 是 `xhigh`，3.1 Pro 是 `high`），不会因为档位不支持就报错
- **初稿给的是全文，不是摘要**：`digestOf` 的截断上限可传（`limits`），初稿路径用
  `{body: 8000, clip: 30000, ocr: 16000, segment: 600}`、逐字稿最多 400 段；文章正文只在
  `clip.article.blocks` 里时也能读到。实测 4 条参考的提示词从 20.9k 涨到 40k 字符，
  公众号正文 8960 字、图片文字 3430 字都完整进去了
- 拆解（insight）也放大：core 800、观点 10 条（point 240 + why 400）、知识点 12、选题 10；
  `viewpoints[].why` 就是「为什么这个观点/帖子吸引人」，写作时要沿用这个钩子
- 初稿 JSON：输出预算从 3200 提到 12000（思考把预算吃光，就是 12-14 那次「模型没有返回 JSON」的主因）；
  `extractJson` 失败会先用 `draftRepairPrompt()` 把已经写出的正文整理成 JSON，仍失败才重试原题一次
- `agy` 这条：`--print=<prompt> --output-format json --effort max --json-schema <初稿结构>`，
  schema 由 `draftJsonSchema()` 生成，模型被强制按初稿形状回话；用 `agy login --status` 判断登录
- 坑：Google 按账号地区拦 Antigravity，本机实测登录报
  `Your current account is not eligible for Antigravity, because it is not currently available in your location`；
  国内账号这条多半走不通，主路还是第 1、2 条的 Harness 路由（Google 提供方 + API Key / 中转）
- 设置：`settings.draft = {backend: 'auto'|'harness'|'local'|'gemini', provider, model, localModel, effort: 'max', gemini: {baseUrl, model, apiKey}}`
- 单测在 `test/draft-gemini.test.js`（挑模型、思考档收敛、JSON 修复、agy 参数与信封解析、两条兜底）

### 直连 Gemini API（AI Studio Key，2026-12-14 补）

Harness 里没有 Google 路由时，插件自己直连 `generativelanguage.googleapis.com`（`src/gemini.js`）：

- `settings.draft.gemini = {baseUrl, model, apiKey}`；`apiKey` 存 600 权限的 settings.json，`publicSettings`
  只回 `hasKey` + 末四位；`model` 空表示按可用性自动换档
- 换档顺序：`gemini-4-neon > gemini-3.1-pro-preview > gemini-pro-latest > gemini-3.8-flash > gemini-4-hydrogen > …`，
  遇到 429/404/503 换下一档，失败过的模型 10 分钟内排到末尾；每个模型单独 90 秒上限，过载的档不会拖死整次生成
- 思考档直接发 `thinkingConfig.thinkingLevel: "max"`（Gemini 3.8 Flash 实测收这个值）；某个模型回 400 说
  thinking level 不支持时，自动退 `high` 再试同一个模型一次
- 请求体固定 `responseMimeType: "application/json"`；正文在 `candidates[0].content.parts[].text`，
  `thoughtSignature` 块要跳过
- **免费额度的坑**：`generate_content_free_tier_requests` 对 Pro 档 `limit: 0`，所以 `gemini-4-neon` /
  `gemini-3.1-pro-preview` 会 429；能用的最强档是 `gemini-4-hydrogen`（经常过载，慢到 2–3 分钟）和
  `gemini-3.8-flash`（30–60 秒）。要真用 Pro 得在 AI Studio 给项目开通结算
- 单测在 `test/gemini.test.js`（换档、思考档退 high、单模型超时、错误翻译）

## DSH 0.3 的路由准入（2026-12-14 踩过）

DSH 0.3.0-rc.1 起 `webServer.register` **默认要求登录准入**，并且 Connection 删掉了
`requestRejection`。插件原来「路由自己不鉴权、由 `connection.requestRejection` 兜」的写法
在新宿主上会直接返回「未授权」：接口返回 403，桌面端页面一片空白。

- 路由注册显式给 `auth: mediaRouteAuth`：带媒体令牌的 GET/HEAD 文件请求 `anonymous`
  （桌面端页面跨站取 `<video>`/`<img>` 带不上宿主 cookie），其余 `required`。
- handler 里保留 `requestRejection(ctx, req, url)` 做兼容：老宿主（没有路由准入）仍问
  `connection.requestRejection`；新宿主发现这个 API 不存在就放行（准入已经在路由层做完）。
- `engines.dsh` 放宽到 `>=0.2.1-rc.5 <0.4.0`。
- 单测：`test/host.test.js` 的「路由准入」「requestRejection 兼容两代宿主」两个用例。

## 构建与装到本地 DSH

```bash
npm ci
npm run build          # 产出 dist/client.js（已 gitignore，安装前必须跑）
```

安装（把 profile 名换成本机的）：

```bash
dsh plugin --profile desktop add /path/to/dsh-media-desk
```

或在 DSH 「插件」→「添加插件」填仓库绝对路径，也可以用 `plugin_manager` 的 `install_bundle`。
装完要确认插件行是 enabled、`application: applied`，然后刷新页面验证界面。

**版本**：自己不发布 npm，需要固定安装时 `npm pack` 出 tgz，按 `file:/path/to/xxx.tgz` 安装。

**安装方式是 `link:`**：profile 的 `dependencies` 记成
`"dsh-media-desk": "link:/…/dsh-media-desk"`，`node_modules/dsh-media-desk` 是指向仓库的符号链接，
所以改仓库就是改插件本体，不用重装：

| 改了什么 | 生效方式 |
| --- | --- |
| `src/*.js`（宿主） | 重跑一次 `install_bundle`（或重启应用）让插件重新加载 |
| `client/**` | `npm run build` 重新产出 `dist/client.js`，刷新页面 |
| `package.json` / `cordis.patch.yml` | 重跑 `install_bundle` 让 profile 重新解析 |

装了 link 之后别再 `install_bundle dsh-media-desk@2.7.2`——那会把 link 换回 npm 包。

## 电影引用强制走 YouTube 正片切片（2026-12-15）

之前的目标帖第 4 段提到《奥德赛》，分镜写成了「电影素材 或 电影感 AI 宽银幕静帧」，Antigravity 给了图，本地 YouTube 搜片根本没启动。现在把这条链路钉死：

- `src/antigravity.js` 的分镜 Prompt 和 `src/film-fetch.js` 的剪辑卡 Prompt 都写死：出现任何电影/影视作品，必须是《片名_桥段》电影切片 + `filmSpecs`，禁止 `[生图]` / 「电影感静帧」替代；优先正片具体桥段，不用预告片、花絮、解说或混剪冒充。
- Antigravity 视觉导演 skill 新增「第二步（第一优先）：电影/影视作品裁定」。它先通读视频稿和全部段落，按主题/审美选定具体影视版本、年份、桥段和搜索词，用 `desk_bridge.py film --segment-key ...` 写回 `filmSpecs`；只有电影裁定完成后才处理非电影的生图/动效。`desk_bridge.py inspect` 会返回 `videoDraft`、`storyboard`、`filmReferenceCandidates`、`existingFilmSpecs` 和段落 key。
- `buildHandoffPayload`（v3）附 `videoDraft`、`filmReferenceCandidates`、`existingFilmSpecs`；`normalizeFilmSpecs` 保留 `segmentKey` / `film` / `year` / `reason` / `source`。
- `buildVideoPlan({filmSpecs})`：某个段落被 Antigravity 指定了 `segmentKey` 后合成整段电影切片，直接压过同段的旧 `visualAssets` 生图/动效；素材库里没有该片时保留「缺片源」警告，等搜片下载。
- 清单同步：`readPendingAgManifests` 把 `filmSpecs` 带回，丢掉同一段的旧图；`applyAgPatches` 合并时同段/同 alias 重判会替换旧决定，不会留两个互相打架的电影版本。`video/prepare` 仍负责 YouTube 搜索、下载、视觉索引、匹配入点。
- UI：整段电影卡片显示「整段电影」+ 具体版本；镜头表里的行内静帧与场景缩略图改用同源相对地址（`mediaPreviewSrc`），桌面 `dsh-app://` 下不再 403 裂图。
- 顺手修了 E2E 时暴露的两个坑：`voiceMarks` 只在整篇配音都有可用的当前版本音频时参与时间轴重排，半截/过期配音退回字数估算；Antigravity 分镜末尾的「开拍与素材准备速查清单」不再黏到最后一个段落。
- 测试：`test/ag-film-direction.test.js` 覆盖字段、整段压过旧图、handoff 提示、清单同步、重判替换；`test/voice.test.js` 覆盖配音不完整/过期不重排时间。整套 `npm test` 408 项全绿。

目标帖 `po_mxmwlpi33xg` 的实测：Antigravity 先选了 2026 诺兰版预告片；把「本地搜索只命中再上传预告片、官方预告抽查没有佩涅罗珀守家正片桥段」反馈给它后，它改判为 1997 版，写入 `奥德赛_佩涅罗珀守家二十年`（`The Odyssey (1997)`，query 命中 172 秒正片场景）。工作台随后真的从 URL `https://www.youtube.com/watch?v=N1WIHMW2wl8` 下载、入库、做 18 场视觉索引，匹配段 4 到 42.4 秒佩涅罗珀镜头；界面显示「整段电影」和场景缩略图。

Antigravity 侧的对应修改在本机 `~/.gemini/config/skills/media-desk-visual-director/`（不在仓库内）：`SKILL.md` 增加电影/影视裁定前置步骤和「不用预告片/花絮冒充正片桥段」规则；`scripts/desk_bridge.py` 新增 `film --segment-key ... --alias ... --film ... --scene ... --query-en ...` 子命令，inspect 输出增加 `videoDraft` / `storyboard` / `filmReferenceCandidates` / `existingFilmSpecs` / `segments`。换机器时要一起带走这两个文件。

## ChatCut 出片：旧配音与 MG 字体（2026-12-15 续）

同一帖导出又踩了两个坑：

- **旧配音被硬拉成整条音轨**：帖子的 `voiceScript` 还是 12/14 的旧稿，只有 2 段有音频（合成 18.23 秒），而新视频计划 4 分半。`buildVideoChatCut` 在没有时间表时拿 `plan.totalMs` 给音轨请求 8048 帧，ChatCut 报 `source range exceeds asset ... 18.233s asset fits at most 547 frames`。修复：
  - `voiceBuildReadiness()` 在出片前强制检查口播稿对得上当前正文、每段都有当前音频、时长覆盖计划；不满足时本地明确报错（去「口播稿」重新生成整篇），不再让 ChatCut 报难懂的范围错误。
  - `voiceTrackFrames()` 优先按真实 `marks`，其次按合并音频实际时长，绝不再用计划时长把短音频拉长。
  - `startVideoBuild` 成功后把按真实配音重排过的 `videoPlan` 一起存回，界面时间轴和成片对得上。
  - 本机实际用原配置的 Qwen 音色把当前 8 段/28 段口播全部生成完（288.6 秒）；旧 `voiceScript` 备份在 `~/.dsh/media-desk/backups/voiceScript-po_mxmwlpi33xg-20261215T101458.json`。
- **MG 字体让 ChatCut 静默跳过 5 段动效**：`push_asset` 对 `"SF Mono"` 报 `MOTION_GRAPHIC_FONT_UNAVAILABLE`（不在本机/Google Fonts 目录），旧代码 catch 后继续出片，成片会缺 5 段动画。修复：
  - 现有 5 个动效 HTML 的字体栈改成 ChatCut/Google Fonts 的 `"Noto Sans SC"` + `"JetBrains Mono"`（备份在 `backups/motion-fonts-20261215/`）。
  - `push_asset` 给 MG 声明 `type:"font"` properties，避免无头导出时字体悄悄回退；MG 的 `duration` 覆盖整段塞满时长。
  - `ChatCutClient` 失败解析会读取 `results[].error`，不再只剩「ChatCut 调用失败：push_asset」；Antigravity 视觉导演 SKILL 增加字体硬规则。
- 测试新增：`voiceBuildReadiness`、`voiceTrackFrames`、`chatcutFailureMessage`、`motionFontProperties`。`npm test` **413** 项全绿。
- 目标帖 E2E 出片成功：**1080×1920 / 30fps / 288.6s / H.264+AAC / 206MB / 18 镜 / 108 字幕**，5 段 MG + 2 张生图 + 《奥德赛 (1997)》电影段全部入片；`videoPlan.timing = voice`，片段 4 入点仍为 0:42。

## 审片反馈 → Antigravity 返工 → 字幕规范（2026-12-15 续）

成片做出来之后，用户审片意见原本只能口头传，handoff 里没有审片入口。现在补成闭环：

- 成片播放器下方新增「审片反馈」：保存到 `post.videoReview`（意见、审片时对应的成片版本、发送时间）。点「保存并发回 Antigravity 修订」会先保存意见，再打包发回。
- `video/handoff` 在存在审片反馈时，用 ffmpeg 从当前成片抽**逐段成片样张**：动效段取 4 个时间点（能看到有没有 6 秒后停住），生图/电影段取中点；文件写 `media-desk/files/review_*.jpg`。handoff 升到 v4，带 `reviewFeedback`、`reviewFrames`（inspect 里会给 `fileAbs`）、`captionSpecRequired` 和当前 `captionSpec`。`desk_bridge.py inspect` 新增 `reviewFeedback` / `reviewFrames` / `captionSpec` / `render`。
- 新增字幕审美契约 `captionSpec`（`style` + `layout` + `safeArea`）：Antigravity 用 `desk_bridge.py caption --post ... --font-family ... --left ... --safe-top ...` 回传；host 同步进 `post.captionSpec`；`buildVideoChatCut` 用 `captionStyleArgs()` / `captionLayoutArgs()` 调 ChatCut `set_track_style` / `update_track`。审片已发出但新 `captionSpec` 还没回来时，`video/build` 会在本地拦住并提示；UI 显示「等待回传」。
- 全局 handoff 始终要求回传 `captionSpec`；`Antigravity` skill 增加审片返工优先步骤和全片审美铁律：9:16 一屏一主体、不得多列并排；动效时长必须覆盖当前段落并持续在动；素材避开 `captionSpec.safeArea`；字幕样式/位置由 Antigravity 定，插件只执行。
- 测试：`test/caption-review.test.js` 覆盖 captionSpec 规范化→ChatCut 参数、审片样张时间点、handoff 审片字段、字幕规范同步与待回传拦截；`npm test` **418** 项全绿。

### 本轮实测（2026-12-15 晚）

用户在成片下写了三条审片意见并点「保存并发回 Antigravity 修订」：工作台保存 `videoReview`、抽出 **23 张逐段成片样张**（动效段每段 4 帧、生图/电影每段 1 帧），handoff v4 带上 `reviewFeedback` / `reviewFrames` / `captionSpecRequired=true`。`video/build` 在 captionSpec 未回传时被本地拦住，符合预期。

Antigravity 视觉导演会话读取 `reviewFrames` 并用 `read_file` 看完，重写了 5 段动效（内部时长改为 25.5 / 38.8 / 33.7 / 35.9 / 41.5 秒，一屏一主体，整段持续运动），并回传 `captionSpec`：Noto Sans SC 44px / weight 600 / 4px 深黑描边 / layout `{left:72,top:1540,width:936,height:110}` / safeArea y `1440–1740`。同步后重新出片：**1080×1920 / 30fps / 288.6 秒 / 18 镜 / 108 字幕**，ChatCut 读回的字幕样式与位置和 captionSpec 一致，5 段动效全部入片，安全区内无关键素材被字幕遮挡。

顺带修掉实测暴露的一个同期 bug：`applyAgPatches` 以前只要 manifest 更新就重建 `videoPlan`，哪怕只改了 captionSpec，也会把按真实配音排好的时间轴打回“字数估算”，界面误报“成片是改稿前剪的”。现在只有视觉资产或电影裁定变化才重排，并把 `voiceMarks(post.voiceScript)` 带进重排；单测覆盖。`npm test` **420** 项全绿。

目标帖最终成片在 ChatCut 自动项目 `70cd396e-1a08-4f60-ba4b-cc7589c5d0de`，工作台 `videoRender` 指向它；导出文件复制在 `media-desk/files/cut_wlpi33xg.mp4`。

### 审片回执：Antigravity 修改说明也能一键导回（2026-12-15 晚续）

审片返工完成后，Antigravity 现在用 `desk_bridge.py reply --post <postId> --notes "..."` 把修改说明写进 manifest 的 `reviewReply`（哪些段替换、每段改了什么、captionSpec 怎么定、哪些保留）。`readPendingAgManifests` / `applyAgPatches` 会把它同步进 `post.videoReview.reply`；审片区新增「Antigravity 修改说明」区块，并在发出审片后出现「导入 Antigravity 修改」按钮——点它走既有 `loadDesk + parse`，一次把视觉资产、captionSpec 和文字说明都导回工作台。Antigravity Skill 的审片返工步骤已把 `reply` 写成必做项。

同时修掉一审片回执就会复发的误报：manifest 每次都会带全量 `visualAssets`，以前 `applyAgPatches` 看到资产对象非空就重排 `videoPlan`，导致只回传修改说明/captionSpec 也会把配音时间表重建、界面误报「改稿前剪的」。现在比较同步前后的视觉状态，只有资产/段落视觉/电影裁定真的变了才重排；`buildPostVideoPlan` 也用 `sameVideoPlan`（只看内容不看 `at`），重复解析不会刷新计划时间。`npm test` **422** 项全绿。

本次实际回写：Antigravity 的修改说明已把最终有效的 captionSpec（weight 600、`#0A0C12` 描边、top 1540、safe 1440–1740）和 5 段动效、第 6 段书桌图更新写清；目标帖 `videoReview.reply` 已落库。

### 视频回填与分章节审片（2026-12-15 晚）

- **成片播放器空白（结果没回填）**：桌面页跑在 `dsh-app://`，主播放器原来用宿主绝对地址 + 媒体令牌；DSH 的来源策略对 dsh-app→宿主 http 的跨源请求直接 403（连令牌也挡），所以剪辑完成后数据库里已有 `videoRender`，左侧却一直是空播放器。现在 `usePlayableVideo` 只在 `dsh-app:` 页面把同源 `media-desk/files/...` 整份 fetch 成 Blob 再播放（Blob URL 可任意拖动，也不受转发层裁掉 content-length 影响）；浏览器仍走普通相对地址。构建/重新导出后 `render.at` 变化会自动重新获取；加载中/失败有明确提示和重试。
- **右侧审片区瘦身**：右栏顶部只显示所选章节的标题、时间范围和一个小播放器预览；下面只列章节标题和时间。`改这一段` 才展开视觉提示词、镜头细节和定向审片输入，素材绑定也收进可展开的「素材引用」。主播放器的播放头仍用 `is-on` 标出，选中的审片章节用 `is-picked` 标记，不再跟着播放头切换审片目标。
- **定向审片（省 token）**：展开某一段可填「只改这一段」审片意见；`post.segmentReviews[segKey]` 保存反馈，发送时只打包这一段 + 本段成片样张（动效 4 张/生图或电影 1 张）+ 这一段对应的 visualNeeds，`captionSpecRequired=false`，不重做全片。Antigravity 的 `reply --segment-key` 回执同步到该段的 `reply`；全片审片仍是另外的 `videoReview` + 23 张样张。
- 实测：成片 Blob 加载后、章节预览和主播放器都能播；从 UI 给第 1 段发出定向审片后，数据库里是 `s1-…` 单段记录，handoff 只有 1 段、4 张样张。`npm test` **425** 项通过，UI 套件全过。Antigravity Skill / bridge 已同步支持 `scope=segment`、`reply --segment-key`，并在定向返工时不再要求重交 captionSpec。
