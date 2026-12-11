// 本地切镜头：两段纯色拼起来的视频，应该能在接缝处找到切点。
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { detectSceneCuts, extractFrame } from '../src/scenes.js'

const run = promisify(execFile)

test('detectSceneCuts：两段拼接能切出来，extractFrame 能出图', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-scenes-'))
  try {
    const file = join(dir, 'two.mp4')
    await run('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=red:s=160x90:d=2:r=15',
      '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=2:r=15',
      '-filter_complex', '[0][1]concat=n=2:v=1:a=0',
      '-pix_fmt', 'yuv420p', file,
    ])
    const { starts, cuts } = await detectSceneCuts(file)
    assert.ok(starts[0] === 0)
    assert.ok(cuts.some(t => t > 1.4 && t < 2.6), `切点应该在 2 秒附近，实际 ${cuts.join(',')}`)
    const thumb = join(dir, 'thumb.jpg')
    assert.equal(await extractFrame(file, 1, thumb), true)
    assert.ok((await stat(thumb)).size > 100, '缩略图应该是有效 jpg')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('detectSceneCuts：文件不存在时安静返回空，不抛错', async () => {
  const result = await detectSceneCuts('/nope/not-here.mp4')
  assert.deepEqual(result.starts, [0])
})
