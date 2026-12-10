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
- 帖子编辑器有「口播稿」对照：右侧栏切成 ChatTTS 脚本（`post.voiceScript`），字号存 `settings.layout.voiceSize`；
  `POST /media-desk/voice-script` 用当前成稿让模型按 `[pause: 0.7s] / [uv_break] / [lbreak] / [laugh]` 生成
- 公众号文章（`mp.weixin.qq.com/s/...`）走 `src/wechat.js` 直接解析 `#js_content`：正文按「文字段 + 图片」顺序存进 `clip.article`，配图下载后上传七牛；界面在「原素材」里当文章排
- 图文笔记的原图按 `--cols/--rows` 铺成网格（2 列 × N 行，1 张时单栏 contain），整块铺满素材模块
- 图片 OCR 的文字先 `joinOcrLines` 接回硬换行再渲染，避免变成一条竖窄条
- 稿面宽度 < 720px 时退回上下堆叠（不启用拖拽）
- 素材详情不再有常驻左栏（v2.13.0）：体裁/风格/一键成稿收进稿面顶栏，助手改成点顶栏图标滑出的浮层，不占布局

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
