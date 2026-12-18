/**
 * `npm run release`: runs the checks and tests, then the release.
 *
 * `npm run release`: the checks and the build one after another, then the unit tests and the
 * browser tests side by side (each line of their output says which it is from), and, if all
 * passed, scripts/release.ts. A browser test file that fails is tried again on its own, up to three
 * times, and passes if it does then; scratch/flaky.ndjson keeps track of those (browser-pool.ts).
 * All the output also goes to scratch/release/<time>.txt. A failure in
 * any step stops the release before scripts/release.ts runs, and the exit code is then non-zero.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const dir = path.join(root, 'scratch', 'release')
fs.mkdirSync(dir, { recursive: true })
const log = fs.createWriteStream(path.join(dir, `${new Date().toISOString().slice(0, 19).replaceAll(':', '')}.txt`))

const say = (line: string) => {
  console.log(line)
  log.write(`${line}\n`)
}

/** An npm script, its output line by line (with a prefix), and whether it passed. */
function npm(script: string, prefix = '', env: Record<string, string> = {}): Promise<boolean> {
  const args = script === 'test' ? ['test'] : ['run', script]
  const child = spawn('npm', args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr])
    readline.createInterface({ input: stream }).on('line', line => say(`${prefix}${line}`))
  return new Promise(resolve => {
    child.on('error', err => (say(`${prefix}npm ${args.join(' ')}: ${err.message}`), resolve(false)))
    child.on('close', code => resolve(code === 0))
  })
}

/** Dependencies pointing at a folder on this machine: fine in development, never in a release. */
function localDependencies(): string[] {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const all = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }
  return Object.entries<string>(all).filter(([, spec]) => /^(file|link):/.test(spec)).map(([name, spec]) => `${name}: ${spec}`)
}

async function main(): Promise<boolean> {
  const local = localDependencies()
  if (local.length) {
    say(`package.json points at local folders, publish them and use their versions first:\n  ${local.join('\n  ')}`)
    return false
  }
  for (const script of ['check', 'build']) if (!(await npm(script))) return false
  const [unit, browser] = await Promise.all([npm('test', '[unit] '), npm('test:browser', '[browser] ', { WORKPAD_TEST_RETRIES: '3' })])
  if (!unit) say('the unit tests failed')
  if (!browser) say('the browser tests failed')
  if (!unit || !browser) return false
  const release = spawn('node', ['scripts/release.ts'], { cwd: root, stdio: ['inherit', 'pipe', 'pipe'] })
  for (const stream of [release.stdout, release.stderr]) readline.createInterface({ input: stream }).on('line', say)
  return new Promise(resolve => release.on('close', code => resolve(code === 0)))
}

const ok = await main()
log.end(() => process.exit(ok ? 0 : 1))
