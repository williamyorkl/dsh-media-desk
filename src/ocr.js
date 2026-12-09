// 图片文字识别：调用本机 Vision OCR（~/.dsh/tools/ocr-vision），离线、免费。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const OCR_BIN = join(homedir(), '.dsh/tools/ocr-vision')

export function ocrStatus() {
  return existsSync(OCR_BIN) ? { ok: true, bin: OCR_BIN } : { ok: false, reason: '没找到 OCR 工具（~/.dsh/tools/ocr-vision）' }
}

/** 解析 ocr-vision 的逐行 JSON 输出。 */
export function parseOcrOutput(stdout) {
  const rows = String(stdout || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
  return {
    items: rows.map(row => ({ path: String(row.path || ''), text: String(row.text || '').trim(), error: row.error ? String(row.error) : undefined })),
    text: rows.map(row => String(row.text || '').trim()).filter(Boolean).join('\n\n').trim(),
  }
}

/** 对一组本地图片做 OCR，返回合并文本和每张图的结果。 */
export async function ocrFiles(paths, { timeout = 120_000 } = {}) {
  const files = (paths ?? []).filter(Boolean).slice(0, 9)
  if (!files.length) return { text: '', items: [] }
  const { stdout } = await run(OCR_BIN, files, { maxBuffer: 32 * 1024 * 1024, timeout })
  return parseOcrOutput(stdout)
}
