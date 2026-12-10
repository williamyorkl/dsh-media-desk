// 服务端接线：调本地模块导出的函数之前，必须真的 import 进来。
// Node 在 import 未定义标识符时，要到真正执行那行才报 ReferenceError（这次就是点「生成口播稿」才炸）。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const DIR = new URL('../src/', import.meta.url)
const files = readdirSync(DIR).filter(file => file.endsWith('.js'))

// 每个模块导出了哪些函数
const exportsOf = new Map()
for (const file of files) {
  const source = readFileSync(new URL(file, DIR), 'utf8')
  exportsOf.set(file, [...source.matchAll(/export (?:async )?function (\w+)/g)].map(match => match[1]))
}
const allExports = new Set([...exportsOf.values()].flat())

for (const file of files) {
  const source = readFileSync(new URL(file, DIR), 'utf8')
  const imported = new Set(
    [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/[\w-]+\.js'/g)]
      .flatMap(match => match[1].split(','))
      .map(name => name.trim().split(/\s+as\s+/)[0])
      .filter(Boolean),
  )
  const declared = new Set([...source.matchAll(/(?:function|const|let|var|class)\s+(\w+)/g)].map(match => match[1]))
  for (const name of allExports) {
    if (imported.has(name) || declared.has(name)) continue
    if (!new RegExp(`(?<![\\w.$])${name}\\s*\\(`).test(source)) continue
    test(`${file}：用 ${name}() 之前先 import`, () => {
      assert.ok(imported.has(name), `${file} 调用了 ${name}()，但没从对应模块 import`)
    })
  }
}
