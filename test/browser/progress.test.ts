// Progress on a page, moved by `workpad progress`, with nothing in the page's text: the corner has a
// quiet card per progress, live through its states (running with and without a count, done, failed,
// stale); a done one leaves the stack after a few seconds, a failed one stays until clicked; a stale
// one is nudged once. A link to a progress (`#progress:<id>`) lights its card up. And the shared
// server's overview: a running progress is a line on its page's card, which counts as active.
// With PROGRESS_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from 'playwright'
import { createHub } from '../../src/hub.ts'
import { appendEvent } from '../../src/events.ts'
import { browser, project, until } from './project.ts'

const SHOTS = process.env.PROGRESS_SHOTS
const shot = async (page: Page, name: string, selector?: string) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  const file = path.join(SHOTS, `${name}.png`)
  if (selector) await page.locator(selector).screenshot({ path: file })
  else await page.screenshot({ path: file })
}

/** Whether a card is lit up now (a link's flash, an animation on it). */
const lit = (card: Locator) => card.evaluate(el => el.getAnimations().length > 0 || null)

const CONFIG = `import progress from '@bigmistqke/workpad/progress'
export default { plugins: [progress({ staleAfter: 4000, checkEvery: 250 })] }
`

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')

const PAGE = `# Goldens

## The probe

Captures 3 and 4 run.

${filler}
`

test(
  'progress: the corner has a card per progress, live through its states, a stale one is nudged once',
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
    const cardOf = (id: string) => page.locator(`.wp-toasts [data-toast=progress-${id}]`)
    const textOf = (id: string) => cardOf(id).locator('.wp-toast-text').innerText()
    const metaOf = (id: string) => cardOf(id).locator('.wp-toast-meta').innerText()
    await page.waitForTimeout(300)
    assert.equal(await page.locator('[data-toast^=progress-]').count(), 0, 'no card before any update')
    assert.equal(await page.locator('.wp-progress').count(), 0, 'nothing of it in the text')

    // running, with a count and an ETA: live, without a reload
    const as = { WORKPAD_AGENT: 'agent-probe' }
    const said = proj.cliWith(as, 'progress', 'goldens', 'probe', '287/1413', 'captures 3 and 4', '--eta', '20m')
    assert.match(said, /goldens: probe 287 \/ 1,413 · captures 3 and 4 · ~20 min left/)
    const card = cardOf('probe')
    await card.waitFor()
    assert.equal(await card.getAttribute('data-kind'), 'quiet')
    assert.equal(await textOf('probe'), 'probe · 287 / 1,413')
    assert.equal(await metaOf('probe'), '~20 min left')
    const filled = await card.locator('.wp-toast-bar span').evaluate(el => {
      const bar = el.parentElement!.getBoundingClientRect().width
      return Math.round((el.getBoundingClientRect().width / bar) * 100)
    })
    assert.equal(filled, 20, 'its bar a fifth full')
    assert.equal(await page.locator('.wp-progress').count(), 0, 'still nothing in the text')

    // the card stays while it runs, wherever the page is scrolled; a click leaves it there
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(300)
    assert.ok(await card.isVisible(), 'there at the page’s end')
    await shot(page, 'corner-running')
    await card.click()
    await page.waitForTimeout(300)
    assert.ok(await card.isVisible(), 'a running one stays after the click')

    // a link to it lights it up
    await page.evaluate(() => (location.hash = '#progress:probe'))
    await until('the card lit up', () => lit(card))

    // without a count: the note, and a bar going along
    proj.cliWith(as, 'progress', 'goldens', 'build', 'building the stack')
    await cardOf('build').waitFor()
    assert.equal(await textOf('build'), 'build · building the stack')
    assert.notEqual(await cardOf('build').locator('.wp-toast-bar').getAttribute('data-indeterminate'), null)

    // failed: stays until clicked
    proj.cliWith(as, 'progress', 'goldens', 'disk', 'failed', 'Docker ran out of disk')
    await until('the copy failed', async () =>
      (await cardOf('disk').count()) && (await textOf('disk')) === '✗ disk · Docker ran out of disk' ? true : null,
    )
    assert.equal(await cardOf('disk').locator('.wp-toast-bar').getAttribute('data-tone'), 'bad')
    await shot(page, 'corner-failed')
    await cardOf('disk').click()
    await until('the failed card clicked away', async () => (await cardOf('disk').count()) === 0)

    // done: the card says so for a few seconds, then leaves the stack
    proj.cliWith(as, 'progress', 'goldens', 'probe', 'done', 'all 287 checked')
    await until('the done card', async () => (await textOf('probe')) === '✓ probe · all 287 checked')
    assert.equal(await card.locator('.wp-toast-bar').getAttribute('data-tone'), 'good')
    assert.equal(await page.locator('#wp-bar [data-toast]').count(), 0, 'not in the bar')
    await until('the done card leaves the stack', async () => (await card.count()) === 0, 15000)
    await page.reload()
    await cardOf('build').waitFor()
    await page.waitForTimeout(300)
    assert.equal(await card.count(), 0, 'once gone, it stays away')
    assert.equal(await cardOf('disk').count(), 0, 'a failed one clicked away stays away')

    // stale: the build has had no update for longer than the project's 4 s; its card says so, and
    // the agent that moved it is nudged once
    await until('the build stale', async () => /^no update \d+ s$/.test(await metaOf('build')) || null, 10000)
    await shot(page, 'corner-stale')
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
    // moving it answers the nudge, and its card moves on
    proj.cliWith(as, 'progress', 'goldens', 'build', '3/10', 'images')
    await until('the build moving again', async () => (await textOf('build')) === 'build · 3 / 10')
    assert.doesNotMatch(await metaOf('build'), /no update/)
    assert.deepEqual(errors, [])
  },
)

test(
  'progress: the overview shows a running progress as a line on its page’s card, in Active',
  { timeout: 60000 },
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-progress-board-')))
    const pageFile = (rel: string, name: string, text: string, hoursAgo: number) => {
      const file = path.join(root, rel, '.workpad', 'pages', `${name}.md`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
      const when = new Date(Date.now() - hoursAgo * 3_600_000)
      fs.utimesSync(file, when, when)
    }
    pageFile('jobs/goldens', 'goldens', '# Goldens\n\nThe probe runs.\n', 6)
    pageFile('jobs/other', 'notes', '# Old notes\n', 6)
    const machine = path.join(root, 'machine')
    fs.mkdirSync(machine)
    fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/jobs/*'] } } }))
    const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
    const server = http.createServer((req, res) => void hub.handle(req, res))
    server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const { browser: b, page: tab, errors } = await browser()
    t.after(async () => {
      await b.close()
      hub.close()
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    })
    // the page written hours ago; two progresses moved now, the probe last
    const events = path.join(root, 'jobs/goldens/.workpad/events.ndjson')
    appendEvent(
      events,
      { page: 'goldens', type: 'progress:update', data: { id: 'build', note: 'building the stack', state: 'running' } },
      'cli',
      'agent-build',
    )
    appendEvent(
      events,
      {
        page: 'goldens',
        type: 'progress:update',
        data: { id: 'probe', n: 287, total: 1413, note: 'captures 3 and 4', state: 'running', eta: 1200 },
      },
      'cli',
      'agent-probe',
    )
    await tab.emulateMedia({ colorScheme: 'dark' })
    await tab.setViewportSize({ width: 1100, height: 600 })
    await tab.goto(`${base}/`)
    const card = tab.locator('.wp-board[data-board=state] .wp-board-active .wp-board-card', { hasText: 'Goldens' })
    await card.waitFor()
    // every running progress has its line, the one moved last first, each across the whole row
    assert.deepEqual(await card.locator('.wp-board-progress-text').allInnerTexts(), [
      'probe · 287 / 1,413 · captures 3 and 4',
      'build · building the stack',
    ])
    // across the whole row, so a pills column beside the title doesn't cut its note short
    assert.deepEqual(
      await card.locator('.wp-board-progress').first().evaluate(e => [getComputedStyle(e).gridColumnStart, getComputedStyle(e).gridColumnEnd]),
      ['1', '-1'],
    )
    assert.equal(await card.locator('.wp-board-progress-bar > span').getAttribute('style'), 'width:20.3%')
    assert.match(
      (await card.locator('a.wp-board-progress').first().getAttribute('href')) ?? '',
      /\/goldens#progress:probe$/,
      'the line links to the progress on the page',
    )
    assert.equal(
      await tab.locator('.wp-board[data-board=state] .wp-board-quiet .wp-board-card', { hasText: 'Old notes' }).count(),
      1,
      'a page without work running, as old, is quiet',
    )
    await shot(tab, 'overview-card', '.wp-board[data-board=state] .wp-board-active')
    // a click on the line opens the page with its card lit up
    await card.locator('.wp-board-progress-text').first().click()
    await tab.waitForURL(/\/goldens#progress:probe$/)
    const toast = tab.locator('.wp-toasts [data-toast=progress-probe]')
    await toast.waitFor()
    await until('the card lit up', () => toast.evaluate(el => el.getAnimations().length > 0 || null))
    await tab.goto(`${base}/`)
    // running for hours without a word: still active, however long ago the page changed; greyed
    const old = new Date(Date.now() - 5 * 3_600_000).toISOString()
    fs.writeFileSync(events, fs.readFileSync(events, 'utf8').replace(/"ts":"[^"]+"/, `"ts":"${old}"`))
    await tab.reload()
    await card.waitFor()
    // (the first event in the log is the build's)
    assert.notEqual(await card.locator('.wp-board-progress', { hasText: 'build' }).getAttribute('data-stale'), null)
    // done: no line, and it goes by its age again
    appendEvent(
      events,
      {
        page: 'goldens',
        type: 'progress:update',
        data: { id: 'probe', n: 1413, total: 1413, note: 'all', state: 'done' },
      },
      'cli',
      'agent-probe',
    )
    appendEvent(events, { page: 'goldens', type: 'progress:update', data: { id: 'build', note: 'built', state: 'done' } }, 'cli', 'agent-build')
    await tab.reload()
    await tab.locator('.wp-board-card', { hasText: 'Goldens' }).first().waitFor()
    assert.equal(await tab.locator('.wp-board-progress').count(), 0)
    assert.deepEqual(errors, [])
  },
)
