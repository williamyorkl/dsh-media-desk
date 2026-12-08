# 本地补丁

这个 fork 在 [woniuniuniu/dsh-media-desk](https://github.com/woniuniuniu/dsh-media-desk) 的基础上修了几个用起来会踩到的问题。
改动都收在 `patches/` 里，上游发布新版本后可以重新套用，不必重新改一遍代码。

## 补丁清单

### 0001-chat-json-tolerance.patch — 对话里的 JSON 解析

**现象**：在「成稿」页让助手改稿（例如「这段要挂上大众时间坐标」），气泡里直接显示一长串
`{"reply":"…","revise":{"edits":[…]}}` 原文。

**原因**：改稿时插件要求模型返回 `find`/`replace` 精确替换，模型有时把整段原文抄进 `find`。
中文字符多，输出容易撞上 token 上限，JSON 被截断；`extractJson()` 解析失败后，兜底分支
把模型原文整段当回复显示。

**改动**：

| 文件 | 内容 |
| --- | --- |
| `src/ai.js` | `extractJson()` 失败时沿着最后的逗号/括号回溯截断点，补全没闭合的字符串和括号再解析；字符串里的括号不参与配对 |
| `src/ai.js` | 对话提示词要求 `edits.find` 只给能唯一定位的最短片段，`replace` 只给替换后的那一小段，整篇都变才用 `article` |
| `src/host.js` | 解析真失败时先从半截 JSON 里抠 `reply`；抠不出来才提示「模型这次没按格式回话」，不再展示 JSON 原文 |
| `test/chat-json.test.js` | 覆盖代码块、前后说明文字、三种截断位置、字符串内括号 |

**边界**：如果 JSON 在 `revise` 写到一半就断了，修复后只能救回 `reply`，正文不会变，
那一次不会有「改了脚本」的回执——这是信息本身丢了，不是解析问题。

## 怎么用

套用（工作区要干净）：

```bash
scripts/apply-patches.sh          # 套用
scripts/apply-patches.sh check    # 只检查能不能套上
scripts/apply-patches.sh revert   # 反向撤销
```

套完跑测试：

```bash
npm ci && npm test
```

## 上游更新后

```bash
git fetch upstream
git merge upstream/main            # 或先把改动落到新分支上
scripts/apply-patches.sh check     # 先看还能不能套
scripts/apply-patches.sh           # 套上
npm test
```

如果某个补丁套不上，说明上游改到了同一段代码：`git apply` 的报错会指出文件和行号，
按新代码手工合并后重新生成补丁（`git diff <上游基准> -- <文件> > patches/0001-….patch`）。

## 装到本地 DeepSeek Harness

这份 fork 的 `src/` 是纯 ESM，没有构建步骤，装法和原包一样：

```bash
dsh plugin --profile <你的 profile> add <本仓库路径或打包后的 tgz>
```

或者在 Harness 的「插件」→「添加插件」里填本仓库地址。装之前 `npm run build` 会重新生成
`dist/client.js`（对话气泡的渲染在客户端，但本次补丁只动了宿主侧 `src/`，不改客户端）。
