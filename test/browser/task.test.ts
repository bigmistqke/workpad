// Task lists on a page, planned and moved by `workpad task`, with nothing in the page's text: the
// corner has a quiet card for a task list, live through its states (running, done, failed, stale); an
// ended one (done or failed) has a ✕ and stays until it is clicked; two or more share one card
// (task-toasts.test.ts); a stale one is nudged once. A link to a task list (`?dock=task:<id>`) docks its window. And the shared
// server's overview: a running task list is a line on its page's card, which counts as active.
// With TASK_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { createHub } from '../../src/hub.ts'
import { appendEvent } from '../../src/events.ts'
import { becomes, browser, onTheClock, project, still, until } from './project.ts'
import { upToDate } from '../fixture.ts'

const SHOTS = process.env.TASK_SHOTS
const shot = async (page: Page, name: string, selector?: string) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  const file = path.join(SHOTS, `${name}.png`)
  if (selector) await page.locator(selector).screenshot({ path: file })
  else await page.screenshot({ path: file })
}

const CONFIG = `import task from '@bigmistqke/workpad/task'
export default { plugins: [task({ staleAfter: 4000, checkEvery: 250 })] }
`

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')

const PAGE = `# Goldens

## The probe

Captures 3 and 4 run.

${filler}
`

test(
  'task: the corner has a card for a task list, live through its states, a stale one is nudged once',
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
    const cardOf = (id: string) => page.locator(`.wp-toasts [data-toast=task-${id}]`)
    const textOf = (id: string) => cardOf(id).locator('.wp-toast-text').innerText()
    const metaOf = (id: string) => cardOf(id).locator('.wp-toast-meta').innerText()
    // the second line: its lead (the count) and its words
    const subOf = (id: string) =>
      cardOf(id)
        .locator('.wp-toast-sub')
        .evaluate(el => [
          el.querySelector('.wp-toast-lead')?.textContent ?? null,
          el.querySelector('.wp-toast-words')?.textContent ?? '',
        ])
    await still()
    await becomes(() => page.locator('[data-toast^=task-]').count(), 0, 'no card before any update')
    await becomes(() => page.locator('.wp-progress').count(), 0, 'nothing of it in the text')

    // running: live, without a reload. Its id (the plan title is the id) and the time on the first
    // line, the count of ticked steps and the step it is on on the second
    const as = { WORKPAD_AGENT: 'agent-probe' }
    const write = (name: string, text: string) => {
      const file = path.join(proj.dir, name)
      fs.writeFileSync(file, text)
      return file
    }
    const reflection = write('reflection.md', '**Happened:** done.\n**Why different:** it was not.\n**Next:** on.\n')
    const timeline = (id: string, ...steps: string[]) => JSON.stringify({ title: id, steps })
    proj.cliWith(
      as,
      'task',
      'new',
      'goldens',
      'probe',
      '--file',
      write('probe.json', timeline('probe', 'One', 'Captures 3 and 4', 'Five', 'Check', 'Report')),
    )
    proj.cliWith(as, 'task', 'tick', 'goldens', 'probe', 'One', '--reflection', reflection)
    const said = proj.cliWith(as, 'task', 'log', 'goldens', 'probe', 'captures 3 and 4')
    assert.match(said, /goldens: probe 1 \/ 5 · captures 3 and 4 · just now/)
    const card = cardOf('probe')
    await card.waitFor()
    await becomes(() => card.getAttribute('data-kind'), 'quiet')
    await becomes(() => textOf('probe'), 'probe')
    await becomes(() => metaOf('probe'), 'just now')
    await becomes(() => subOf('probe'), ['1 / 5', 'Captures 3 and 4'])
    await becomes(() => card.evaluate(el => getComputedStyle(el).borderRadius), '8px', 'a card, not a pill')
    // as wide as its lines need, up to 20rem: these short ones leave it narrower
    const width = await card.evaluate(el => el.getBoundingClientRect().width)
    assert.ok(width < 16 * 20 - 40, `as wide as its lines ${width}`)
    // its title and time on one text line: their baselines meet, though their sizes differ
    const base = (sel: string) =>
      card.locator(sel).evaluate(el => {
        const probe = document.createElement('span')
        probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
        el.append(probe)
        const y = probe.getBoundingClientRect().top
        probe.remove()
        return y
      })
    const [title, time] = [await base('.wp-toast-text'), await base('.wp-toast-meta')]
    assert.ok(Math.abs(title - time) < 0.3, `title and time on one baseline ${JSON.stringify({ title, time })}`)
    // the step it is on reads at the title's size; the count and the time are smaller
    const size = (sel: string) => card.locator(sel).evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    const step = await size('.wp-toast-sub')
    await becomes(
      async () => step > (await size('.wp-toast-lead')) && step > (await size('.wp-toast-meta')),
      true,
      'the step larger than count and time',
    )
    // the count at the right, under the time
    const right = (sel: string) => card.locator(sel).evaluate(el => Math.round(el.getBoundingClientRect().right))
    await becomes(() => right('.wp-toast-lead'), () => right('.wp-toast-meta'), 'the count right-aligned under the time')
    const filled = await card.locator('.wp-toast-bar span').evaluate(el => {
      const bar = el.parentElement!.getBoundingClientRect().width
      return Math.round((el.getBoundingClientRect().width / bar) * 100)
    })
    assert.equal(filled, 20, 'its bar a fifth full')
    await becomes(() => page.locator('.wp-progress').count(), 0, 'still nothing in the text')

    // the card stays while it runs, wherever the page is scrolled; a click leaves it there
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    await still()
    await becomes(() => card.isVisible(), true, 'there at the page’s end')
    await shot(page, 'corner-running')
    await becomes(() => card.locator('.wp-toast-dismiss').count(), 0, 'a running card has no ✕')
    await card.click()
    await still()
    await becomes(() => card.isVisible(), true, 'a running one stays after the click')

    // done: the card says so and stays, with its ✕, until that is clicked
    proj.cliWith(as, 'task', 'done', 'goldens', 'probe', 'all 287 checked')
    await until('the done card', async () => (await textOf('probe')) === '✓ probe')
    await becomes(() => subOf('probe'), ['1 / 5', 'all 5 steps done'])
    await becomes(() => card.locator('.wp-toast-bar').getAttribute('data-tone'), 'good')
    await becomes(() => page.locator('#wp-bar [data-toast]').count(), 0, 'not in the bar')
    await becomes(() => card.locator('.wp-toast-dismiss').count(), 1, 'an ended card has a ✕')
    await new Promise(r => setTimeout(r, 6000))
    await becomes(() => card.count(), 1, 'a done card stays past a few seconds')
    await card.locator('.wp-toast-dismiss').click()
    await until('the done card dismissed', async () => (await card.count()) === 0)

    // failed: stays until its ✕, the step it stopped at with the note
    proj.cliWith(as, 'task', 'new', 'goldens', 'disk', '--file', write('disk.json', timeline('disk', 'Copy', 'Verify')))
    proj.cliWith(as, 'task', 'failed', 'goldens', 'disk', 'Docker ran out of disk')
    await until('the copy failed', async () =>
      (await cardOf('disk').count()) && (await textOf('disk')) === '✗ disk' ? true : null,
    )
    await becomes(() => subOf('disk'), ['0 / 2', 'Copy: Docker ran out of disk'])
    await becomes(() => cardOf('disk').locator('.wp-toast-bar').getAttribute('data-tone'), 'bad')
    await shot(page, 'corner-failed')
    // ended, it has a ✕; a click opens its window and the card stays; its ✕ takes it away
    await until('its ✕', () => cardOf('disk').locator('.wp-toast-dismiss').count())
    await cardOf('disk').click()
    await page.locator('[id="task-window:disk"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
    await becomes(() => cardOf('disk').count(), 1, 'the card stays after a click')
    // docked, it is in the page's address, and a reload docks it again
    await becomes(() => page.evaluate(() => location.search), '?dock=task:disk')
    await page.reload()
    await page.locator('[id="task-window:disk"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
    await cardOf('disk').click()
    await page.locator('[id="task-window:disk"]').waitFor({ state: 'detached' })
    await becomes(() => page.evaluate(() => location.search), '', 'undocked: out of the address')
    await cardOf('disk').locator('.wp-toast-dismiss').click()
    await until('the failed card dismissed', async () => (await cardOf('disk').count()) === 0)
    await page.reload()
    await still()
    await becomes(() => card.count(), 0, 'once gone, it stays away')
    await becomes(() => cardOf('disk').count(), 0, 'a failed one dismissed stays away')

    // another: none of its steps ticked yet
    proj.cliWith(as, 'task', 'new', 'goldens', 'build', '--file', write('build.json', timeline('build', 'Stack', 'Images')))
    proj.cliWith(as, 'task', 'log', 'goldens', 'build', 'building the stack')
    await cardOf('build').waitFor()
    await becomes(() => textOf('build'), 'build')
    await becomes(() => subOf('build'), ['0 / 2', 'Stack'])

    // stale: the build has had no update for longer than the project's 4 s; its card says so, and
    // the agent that moved it is nudged once
    await until('the build stale', async () => /^no update \d+ s$/.test(await metaOf('build')) || null, 10000)
    await shot(page, 'corner-stale')
    const nudges = () => proj.events().filter(e => e.type === 'task:stale' && e.data.id === 'build')
    await until('the nudge', () => nudges().length === 1)
    await still()
    assert.equal(nudges().length, 1, 'once, not again within the 15 minutes')
    assert.equal(nudges()[0]!.data.to, 'agent-probe')
    // handed out like an answer to the agent's listen, which ends with it
    const got = proj.cliWith(as, 'listen', '--wait', '--pad', 'goldens')
    assert.match(got, /task:stale/)
    assert.match(got, /build has had no update for/)
    // `workpad status` lists what runs
    assert.match(proj.cliWith(as, 'status'), /running:\n {2}goldens: build 0 \/ 2 · building the stack · .+ \(you\)\n/)
    // moving it (a tick moves it) answers the nudge, and its card moves on
    proj.cliWith(as, 'task', 'tick', 'goldens', 'build', 'Stack', '--reflection', reflection)
    await until('the build moving again', async () => (await subOf('build'))[0] === '1 / 2')
    await becomes(() => subOf('build'), ['1 / 2', 'Images'])
    await becomes(async () => !/no update/.test(await metaOf('build')), true)

    // with a plan, beside the build: a card each (three or more share one, task-toasts.test.ts),
    // the plan's with its title and count
    const plan = path.join(proj.dir, 'plan.json')
    fs.writeFileSync(
      plan,
      JSON.stringify({ title: 'Faster tests', steps: ['Baseline', 'Setup in-process', 'The slowest 15'] }),
    )
    proj.cliWith(as, 'task', 'new', 'goldens', 'faster', '--file', plan)
    proj.cliWith(as, 'task', 'tick', 'goldens', 'faster', 'Baseline', '--reflection', reflection)
    await cardOf('faster').waitFor()
    await becomes(() => textOf('faster'), 'Faster tests')
    await becomes(async () => (await subOf('faster'))[0], '1 / 3')
    await becomes(() => cardOf('build').count(), 1, 'the build keeps its own card beside it')
    await becomes(() => page.locator('.wp-toasts [data-toast=tasks]').count(), 0, 'no shared card for two')
    await shot(page, 'corner-plan')
    assert.deepEqual(errors, [])
    assert.deepEqual(errors, [])
  },
)

test(
  'task: a task list with an ETA says it in the corner, as a time, and past it in orange with how far',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { goldens: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // the page's clock, to move it on to the card's next look at the time (every 10 s)
    await page.clock.install()
    await page.goto(proj.url('goldens'))
    const as = { WORKPAD_AGENT: 'agent-probe' }
    const plan = path.join(proj.dir, 'eta.json')
    fs.writeFileSync(plan, JSON.stringify({ title: 'eta', steps: ['One', 'Two'] }))
    proj.cliWith(as, 'task', 'new', 'goldens', 'eta', '--file', plan)
    const card = page.locator('.wp-toasts [data-toast=task-eta]')
    const meta = card.locator('.wp-toast-meta')
    // the ETA as parts: its label and time, and a chip once it is past
    const eta = () => ({
      label: meta.locator('dt, .wp-part-label').first().textContent({ timeout: 1000 }),
      time: meta.locator('dd, .wp-part-value').first().textContent({ timeout: 1000 }),
      chips: meta.locator('.wp-chip').allTextContents(),
    })
    const colour = (sel: string, prop: 'color' | 'backgroundColor') =>
      card.locator(sel).evaluate((el, p) => getComputedStyle(el)[p as 'color'], prop)
    const clock = (ms: number) => {
      const d = new Date(ms)
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    // without an ETA: the time since it moved
    proj.cliWith(as, 'task', 'log', 'goldens', 'eta', 'starting')
    await card.waitFor()
    await becomes(() => meta.innerText(), 'just now')

    // with one: its time, local, as HH:MM, and not orange
    const logged = Date.now()
    proj.cliWith(as, 'task', 'log', 'goldens', 'eta', 'going', '--eta', '30m')
    await until('the ETA in the corner', async () =>
      [clock(logged + 30 * 60_000), clock(Date.now() + 30 * 60_000)].includes(
        (await meta.locator('dd, .wp-part-value').first().textContent({ timeout: 500 }).catch(() => null)) ?? '',
      )
        ? true
        : null,
    )
    await becomes(() => card.locator('.wp-toast-bar').getAttribute('data-tone'), 'accent')
    const calm = await colour('.wp-toast-meta', 'color')
    assert.notEqual(calm, 'rgb(194, 101, 10)')
    // a line without --eta keeps it
    proj.cliWith(as, 'task', 'log', 'goldens', 'eta', 'still going')
    await until('the line', async () => ((await card.innerText()).includes('ETA') ? true : null))
    await becomes(async () => /^\d\d:\d\d$/.test((await eta().time) ?? ''), true)
    await becomes(() => eta().label, 'ETA')
    await becomes(() => eta().chips, [])

    // past it: how far over, the corner and the bar orange
    proj.cliWith(as, 'task', 'log', 'goldens', 'eta', 'late', '--eta', '1s')
    await onTheClock(page, 'past its ETA', async () =>
      (await eta().chips).length === 1 && /^\d+ (s|min) over$/.test((await eta().chips)[0]!) ? true : null,
    )
    await becomes(() => colour('.wp-toast-meta', 'color'), 'rgb(194, 101, 10)')
    // only the ETA turns orange: the bar and the count keep their colours
    await becomes(() => card.locator('.wp-toast-bar').getAttribute('data-tone'), 'accent')
    await becomes(async () => await colour('.wp-toast-lead', 'color') !== 'rgb(194, 101, 10)', true)
    await shot(page, 'corner-overdue')

    // a new ETA takes it back
    proj.cliWith(as, 'task', 'log', 'goldens', 'eta', 'more time', '--eta', '30m')
    await until('on time again', async () => ((await eta().chips).length === 0 && /^\d\d:\d\d$/.test((await eta().time) ?? '') ? true : null))
    await becomes(() => card.locator('.wp-toast-bar').getAttribute('data-tone'), 'accent')
    assert.deepEqual(errors, [])
  },
)

test(
  'task: the overview shows a running task list as a line on its page’s card, in Active',
  { timeout: 60000 },
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-task-board-')))
    const pageFile = (rel: string, name: string, text: string, hoursAgo: number) => {
      const file = path.join(root, rel, '.workpad', 'pads', `${name}.md`)
      upToDate(path.join(root, rel))
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
      const when = new Date(Date.now() - hoursAgo * 3_600_000)
      fs.utimesSync(file, when, when)
    }
    pageFile('jobs/goldens', 'goldens', '# Goldens\n\nThe probe runs.\n', 6)
    pageFile('jobs/other', 'notes', '# Old notes\n', 6)
    const machine = path.join(root, 'machine')
    fs.mkdirSync(machine)
    fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/jobs/*'] } }))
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
    // the page written hours ago; two task lists moved now, the probe last
    const events = path.join(root, 'jobs/goldens/.workpad/events.ndjson')
    appendEvent(
      events,
      { page: 'goldens', type: 'task:update', data: { id: 'build', note: 'building the stack', state: 'running' } },
      'cli',
      'agent-build',
    )
    appendEvent(
      events,
      {
        page: 'goldens',
        type: 'task:update',
        data: {
          id: 'probe',
          n: 287,
          total: 1413,
          note: 'captures 3 and 4',
          state: 'running',
          plan: { title: 'Probe the captures', step: 'Capture 3' },
        },
      },
      'cli',
      'agent-probe',
    )
    await tab.emulateMedia({ colorScheme: 'dark' })
    await tab.setViewportSize({ width: 1100, height: 600 })
    await tab.goto(`${base}/`)
    const card = tab.locator('.wp-board[data-board=state] .wp-board-active .wp-board-card', { hasText: 'Goldens' })
    await card.waitFor()
    // every running task list has its line, the one moved last first, each across the whole row
    // two lines each: the bar and the title (the plan's first heading, else the id); under it the
    // count and the step it is on (else the note)
    await becomes(() => card.locator('.wp-board-task-title').allInnerTexts(), ['Probe the captures', 'build'])
    // the count a chip of its own, the step text beside it: no mark between them
    await becomes(() => card.locator('.wp-board-task-line > .wp-chip').allInnerTexts(), ['287 / 1,413'])
    await becomes(() => card.locator('.wp-board-task-text').allInnerTexts(), ['Capture 3', 'building the stack'])
    // across the whole row, so a pills column beside the title doesn't cut its note short
    await becomes(
      () =>
        card
          .locator('.wp-board-task')
          .first()
          .evaluate(e => [getComputedStyle(e).gridColumnStart, getComputedStyle(e).gridColumnEnd]),
      ['1', '-1'],
    )
    await becomes(() => card.locator('.wp-board-task-bar > span').getAttribute('style'), 'width:20.3%')
    await becomes(
      async () => /\/goldens\?dock=task:probe$/.test((await card.locator('a.wp-board-task').first().getAttribute('href')) ?? ''),
      true,
      'the line links to the task list on the page',
    )
    await becomes(
      () => tab.locator('.wp-board[data-board=state] .wp-board-quiet .wp-board-card', { hasText: 'Old notes' }).count(),
      1,
      'a page without work running, as old, is quiet',
    )
    await shot(tab, 'overview-card', '.wp-board[data-board=state] .wp-board-active')
    // a click on the line opens the page with its window docked
    await card.locator('.wp-board-task-text').first().click()
    await tab.waitForURL(/\/goldens\?dock=task:probe$/)
    await tab.locator('[id="task-window:probe"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
    await tab.goto(`${base}/`)
    // running for hours without a word: still active, however long ago the page changed; greyed
    const old = new Date(Date.now() - 5 * 3_600_000).toISOString()
    fs.writeFileSync(events, fs.readFileSync(events, 'utf8').replace(/"ts":"[^"]+"/, `"ts":"${old}"`))
    await tab.reload()
    await card.waitFor()
    // (the first event in the log is the build's)
    await becomes(
      async () => await card.locator('.wp-board-task', { hasText: 'build' }).getAttribute('data-stale') !== null,
      true,
    )
    // done: no line, and it goes by its age again
    appendEvent(
      events,
      {
        page: 'goldens',
        type: 'task:update',
        data: { id: 'probe', n: 1413, total: 1413, note: 'all', state: 'done' },
      },
      'cli',
      'agent-probe',
    )
    appendEvent(
      events,
      { page: 'goldens', type: 'task:update', data: { id: 'build', note: 'built', state: 'done' } },
      'cli',
      'agent-build',
    )
    await tab.reload()
    await tab.locator('.wp-board-card', { hasText: 'Goldens' }).first().waitFor()
    await becomes(() => tab.locator('.wp-board-task').count(), 0)
    // three running: said together on one line, as the page's corner card says them (state.ts together):
    // a bar of all their steps across the row, how many, the newest; folded, its chevron at the end
    for (const id of ['lint', 'docs', 'deploy']) {
      appendEvent(events, { page: 'goldens', type: 'task:update', data: { id, note: id, state: 'running' } }, 'cli', `agent-${id}`)
      await new Promise(r => setTimeout(r, 5))
    }
    await tab.reload()
    await card.waitFor()
    await becomes(() => card.locator('.wp-board-task').count(), 0, 'no line of its own for each')
    const fold = card.locator('details.wp-board-tasks')
    const line = fold.locator('summary')
    await becomes(() => line.locator('.wp-board-task-title').innerText(), '3 task lists')
    await becomes(() => line.locator('.wp-board-task-text').innerText(), 'newest: deploy')
    await becomes(() => line.getAttribute('aria-expanded'), 'false')
    await becomes(() => fold.locator('.wp-board-task-row').first().isVisible(), false)
    // the bar as wide as the row's content, not a task line's short one
    await becomes(
      () =>
        card.evaluate(li => {
          const s = getComputedStyle(li)
          const content = li.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
          return Math.round(li.querySelector('summary > .wp-board-tasks-bar')!.getBoundingClientRect().width - content)
        }),
      0,
    )
    // a segment of it per task list, the newest first: without a count, one step's room and empty
    const segments = () =>
      line.locator('.wp-board-tasks-segment').evaluateAll(els =>
        els.map(e => [getComputedStyle(e).flexGrow, (e.firstElementChild as HTMLElement).style.width]),
      )
    await becomes(segments, [['1', '0%'], ['1', '0%'], ['1', '0%']])
    // the pad's fold chevron, at the end of the line, turned as the fold is
    const chevron = () =>
      line.evaluate(el => {
        const s = getComputedStyle(el, '::before')
        const box = el.getBoundingClientRect()
        const head = el.querySelector('.wp-board-task-head')!.getBoundingClientRect()
        return { mask: s.maskImage.startsWith('url('), rotate: s.rotate, end: box.right - head.right > 0 }
      })
    await becomes(chevron, { mask: true, rotate: 'none', end: true })
    // a click unfolds a line each, the newest first, and the chevron turns
    await line.click()
    await becomes(() => line.getAttribute('aria-expanded'), 'true')
    await becomes(() => fold.locator('.wp-board-task-row .wp-board-task-title').allInnerTexts(), ['deploy', 'docs', 'lint'])
    await becomes(async () => (await chevron()).rotate, '90deg')
    await shot(tab, 'overview-tasks-together', '.wp-board[data-board=state] .wp-board-active')
    // a live update writes the row anew and keeps it unfolded
    appendEvent(
      events,
      { page: 'goldens', type: 'task:update', data: { id: 'lint', n: 1, total: 4, note: 'lint', state: 'running' } },
      'cli',
      'agent-lint',
    )
    await becomes(() => line.locator('.wp-chip').innerText(), '1 / 4')
    // its segment as wide as its 4 steps, a quarter filled
    await becomes(segments, [['4', '25%'], ['1', '0%'], ['1', '0%']])
    await becomes(() => line.locator('.wp-board-task-text').innerText(), 'newest: lint')
    await becomes(() => fold.evaluate(d => (d as HTMLDetailsElement).open), true)
    await becomes(() => line.getAttribute('aria-expanded'), 'true')
    await becomes(() => fold.locator('.wp-board-task-row .wp-board-task-title').allInnerTexts(), ['lint', 'deploy', 'docs'])
    // a button to the keyboard: Enter folds it, Space unfolds it again
    await line.focus()
    await tab.keyboard.press('Enter')
    await becomes(() => line.getAttribute('aria-expanded'), 'false')
    await becomes(() => fold.locator('.wp-board-task-row').first().isVisible(), false)
    await tab.keyboard.press('Space')
    await becomes(() => line.getAttribute('aria-expanded'), 'true')
    // and a click folds it
    await line.click()
    await becomes(() => line.getAttribute('aria-expanded'), 'false')
    assert.deepEqual(errors, [])
  },
)
