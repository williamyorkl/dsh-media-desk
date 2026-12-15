// 把一篇帖子的初稿任务打包给本机 Antigravity：生成一份可以直接粘贴的 Prompt，
// 以及 Prompt 里引用的背景材料（素材内容 + 为什么吸引人 + 可拓展的点），一起写进这篇的文件夹。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const AG_BACKGROUND_FILE = '素材背景.md'
export const AG_PROMPT_FILE = 'Antigravity-初稿任务.md'
export const AG_DRAFT_FILE = '初稿-Antigravity.md'
export const AG_STORYBOARD_FILE = '视频口播分镜脚本-Antigravity.md'

/** 文件夹名：和导出成稿用同一套清洗规则，去掉不能当文件名的字符。 */
export function folderNameOf(title) {
  const clean = String(title ?? '')
    .replace(/[\\/:*?"<>|\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
  return clean || '未命名'
}

/** 这篇帖子的文件夹（跟着导出目录走，和成稿/音频放一起）。 */
export function postFolderOf(exportDir, title) {
  return join(exportDir, folderNameOf(title))
}

/** 秒数 -> mm:ss（超过一小时带小时）。 */
function stamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const two = value => String(value).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`
}

/** 一条素材在背景文档里的章节：内容、为什么吸引人、可拓展的点。 */
export function materialSection(material, index) {
  const lines = [`## 素材 ${index} · 《${material.title || '未命名素材'}》`]
  const meta = [material.platform, material.kind, material.tags?.length ? material.tags.join(' / ') : ''].filter(Boolean)
  if (meta.length) lines.push(`- 来源：${meta.join(' · ')}`)
  if (material.body) lines.push('', '### 作者自己写的原话', material.body)
  if (material.clipText) lines.push('', '### 原文内容', material.clipText)
  if (material.ocr) lines.push('', '### 图片里的文字', material.ocr)
  if (material.segments?.length) {
    lines.push('', '### 逐字稿')
    for (const seg of material.segments) {
      lines.push(seg.start === null || seg.start === undefined ? seg.text : `[${stamp(seg.start)}] ${seg.text}`)
    }
  }
  const insight = material.insight
  if (insight) {
    lines.push('', '### 为什么这条素材吸引人')
    if (insight.core) lines.push(`- 核心结论：${insight.core}`)
    for (const row of insight.viewpoints ?? []) {
      lines.push(`- 观点：${row.point}`)
      if (row.why) lines.push(`  - 为什么吸引人：${row.why}`)
    }
    if (insight.knowledge?.length) {
      lines.push('', '### 可以往下拓展的知识点')
      for (const row of insight.knowledge) lines.push(`- ${row.title}${row.detail ? `：${row.detail}` : ''}`)
    }
    if (insight.ideas?.length) {
      lines.push('', '### 可以做的选题')
      for (const row of insight.ideas) lines.push(`- ${row.title}${row.hook ? `：${row.hook}` : ''}`)
    }
  }
  return lines.join('\n')
}

/**
 * 组装背景材料的 Markdown。
 * @param {{post: object, materials: object[], channelContext?: string, now?: Date}} request - 帖子、素材和频道上下文。
 * @returns {string} 背景文档。
 */
export function buildBackgroundMarkdown({ post, materials, channelContext = '', now = new Date() }) {
  const lines = [
    `# 素材背景 · 《${post?.title || '未命名帖子'}》`,
    '',
    `- 生成时间：${now.toISOString()}`,
    `- 参考素材：${materials.length} 条`,
    '- 这份文档给 Antigravity 写初稿用：每条素材都包含「内容」「为什么吸引人」「可拓展的点」三部分。',
  ]
  if (channelContext) lines.push('', '## 频道人设与写作规则', '', channelContext)
  lines.push('', '---', '')
  materials.forEach((material, index) => {
    lines.push(materialSection(material, index + 1), '', '---', '')
  })
  return `${lines.join('\n').trim()}\n`
}

/**
 * 组装给 Antigravity 的 Prompt：告诉它去哪读背景、怎么读、怎么交付。
 * @param {{post: object, backgroundPath: string, draftPath: string, storyboardPath?: string, count: number}} request - 帖子、绝对路径、素材条数。
 * @returns {string} Prompt 文本。
 */
export function buildAntigravityPrompt({ post, backgroundPath, draftPath, storyboardPath = '', count }) {
  const title = post?.title || '未命名帖子'
  const deliverables = { draft: AG_DRAFT_FILE, ...(storyboardPath ? { storyboard: AG_STORYBOARD_FILE } : {}) }
  const mapping = storyboardPath
    ? `> 工作台会自动导入下面两个文件，文件名请保持不变：**视频稿** = \`${AG_DRAFT_FILE}\`，**口播稿** = \`${AG_STORYBOARD_FILE}\`。`
    : `> 工作台会自动导入下面这个文件，文件名请保持不变：**视频稿** = \`${AG_DRAFT_FILE}\`。`
  return `# 交给 Antigravity：替《${title}》写一版初稿

你是我的中文内容编辑与导演编剧。先把这份背景材料完整读一遍（用文件读取能力打开它，不要只看文件名）：

- 背景材料：\`${backgroundPath}\`

这份材料里有 ${count} 条参考素材，每条都分三块：

1. **内容**：正文 / 文章全文 / 图片里的文字 / 逐字稿（逐字稿带 \`[mm:ss]\` 时间戳）；
2. **为什么这条素材吸引人**：核心结论 + 观点 + 「人性 / 文化 / 认知上的钩子」；
3. **可以往下拓展的点**：知识点 + 可以新做的选题。

## 写法

- 800–1200 字，口语化演讲稿风格，一段一个意思；不要小标题、不要列表符号；
- 先读完再动笔：用素材的核心结论定全篇中心，用「为什么吸引人」里的钩子开场，用知识点和选题往下拓展；
- 引用素材原话时用「」标出，并在括号里注明来源（例如：素材 1 · 00:23–00:31）；不要整段照搬；
- 不编造背景里没有的事实、数字、人名；可以组织、衔接、下判断。

## 交付

${mapping}

- **视频稿**写到同目录：\`${draftPath}\`
- 第一行是 \`# 标题\`，标题要具体、有钩子，不超过 24 字；
- 正文按自然段写；
- 文件末尾加一节「引用清单」，逐条列出每处引用用的是哪条素材、哪个时间段。
${storyboardPath ? `
## 口播稿（视频镜头分镜稿）

- **口播稿**写到同目录：\`${storyboardPath}\`
- 第一行写 \`# 《标题》口播视频分镜与素材规划\`，下面先写适用形式、出镜人设、预计成片时长；
- 加一节 \`## 逐段口播与画面分镜脚本\`，按段落写：
  - \`### 第 1 段 · 段落标题\`（段号从 1 开始）
  - \`- **口播正文**：\` 后写这一段的完整口播，必须和初稿里的对应文字逐字一致；
  - \`- **画面拆分建议**：\` 后写每个镜头的画面、景别、素材/动效、转场和节奏；
- 需要生图、SVG 动效的镜头要用工作台认识的写法写清楚：\`[生图：...]\`、\`[动画：...]\`，方便工作台继续配片和剪辑。
- **电影/影视作品规则**：镜头里只要提到任何电影、电视剧、纪录片或其他影视作品（片名、角色、桥段、改编作品都算），必须明确写成电影切片方案：\`使用《片名_具体桥段》\`（不带 AI 替代）。绝对不要写「电影素材 或 AI 静帧」「电影感 AI 画面」这类二选一，也不要建议用 AI 图片代替电影引用。电影镜头要写具体正片桥段，不要把预告片、花絮、解说或混剪当桥段。具体影视版本/年份未定时，可以标注「具体版本留待视觉导演确认」，但必须保留电影切片需求。
` : ''}

<!-- media-desk-deliverables
${JSON.stringify(deliverables)}
-->

写完把${storyboardPath ? '视频稿和口播稿两个文件' : '视频稿'}的路径和字数告诉我。`
}

/**
 * 把 Prompt 和背景材料一起写进这篇帖子的文件夹。
 * @param {{exportDir: string, post: object, materials: object[], channelContext?: string, now?: Date}} request - 目录、帖子、素材。
 * @returns {Promise<{dir: string, promptPath: string, backgroundPath: string, draftPath: string, prompt: string, background: string}>} 写入结果。
 */
export async function writeDraftHandoff({ exportDir, post, materials, channelContext = '', now = new Date() }) {
  const dir = postFolderOf(exportDir, post?.title)
  await mkdir(dir, { recursive: true })
  const backgroundPath = join(dir, AG_BACKGROUND_FILE)
  const promptPath = join(dir, AG_PROMPT_FILE)
  const draftPath = join(dir, AG_DRAFT_FILE)
  const storyboardPath = join(dir, AG_STORYBOARD_FILE)
  const background = buildBackgroundMarkdown({ post, materials, channelContext, now })
  const prompt = buildAntigravityPrompt({ post, backgroundPath, draftPath, storyboardPath, count: materials.length })
  await writeFile(backgroundPath, background, 'utf8')
  await writeFile(promptPath, prompt, 'utf8')
  return { dir, promptPath, backgroundPath, draftPath, storyboardPath, prompt, background }
}
