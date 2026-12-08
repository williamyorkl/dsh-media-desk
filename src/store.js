// 持久化：优先用 SQLite 文档层（node:sqlite），不可用时退回 state.json。
// 文档层把每个顶层集合（items/projects/customTags/chat…）存成一行 JSON：
// 既拿到事务与增量写，又不用重写上层业务代码。
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { buildSeed, migrateState } from './seed.js'

const MAX_UNDO = 30

// 同步 require：某些加载路径不接受模块顶层 await；不可用时退回 JSON
let DatabaseSync = null
try {
  const require = createRequire(import.meta.url)
  ;({ DatabaseSync } = require('node:sqlite'))
} catch {
  DatabaseSync = null
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const keyed = list => list.every(row => isObject(row) && typeof row.id === 'string')

function revertList(before, after, current) {
  const was = new Map(before.map(row => [row.id, row]))
  const now = new Map(after.map(row => [row.id, row]))
  // 这一步新增的行撤掉，两边都有的行逐字段撤回，其余（之后才加的）原样保留
  const result = current
    .filter(row => !(now.has(row.id) && !was.has(row.id)))
    .map(row => (was.has(row.id) && now.has(row.id) ? revertChange(was.get(row.id), now.get(row.id), row) : row))
  // 这一步删掉的行放回原来的位置
  const present = new Set(result.map(row => row.id))
  before.forEach((row, index) => {
    if (now.has(row.id) || present.has(row.id)) return
    result.splice(Math.min(index, result.length), 0, structuredClone(row))
    present.add(row.id)
  })
  return result
}

/**
 * 三方合并式撤销：只撤回这一步改过、之后又没被别的操作改动的部分。
 * 撤销「切换风格」不会抹掉之后生成的成稿；撤销「对话改标题」不会把之后画好的图退回去。
 * @param {*} before - 这一步之前的值。
 * @param {*} after - 这一步之后的值。
 * @param {*} current - 现在的值。
 * @returns {*} 撤销后的值。
 */
export function revertChange(before, after, current) {
  if (same(before, after)) return current
  if (same(current, after)) return before === undefined ? undefined : structuredClone(before)
  if (isObject(before) && isObject(after) && isObject(current)) {
    const result = { ...current }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = revertChange(before[key], after[key], current[key])
      if (value === undefined) delete result[key]
      else result[key] = value
    }
    return result
  }
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(current)) {
    if (keyed(before) && keyed(after) && keyed(current) && (before.length || after.length)) return revertList(before, after, current)
    if (before.length === after.length && after.length === current.length) return current.map((row, index) => revertChange(before[index], after[index], row))
  }
  // 之后又被改过且无法逐项合并时，保留现在的值
  return current
}

export function dshHome(env = process.env) {
  return env.DSH_HOME || join(homedir(), '.dsh')
}

export class Store {
  constructor(root = join(dshHome(), 'media-desk')) {
    this.root = root
    this.file = join(root, 'state.json')
    this.dbFile = join(root, 'media-desk.db')
    this.filesDir = join(root, 'files')
    this.state = null
    this.mtimeMs = 0
    this.undo = []
    this.queue = Promise.resolve()
    this.db = null
    this.backend = null
    this.persisted = null
  }

  get backing() {
    return this.backend === 'sqlite' ? this.dbFile : this.file
  }

  async ensureDb() {
    if (this.db) return this.db
    if (!DatabaseSync) return null
    const db = new DatabaseSync(this.dbFile)
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA synchronous = NORMAL')
    db.exec('CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, json TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL)')
    db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)')
    this.db = db
    return db
  }

  async refresh() {
    await mkdir(this.filesDir, { recursive: true })
    let db = null
    try {
      db = await this.ensureDb()
    } catch {
      db = null
    }
    if (db) {
      this.backend = 'sqlite'
      await this.refreshDb(db)
      return
    }
    this.backend = 'json'
    await this.refreshJson()
  }

  /** SQLite：首次从 state.json 导入（原文件改名留档），之后每次读 DB。 */
  async refreshDb(db) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM docs').get().n
    if (!count) {
      let imported = null
      try {
        imported = migrateState(JSON.parse(await readFile(this.file, 'utf8')))
      } catch {
        imported = null
      }
      this.state = imported ?? buildSeed(new Date())
      this.persisted = new Map()
      await this.persistDb(db)
      if (imported) await rename(this.file, `${this.file}.imported-${Date.now()}`).catch(() => {})
      return
    }
    const rows = db.prepare('SELECT key, json FROM docs').all()
    const state = {}
    const persisted = new Map()
    for (const row of rows) {
      try {
        state[row.key] = JSON.parse(row.json)
      } catch {}
      persisted.set(row.key, row.json)
    }
    this.state = migrateState(state)
    this.persisted = persisted
  }

  async refreshJson() {
    let info = null
    try {
      info = await stat(this.file)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
    if (!info) {
      this.state = buildSeed(new Date())
      await this.persistJson()
      return
    }
    if (this.state && info.mtimeMs === this.mtimeMs) return
    this.state = migrateState(JSON.parse(await readFile(this.file, 'utf8')))
    this.mtimeMs = info.mtimeMs
  }

  async persist() {
    if (this.backend === 'sqlite' && this.db) return this.persistDb(this.db)
    return this.persistJson()
  }

  /** 只写发生变化的集合，整个 diff 在一个事务里。 */
  async persistDb(db) {
    const next = this.state ?? {}
    const now = new Date().toISOString()
    const keys = new Set([...Object.keys(next), ...(this.persisted ? [...this.persisted.keys()] : [])])
    const upsert = db.prepare('INSERT INTO docs(key, json, rev, at) VALUES(?, ?, 1, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json, rev = docs.rev + 1, at = excluded.at')
    const remove = db.prepare('DELETE FROM docs WHERE key = ?')
    db.exec('BEGIN')
    try {
      for (const key of keys) {
        const value = next[key]
        if (value === undefined) {
          if (this.persisted?.has(key)) remove.run(key)
          continue
        }
        const json = JSON.stringify(value)
        if (this.persisted?.get(key) === json) continue
        upsert.run(key, json, now)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    this.persisted = new Map(Object.entries(next).map(([key, value]) => [key, JSON.stringify(value)]))
  }

  async persistJson() {
    const tmp = `${this.file}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(this.state))
    await rename(tmp, this.file)
    this.mtimeMs = (await stat(this.file)).mtimeMs
  }

  /** 串行执行，避免同一进程内的并发写互相覆盖。 */
  run(task) {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => {})
    return next
  }

  read() {
    return this.run(async () => {
      await this.refresh()
      return this.state
    })
  }

  /**
   * @param {string} label - 显示在撤销入口上的说明。
   * @param {(state: object) => any} mutate - 就地修改状态。
   * @param {{undoable?: boolean}} [options]
   * @returns {Promise<any>} mutate 的返回值。
   */
  mutate(label, mutate, { undoable = true } = {}) {
    return this.run(async () => {
      await this.refresh()
      const before = undoable ? JSON.stringify(this.state) : null
      const result = await mutate(this.state)
      if (undoable) {
        const after = JSON.stringify(this.state)
        // 什么都没改的操作不占撤销位，免得用户点撤销却没反应
        if (after !== before) {
          this.undo.push({ label, before, after })
          if (this.undo.length > MAX_UNDO) this.undo.shift()
        }
      }
      await this.persist()
      return result
    })
  }

  undoLast() {
    return this.run(async () => {
      const entry = this.undo.pop()
      if (!entry) return null
      await this.refresh()
      this.state = revertChange(JSON.parse(entry.before), JSON.parse(entry.after), this.state)
      await this.persist()
      return entry.label
    })
  }

  /** 生成一份可备份的快照：SQLite 用 VACUUM INTO，JSON 后端直接复制。 */
  async snapshot(target) {
    if (this.backend === 'sqlite') {
      const db = await this.ensureDb()
      db.exec(`VACUUM INTO '${String(target).replace(/'/g, "''")}'`)
      return target
    }
    await copyFile(this.file, target)
    return target
  }
}
