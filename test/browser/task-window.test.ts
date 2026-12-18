// A task list's window: a click on its toast opens it, docked, with its plan as the page renders it
// (the timeline, the `:when` stamps, "How it went" as a small table, the log folded per step), its title the plan's first heading,
// in its bar and not again in its body. A tick updates it live; it is still docked after a reload; ✕
// closes it and the toast opens it again. It has no ↖: it exists only while docked, one at a time.
// With TASK_SHOTS set to a folder, a screenshot of the docked window lands there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'

const PAGE = `# Goldens

What the page says.
`

const PLAN = JSON.stringify({ title: 'Faster tests', steps: ['Setup in-process', 'The slowest 15'] })

const REFLECTION = `**Happened:**
- commands 28.2 s → 3.7 s on 3 files.
- the setup runs in-process.
**Why different:** the server start, 460 ms a test, is left.
**Next:** the slowest 15, a card reading <title> · ended & done.
`

test('task window: the toast docks it, a tick updates it, it stays after a reload, ✕ or the toast again closes it', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { goldens: PAGE } })
  const { browser: b, page, errors } = await browser()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-window-'))
  t.after(async () => {
    await b.close()
    await proj.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const plan = path.join(tmp, 'plan.json')
  const reflection = path.join(tmp, 'reflection.md')
  fs.writeFileSync(plan, PLAN)
  fs.writeFileSync(reflection, REFLECTION)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')

  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.waitFor()
  const win = page.locator('[id="task-window:faster"]')
  const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  await becomes(() => win.count(), 0, 'no window before the click')

  // the click: the window, docked, named by the plan's heading, with its steps
  await card.click()
  await docked.waitFor({ state: 'visible' })
  await becomes(win.locator('.wp-window-title'), 'Faster tests')
  await until('its steps', async () => (await docked.innerText()).includes('The slowest 15') || null)
  await becomes(() => docked.getByText('Setup in-process').isVisible(), true)
  // its title is in its bar, not again in its body
  await becomes(() => docked.locator('.wp-window-body').getByText('Faster tests').count(), 0)
  await becomes(() => docked.locator('.wp-dock-close').isVisible(), true, 'its ✕')
  await becomes(() => docked.locator('.wp-dock-goto').isVisible(), false, 'no ↖')
  await becomes(() => page.locator('.wp-dock-place').isVisible(), false, 'no place on the page')
  // its card marked docked, and the card's progress line directly under the window's bar
  await until('the card marked docked', async () => ((await card.getAttribute('data-task-docked')) === '' ? true : null))
  const edges = await docked.evaluate(w => {
    const line = w.querySelector(':scope > .wp-toast-bar')
    const bar = w.querySelector(':scope > .wp-window-bar')
    return line && bar && { line: line.getBoundingClientRect().top, bar: bar.getBoundingClientRect().bottom }
  })
  assert.ok(edges && Math.abs(edges.line - edges.bar) < 1, `the line under the window's bar (${JSON.stringify(edges)})`)
  // a link to the task list still names its toast, not the window
  await becomes(() => page.locator('[id="task:faster"]').count(), 0)

  // a tick: live, its `:when` and its "Debrief", a small table in its own fold
  proj.cli('task', 'tick', 'goldens', 'faster', 'Setup in-process', '--reflection', reflection)
  await until('the tick', () => docked.locator('.wp-task-reflection').count())
  await becomes(docked.locator('details.wp-task-went summary'), 'Debrief')
  // a part with a list under it (Happened): one list of its items, not a list a line
  await becomes(() => docked.locator('.wp-task-reflection > ul > li').count(), 2, 'its list items')
  await becomes(() => docked.locator('.wp-task-reflection > ul').count(), 1, 'one list')
  // HTML in a reflection is text: a <title> in it swallows no step after it
  await becomes(() => docked.locator('.wp-tl-step').count(), 2, 'both steps')
  await becomes(async () => /<title> · ended & done/.test((await docked.locator('.wp-task-reflection').textContent()) ?? ''), true)
  // the line logged while on that step, folded under it; the tick's own update is no line
  const log = docked.locator('details.wp-task-log:not(.wp-task-went)')
  await becomes(() => log.count(), 1, 'one log')
  await becomes(log.locator('summary'), 'Log (1)')
  await becomes(async () => /starting/.test((await log.textContent()) ?? ''), true)
  await becomes(() => docked.locator('time.wp-tl-when').count(), 1, 'its :when')
  if (process.env.TASK_SHOTS) {
    fs.mkdirSync(process.env.TASK_SHOTS, { recursive: true })
    await page.screenshot({ path: path.join(process.env.TASK_SHOTS, 'task-window.png') })
  }

  // a reload: still docked, as it was
  await page.reload()
  await docked.waitFor({ state: 'visible' })
  await until('its steps again', () => docked.locator('.wp-task-reflection').count())

  // ✕: gone, and the toast opens it again
  await docked.locator('.wp-dock-close').click()
  await until('closed', async () => ((await win.count()) === 0 ? true : null))
  await page.reload()
  await page.locator('.wp-toasts [data-toast=task-faster]').waitFor()
  await becomes(() => win.count(), 0, 'not back after a reload once closed')
  await page.locator('.wp-toasts [data-toast=task-faster]').click()
  await docked.waitFor({ state: 'visible' })

  // one at a time: another task list's window takes its place. With two, each has its own card
  // (three or more share one, task-toasts.test.ts)
  fs.writeFileSync(path.join(tmp, 'other.json'), JSON.stringify({ title: 'Other work', steps: ['Only step'] }))
  proj.cli('task', 'new', 'goldens', 'other', '--file', path.join(tmp, 'other.json'))
  proj.cli('task', 'log', 'goldens', 'other', 'going')
  const otherCard = page.locator('.wp-toasts [data-toast=task-other]')
  await otherCard.click()
  const other = page.locator('[id="task-window:other"][data-wp-docked]:popover-open')
  await other.waitFor({ state: 'visible' })
  await becomes(other.locator('.wp-window-title'), 'Other work')
  await until('its step', async () => ((await other.locator('.wp-window-body').innerText()).includes('Only step') ? true : null))
  await until('the other one closed', async () => ((await win.count()) === 0 ? true : null))

  // a click on the docked one's card again: undocked, and gone
  await otherCard.click()
  await until('undocked by its toast', async () =>
    (await page.locator('[id="task-window:other"]').count()) === 0 ? true : null,
  )
  await becomes(() => page.locator('.wp-toasts [data-task-docked]').count(), 0, 'no card marked docked')
  assert.deepEqual(errors, [])
})

// A long plan, step 6 current: docking opens the window scrolled so that step is in the middle of
// the dock (its own scroller; the page stays where it is), by the toast and by `?dock=` on load, and
// a tick never scrolls it again.
async function longPlan(t: import('node:test').TestContext) {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} of what the page says.`).join('\n\n')
  const steps = Array.from({ length: 10 }, (_, i) => `Step number ${i + 1}`)
  const plan = JSON.stringify({ title: 'Long plan', description: filler(14), steps })
  const proj = await project({ pages: { goldens: `# Goldens\n\n${filler(60)}\n` } })
  const { browser: b, page, errors } = await browser()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-centre-'))
  t.after(async () => {
    await b.close()
    await proj.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  fs.writeFileSync(path.join(tmp, 'plan.json'), plan)
  const reflection = path.join(tmp, 'reflection.md')
  fs.writeFileSync(reflection, REFLECTION)
  proj.cli('task', 'new', 'goldens', 'long', '--file', path.join(tmp, 'plan.json'))
  proj.cli('task', 'log', 'goldens', 'long', 'going')
  for (let i = 1; i <= 5; i++) proj.cli('task', 'tick', 'goldens', 'long', `Step number ${i}`, '--reflection', reflection)

  const docked = page.locator('[id="task-window:long"][data-wp-docked]:popover-open')
  const offset = () =>
    docked.evaluate(w => {
      const body = w.querySelector('.wp-window-body')!
      const step = body.querySelector('[aria-current="step"]')!
      const b = body.getBoundingClientRect()
      const s = step.getBoundingClientRect()
      return {
        text: step.textContent ?? '',
        off: s.top + s.height / 2 - (b.top + b.height / 2),
        scrolled: body.scrollTop,
        scrollable: body.scrollHeight > body.clientHeight,
      }
    })
  const centred = async (how: string) => {
    await docked.waitFor({ state: 'visible' })
    await until('its steps', async () => ((await docked.locator('[aria-current="step"]').count()) ? true : null))
    await until(`${how}: centred`, async () => (Math.abs((await offset()).off) < 40 ? true : null))
    const o = await offset()
    assert.ok(o.scrollable && o.scrolled > 0, `${how}: scrolled (${JSON.stringify(o)})`)
    assert.match(o.text, /Step number 6/)
  }
  await page.setViewportSize({ width: 1000, height: 700 })
  return { proj, page, errors, docked, offset, centred, reflection }
}

test('task window: it opens with the current step centred in the dock, and a tick does not scroll it', { timeout: 90000 }, async t => {
  const { proj, page, errors, offset, centred, reflection } = await longPlan(t)
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-long]')
  await card.waitFor()
  await page.evaluate(() => window.scrollTo(0, 300))
  const before = await page.evaluate(() => window.scrollY)
  assert.equal(before, 300)
  await card.click()
  await centred('by the toast')
  await becomes(() => page.evaluate(() => window.scrollY), before, 'the page did not scroll')

  // a reload with its address: the same
  await page.goto(proj.url('goldens') + '?dock=task:long')
  await centred('by ?dock=')
  if (process.env.TASK_SHOTS) await page.screenshot({ path: path.join(process.env.TASK_SHOTS, 'task-window-long.png') })

  // a tick moves the current step; the dock stays where it is
  const here = (await offset()).scrolled
  proj.cli('task', 'tick', 'goldens', 'long', 'Step number 6', '--reflection', reflection)
  await until('the tick drawn', async () => (/Step number 7/.test((await offset()).text) ? true : null))
  await becomes(async () => (await offset()).scrolled, here, 'a tick does not scroll')
  assert.deepEqual(errors, [])
})

test("task window: a details the reader opened stays open, the same element, when the task list moves on", { timeout: 90000 }, async t => {
  const proj = await project({ pages: { goldens: PAGE } })
  const { browser: b, page, errors } = await browser()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-window-'))
  t.after(async () => {
    await b.close()
    await proj.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const plan = path.join(tmp, 'plan.json')
  fs.writeFileSync(plan, PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')
  proj.cli('task', 'log', 'goldens', 'faster', 'commands in one process')

  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('goldens'))
  await page.locator('.wp-toasts [data-toast=task-faster]').click()
  const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  const log = docked.locator('details.wp-task-log').first()
  await log.waitFor()
  // the reader opens the step's log, and it is marked to tell it from one drawn anew
  await log.locator('summary').click()
  await becomes(() => log.evaluate(d => (d as HTMLDetailsElement).open), true)
  await log.evaluate(d => ((d as HTMLElement & { kept?: boolean }).kept = true))

  // the task list moves on: another line in the log, the window drawn again
  proj.cli('task', 'log', 'goldens', 'faster', 'the slowest tests next')
  await becomes(() => docked.locator('details.wp-task-log').first().innerText().then(t => t.includes('the slowest tests next')), true, 'the new line shows')
  await becomes(
    () => docked.locator('details.wp-task-log').first().evaluate(d => ({ open: (d as HTMLDetailsElement).open, kept: (d as HTMLElement & { kept?: boolean }).kept === true })),
    { open: true, kept: true },
    'the opened log stays open, the same element',
  )
  assert.deepEqual(errors, [])
})
