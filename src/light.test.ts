// The command line loads only what a command needs (DESIGN.md, Load only what's needed): a command
// that neither serves nor renders loads no markdown stack, no renderer, no server and no
// terminal emulator. Every Claude Code hook and every agent's command starts it, so a static
// import that pulls one of them in again costs each of them, and nothing else would say so.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

// a module hook, given to the command's process: at its exit, every module it loaded, one a line
const COUNT = `
import { registerHooks } from 'node:module'
import fs from 'node:fs'
const seen = []
registerHooks({ load(url, context, next) { seen.push(url); return next(url, context) } })
process.on('exit', () => fs.writeFileSync(process.env.WP_LOADED, seen.join('\\n')))
`

/** What must not load: the markdown stack, what renders a page, the server, xterm. */
const HEAVY = [
  /\/node_modules\/(unified|remark-|rehype-|micromark|mdast-|hast-|yaml|@xterm)/,
  /\/src\/pages\/(index|render|markdown|parse|blocks)\.ts/,
  /\/src\/(set|migrate|thread|site|state|server|serve|hub|live|core|build)\.ts/,
]

/** The modules `workpad <args>` loads, run in `cwd` with `input` on its standard input. */
function loaded(args: string[], cwd: string, input = '', env: Record<string, string> = {}): string[] {
  const out = path.join(cwd, 'loaded.txt')
  const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(COUNT)}`, CLI, ...args], {
    cwd,
    input,
    encoding: 'utf8',
    env: { ...process.env, ...env, WP_LOADED: out, WORKPAD_STATE: path.join(cwd, 'state') },
  })
  assert.equal(r.status, 0, r.stderr)
  return fs.readFileSync(out, 'utf8').split('\n')
}

const heavy = (modules: string[]) => modules.filter(m => HEAVY.some(h => h.test(m)))

test('workpad --version loads no markdown, renderer or server', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-light-'))
  try {
    assert.deepEqual(heavy(loaded(['--version'], dir)), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("a Claude Code hook loads the project's config and plugins, and no markdown, renderer or server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-light-'))
  try {
    fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, '.workpad', 'config.ts'),
      `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()] }\n`,
    )
    const modules = loaded(['claude', 'hook', 'session'], dir, JSON.stringify({ session_id: 's1' }), {
      CLAUDE_CODE_SESSION_ID: 's1',
    })
    assert.ok(modules.some(m => m.includes('/plugins/claude/index.ts')), 'it loaded the plugins')
    assert.deepEqual(heavy(modules), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
