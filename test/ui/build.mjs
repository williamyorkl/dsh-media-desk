// 把点击回归页面打包成静态文件：./desk.js 指到 fake-desk，其余用真组件。
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const fakeDesk = fileURLToPath(new URL('./fake-desk.js', import.meta.url))
await build({
  entryPoints: [fileURLToPath(new URL('./harness.jsx', import.meta.url))],
  outfile: fileURLToPath(new URL('./out/harness.js', import.meta.url)),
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
console.log('built test/ui/out/harness.js')
