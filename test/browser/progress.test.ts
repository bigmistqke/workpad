// `:progress` on a page, moved by `workpad progress`: the marker updates live in each state
// (waiting, running with and without a count, done, failed, stale); the corner has a quiet card for
// it while it runs, a click going to the marker, and one that ended stays until clicked to; a stale
// one is nudged once. With PROGRESS_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

const SHOTS = process.env.PROGRESS_SHOTS
const shot = async (page: Page, name: string, selector?: string) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  const file = path.join(SHOTS, `${name}.png`)
  if (selector) await page.locator(selector).screenshot({ path: file })
  else await page.screenshot({ path: file })
}

const CONFIG = `import progress from '@bigmistqke/workpad/progress'
export default { plugins: [progress({ staleAfter: 4000, checkEvery: 250 })] }
`

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')

const PAGE = `# Goldens

## The probe

Captures 3 and 4 :progress{id=probe}

## The stack

Building it :progress{id=build}

## The copy

Copying the disk :progress{id=disk}

${filler}
`

test(
  'progress: the marker moves live through its states, the corner has a card per progress, a stale one is nudged once',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { goldens: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 900, height: 700 })
    await page.goto(proj.url('goldens'))
    const marker = (id: string) => page.locator(`.wp-progress[data-progress=${id}]`)
    const state = (id: string) => marker(id).getAttribute('data-wp-progress')
    await until('the markers drawn', async () => (await state('probe')) === 'waiting')
    assert.equal(await marker('probe').innerText(), 'waiting to start')
    assert.equal(await page.locator('[data-toast^=progress-]').count(), 0, 'no card before any update')
    await shot(page, 'marker-waiting', 'p:has(> .wp-progress[data-progress=probe])')

    // running, with a count and an ETA: live, without a reload
    const as = { WORKPAD_AGENT: 'agent-probe' }
    const said = proj.cliWith(as, 'progress', 'goldens', 'probe', '287/1413', 'captures 3 and 4', '--eta', '20m')
    assert.match(said, /goldens: probe 287 \/ 1,413 · captures 3 and 4 · ~20 min left/)
    await until('the probe running', async () => (await state('probe')) === 'running')
    const text = await marker('probe').innerText()
    assert.match(text, /287 \/ 1,413/)
    assert.match(text, /captures 3 and 4/)
    assert.match(text, /~20 min left/)
    assert.match(text, /just now/)
    assert.equal(await marker('probe').locator('[role=progressbar]').getAttribute('aria-valuenow'), '287')
    await shot(page, 'marker-running', 'p:has(> .wp-progress[data-progress=probe])')
    const card = page.locator('[data-toast=progress-probe]')
    await card.waitFor()
    assert.equal(await card.getAttribute('data-kind'), 'quiet')
    assert.equal(await card.locator('.wp-toast-text').innerText(), 'probe · 287 / 1,413')
    assert.equal(await card.locator('.wp-toast-meta').innerText(), '~20 min left')
    const filled = await card.locator('.wp-toast-bar span').evaluate(el => {
      const bar = el.parentElement!.getBoundingClientRect().width
      return Math.round((el.getBoundingClientRect().width / bar) * 100)
    })
    assert.equal(filled, 20, 'its bar a fifth full')

    // the card stays while it runs, the marker out of view; a click goes to it
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(300)
    assert.ok(await card.isVisible(), 'there with its marker out of view')
    await shot(page, 'corner-running')
    await card.click()
    await until('the marker in view', async () => {
      const box = await marker('probe').boundingBox()
      return box && box.y > 0 && box.y < 700
    })
    assert.ok(await card.isVisible(), 'a running one stays after the click')

    // without a count: the word and a pulsing dot
    proj.cliWith(as, 'progress', 'goldens', 'build', 'building the stack')
    await until('the build running', async () => (await state('build')) === 'running')
    assert.match(await marker('build').innerText(), /running\s+building the stack/)
    assert.equal(await marker('build').locator('[role=progressbar]').count(), 0)
    await shot(page, 'marker-running-no-count', 'p:has(> .wp-progress[data-progress=build])')

    // failed
    proj.cliWith(as, 'progress', 'goldens', 'disk', 'failed', 'Docker ran out of disk')
    await until('the copy failed', async () => (await state('disk')) === 'failed')
    assert.match(await marker('disk').innerText(), /failed\s+Docker ran out of disk\s+\d\d:\d\d/)
    await shot(page, 'marker-failed', 'p:has(> .wp-progress[data-progress=disk])')
    assert.equal(
      await page.locator('[data-toast=progress-disk] .wp-toast-text').innerText(),
      '✗ disk · Docker ran out of disk',
    )

    // done: the card says so, and stays until the reader clicked to it, also across a reload
    proj.cliWith(as, 'progress', 'goldens', 'probe', 'done', 'all 287 checked')
    await until('the probe done', async () => (await state('probe')) === 'done')
    assert.match(await marker('probe').innerText(), /done\s+all 287 checked\s+\d\d:\d\d/)
    await shot(page, 'marker-done', 'p:has(> .wp-progress[data-progress=probe])')
    await until(
      'the done card',
      async () => (await card.locator('.wp-toast-text').innerText()) === '✓ probe · all 287 checked',
    )
    assert.equal(await card.locator('.wp-toast-bar').getAttribute('data-tone'), 'good')
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(300)
    await shot(page, 'corner-done')
    // scrolled into view, it stays: only a click puts it away
    await marker('probe').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    assert.ok(await card.isVisible(), 'not put away by scrolling to the marker')
    await page.reload()
    await card.waitFor()
    await card.click()
    await until('the done card gone', async () => (await card.count()) === 0)
    await page.reload()
    await until('the markers drawn again', async () => (await state('probe')) === 'done')
    await page.waitForTimeout(300)
    assert.equal(await card.count(), 0, 'once clicked to, it stays away')

    // stale: the build has had no update for longer than the project's 4 s; it greys, and the
    // agent that moved it is nudged once
    await until('the build stale', async () => (await marker('build').getAttribute('data-wp-stale')) !== null, 10000)
    assert.match(await marker('build').innerText(), /no update for \d+ s/)
    await shot(page, 'marker-stale', 'p:has(> .wp-progress[data-progress=build])')
    const nudges = () => proj.events().filter(e => e.type === 'progress:stale' && e.data.id === 'build')
    await until('the nudge', () => nudges().length === 1)
    await page.waitForTimeout(1500)
    assert.equal(nudges().length, 1, 'once, not again within the 15 minutes')
    assert.equal(nudges()[0]!.data.to, 'agent-probe')
    // handed out like an answer to the agent's listen, which ends with it
    const got = proj.cliWith(as, 'listen', '--wait', '--page', 'goldens')
    assert.match(got, /progress:stale/)
    assert.match(got, /build has had no update for/)
    // `workpad status` lists what runs
    assert.match(proj.cliWith(as, 'status'), /running:\n {2}goldens: build · building the stack · .+ \(you\)\n/)
    // moving it answers the nudge and ungreys it
    proj.cliWith(as, 'progress', 'goldens', 'build', '3/10', 'images')
    await until('the build moving again', async () => (await marker('build').getAttribute('data-wp-stale')) === null)
    assert.deepEqual(errors, [])
  },
)
