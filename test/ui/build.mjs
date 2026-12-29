// 把点击回归页面打包成静态文件：./desk.js 指到 fake-desk，其余用真组件。
// 顺便生成视频稿回归用的成片（14 秒测试图 + 时间码），file:// 下能真的播、真的跳。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const fakeDesk = fileURLToPath(new URL('./fake-desk.js', import.meta.url))
const at = name => fileURLToPath(new URL(name, import.meta.url))

/** 打一个页面：*.jsx → out/*.js。 */
async function page(entry, outfile, label) {
  await build({
    entryPoints: [at(entry)],
    outfile: at(outfile),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    loader: { '.css': 'text' },
    define: { 'process.env.NODE_ENV': '"development"' },
    logLevel: 'warning',
    plugins: [{
      name: 'fake-desk',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^\.\/desk\.js$/ }, args => (args.path === './desk.js' ? { path: fakeDesk } : undefined))
      },
    }],
  })
  console.log(`built ${label}`)
}

await page('./harness.jsx', './out/harness.js', 'test/ui/out/harness.js')
await page('./harness-video.jsx', './out/harness-video.js', 'test/ui/out/harness-video.js')
await page('./harness-home.jsx', './out/harness-home.js', 'test/ui/out/harness-home.js')
await page('./harness-ideas.jsx', './out/harness-ideas.js', 'test/ui/out/harness-ideas.js')
await page('./harness-studio.jsx', './out/harness-studio.js', 'test/ui/out/harness-studio.js')
await page('./harness-models.jsx', './out/harness-models.js', 'test/ui/out/harness-models.js')
await page('./harness-preview.jsx', './out/harness-preview.js', 'test/ui/out/harness-preview.js')
await page('./harness-style.jsx', './out/harness-style.js', 'test/ui/out/harness-style.js')
await page('./harness-writing.jsx', './out/harness-writing.js', 'test/ui/out/harness-writing.js')
await page('./harness-zoom.jsx', './out/harness-zoom.js', 'test/ui/out/harness-zoom.js')

// 成片：240×426 九比十六，画面里带时间码，跳完截图能直接看出跳到了哪儿。
// 用 WebM/VP9：headless Chrome 一定解得开（H.264 要看机器装没装解码器）。
try {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=240x426:rate=12:duration=14',
    '-vf', "drawtext=text='%{pts\\:hms}':fontcolor=white:fontsize=30:box=1:boxcolor=black@0.55:boxborderw=8:x=(w-tw)/2:y=h*0.44",
    '-c:v', 'libvpx-vp9', '-crf', '42', '-b:v', '0', '-row-mt', '1',
    at('./out/sample.webm'),
  ], { stdio: ['ignore', 'ignore', 'inherit'] })
  console.log('built test/ui/out/sample.webm')
} catch {
  console.warn('没有生成 test/ui/out/sample.webm：先装 ffmpeg（brew install ffmpeg），视频稿回归要它当成成片。')
}
