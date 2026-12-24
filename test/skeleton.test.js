// 剪藏等待提示：Skeleton 的 label 以前只进了 aria-label，屏幕上还是一片空白骨架。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'

const UI = fileURLToPath(new URL('../client/ui.jsx', import.meta.url))
const CSS = fileURLToPath(new URL('../client/styles.css', import.meta.url))

test('Skeleton：等待提示会渲染成可见文字，不只是 aria-label', async () => {
  const dir = await mkdtemp(join(dirname(UI), '.skeleton-test-'))
  try {
    const entry = join(dir, 'entry.jsx')
    await writeFile(entry, [
      "import React from 'react'",
      "import { renderToStaticMarkup } from 'react-dom/server'",
      `import { Skeleton } from ${JSON.stringify(UI)}`,
      "export const lines = renderToStaticMarkup(React.createElement(Skeleton, { lines: 2, label: '正在读取标题和正文…' }))",
      "export const block = renderToStaticMarkup(React.createElement(Skeleton, { block: true, label: '正在下载原视频…' }))",
    ].join('\n'))
    const result = await build({
      entryPoints: [entry], write: false, bundle: true, format: 'esm', platform: 'node',
      jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
      external: ['react', 'react-dom/server'], logLevel: 'silent',
    })
    const out = join(dir, 'out.mjs')
    await writeFile(out, result.outputFiles[0].text)
    const mod = await import(pathToFileURL(out).href)
    assert.match(mod.lines, /class="md-skel-label"[^>]*>正在读取标题和正文…</)
    assert.match(mod.block, /class="md-skel-label"[^>]*>正在下载原视频…</)
    assert.match(mod.block, /aria-label="正在下载原视频…"/)

    const css = await readFile(CSS, 'utf8')
    assert.match(css, /\.md-skel-label\s*\{/)
    assert.match(css, /\.md-skel\.is-block\s+\.md-skel-label\s*\{/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
