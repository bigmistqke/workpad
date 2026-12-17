// The example pads (examples/): every one passes `workpad check`, so they don't rot as workpad
// changes. With WORKPAD_EXAMPLE_SHOTS=1 the second test draws their screenshots for GitHub
// (examples/screenshots/), from a copy brought to life by examples/seed.sh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { browser, project, until, type Project } from './project.ts'

const EXAMPLES = fileURLToPath(new URL('../../examples/', import.meta.url))
const PAGES = path.join(EXAMPLES, '.workpad', 'pages')
const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))
const pads = fs
  .readdirSync(PAGES)
  .filter(f => f.endsWith('.md'))
  .map(f => f.slice(0, -3))
  .sort()

/** A project with the examples' config and pages (their folders too), its server running. */
async function examples(): Promise<Project> {
  const proj = await project({ config: fs.readFileSync(path.join(EXAMPLES, '.workpad', 'config.ts'), 'utf8') })
  fs.cpSync(PAGES, path.join(proj.dir, '.workpad', 'pages'), { recursive: true })
  return proj
}

test('examples: every pad passes workpad check', { timeout: 120000 }, async t => {
  const proj = await examples()
  t.after(() => proj.close())
  assert.ok(pads.includes('index') && pads.length >= 8, `the home pad and a pad per job: ${pads.join(', ')}`)
  const checked = proj.run(['check'])
  assert.equal(checked.stdout, `nothing wrong on ${pads.length} pages\n`)
  assert.equal(checked.status, 0)
})

test(
  'examples: their screenshots, seeded, in the light theme',
  { timeout: 300000, skip: !process.env.WORKPAD_EXAMPLE_SHOTS && 'WORKPAD_EXAMPLE_SHOTS is not set' },
  async t => {
    const proj = await examples()
    t.after(() => proj.close())
    // a repository with workpad's origin, so #12 and !34 link as they do in workpad's own checkout
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', 'https://github.com/bigmistqke/workpad.git']])
      assert.equal(spawnSync('git', args, { cwd: proj.dir }).status, 0)
    const seeded = spawnSync('bash', [path.join(EXAMPLES, 'seed.sh'), proj.dir], {
      env: { ...proj.env, WORKPAD: `${process.execPath} ${CLI}` },
      encoding: 'utf8',
    })
    assert.equal(seeded.status, 0, seeded.stderr)

    const out = path.join(EXAMPLES, 'screenshots')
    fs.mkdirSync(out, { recursive: true })
    const { page, browser: b } = await browser({ viewport: { width: 1200, height: 900 }, colorScheme: 'light' })
    t.after(() => b.close())
    // the progress pad with its task list docked beside it, as the reader sees it at the top: a
    // window of its own; the others whole, the view as tall as the page, so what floats (the bar,
    // a task list's card) is at its foot and not halfway down
    const docked: Record<string, string> = { progress: 'progress?dock=task:migrate' }
    // one a job: the home pad only links them
    for (const pad of pads.filter(p => p !== 'index')) {
      await page.setViewportSize(docked[pad] ? { width: 1440, height: 1100 } : { width: 1200, height: 900 })
      await page.goto(proj.url(docked[pad] ?? pad))
      // every sketch and frame drawn, and the page still a moment
      await until(`${pad}'s frames loaded`, () =>
        page.evaluate(() =>
          [...document.querySelectorAll('iframe')].every(f => f.contentDocument?.readyState !== 'loading' && f.offsetHeight > 40),
        ),
      )
      await page.waitForLoadState('networkidle')
      if (!docked[pad])
        await page.setViewportSize({ width: 1200, height: await page.evaluate(() => document.documentElement.scrollHeight) })
      await page.waitForTimeout(1500)
      await page.screenshot({ path: path.join(out, `${pad}.png`) })
    }
  },
)
