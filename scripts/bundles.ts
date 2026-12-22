/**
 * Builds the browser bundles when missing or stale, for the tests.
 *
 * The browser bundles in dist/ (what build.ts --browser writes: the page, the runtime, each plugin's
 * client and styles) are what the tests' servers send to a browser; the engine itself runs from
 * source in tests. ensureBundles builds them when one is missing or any source is newer than the
 * oldest of them, so a test run never uses a stale bundle and nobody has to remember `npm run build`.
 * Call it before the tests start, never during: a test server watches dist/ and reloads on a write.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))

/** The bundles build.ts writes for the browser, as paths in dist/. */
function bundles(): string[] {
  const plugins = fs.readdirSync(path.join(root, 'plugins'), { withFileTypes: true }).filter(e => e.isDirectory())
  const clients = plugins
    .filter(e => ['client.ts', 'client.tsx'].some(f => fs.existsSync(path.join(root, 'plugins', e.name, f))))
    .map(e => `dist/plugins/${e.name}/public/client.js`)
  const blocks = plugins
    .filter(e => fs.existsSync(path.join(root, 'plugins', e.name, 'block.ts')))
    .map(e => `dist/plugins/${e.name}/public/block.js`)
  return ['dist/client/runtime.js', 'dist/src/client/page/main.js', 'dist/solid/index.js', ...clients, ...blocks]
}

/** The newest modification time under `dir` (milliseconds), tests and node_modules left out. */
function newest(dir: string): number {
  let t = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.endsWith('.test.ts')) continue
    const file = path.join(dir, e.name)
    t = Math.max(t, e.isDirectory() ? newest(file) : fs.statSync(file).mtimeMs)
  }
  return t
}

/** True when a bundle is missing, or older than a source the browser code can be made of. */
export function bundlesStale(): boolean {
  let oldest = Infinity
  for (const b of bundles()) {
    const file = path.join(root, b)
    if (!fs.existsSync(file)) return true
    oldest = Math.min(oldest, fs.statSync(file).mtimeMs)
  }
  const sources = ['src', 'plugins', 'solid'].map(d => newest(path.join(root, d)))
  return Math.max(fs.statSync(path.join(root, 'build.ts')).mtimeMs, ...sources) > oldest
}

/** Build the bundles if they are stale; false when the build failed. */
export function ensureBundles(): boolean {
  if (!bundlesStale()) return true
  console.log('bundles: a browser source is newer than dist/, building (node build.ts --browser)')
  const r = spawnSync(process.execPath, [path.join(root, 'build.ts'), '--browser'], { cwd: root, stdio: 'inherit' })
  return r.status === 0
}
