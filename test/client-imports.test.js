// 客户端接线：从 desk.js 拿的函数，用之前必须真的 import 进来。
// esbuild 不报未定义变量（按全局处理），缺 import 只会在点击时才 ReferenceError。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const DIR = new URL('../client/', import.meta.url)
const deskSource = readFileSync(new URL('desk.js', DIR), 'utf8')
// desk.js 导出的是函数名
const exports = new Set([...deskSource.matchAll(/export (?:async )?function (\w+)/g)].map(match => match[1]))

for (const file of readdirSync(DIR)) {
  if (!file.endsWith('.jsx') || file === 'desk.js') continue
  const source = readFileSync(new URL(file, DIR), 'utf8')
  const imported = new Set(
    [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/desk\.js'/g)]
      .flatMap(match => match[1].split(','))
      .map(name => name.trim().split(/\s+as\s+/)[0])
      .filter(Boolean),
  )
  const declared = new Set([...source.matchAll(/(?:function|const|let|var)\s+(\w+)/g)].map(match => match[1]))
  for (const name of exports) {
    if (imported.has(name) || declared.has(name)) continue
    if (!new RegExp(`(?<![\\w.$])${name}\\s*\\(`).test(source)) continue
    test(`${file}：用 ${name}() 之前先 import`, () => {
      assert.ok(imported.has(name), `${file} 调用了 desk.js 的 ${name}()，但没 import`)
    })
  }
}
