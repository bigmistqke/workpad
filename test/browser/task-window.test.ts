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
import { browser, project, until } from './project.ts'

const PAGE = `# Goldens

What the page says.
`

const PLAN = `# Faster tests

:::timeline
- [ ] Setup in-process

  Commands a test runs go to one host process per file.
- [ ] The slowest 15

  Look at the tests over 15 s.
:::
`

const REFLECTION = `**Happened:** commands 28.2 s → 3.7 s on 3 files.
**Why different:** the server start, 460 ms a test, is left.
**Next:** the slowest 15.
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
  const plan = path.join(tmp, 'plan.md')
  const reflection = path.join(tmp, 'reflection.md')
  fs.writeFileSync(plan, PLAN)
  fs.writeFileSync(reflection, REFLECTION)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')
  fs.writeFileSync(path.join(tmp, 'other.md'), '# Other work\n\n:::timeline\n- [ ] Only step\n:::\n')
  proj.cli('task', 'new', 'goldens', 'other', '--file', path.join(tmp, 'other.md'))
  proj.cli('task', 'log', 'goldens', 'other', 'going')

  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.waitFor()
  const win = page.locator('[id="task-window:faster"]')
  const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  assert.equal(await win.count(), 0, 'no window before the click')

  // the click: the window, docked, named by the plan's heading, with its steps
  await card.click()
  await docked.waitFor({ state: 'visible' })
  assert.equal(await win.locator('.wp-window-title').textContent(), 'Faster tests')
  await until('its steps', async () => (await docked.innerText()).includes('The slowest 15') || null)
  assert.ok(await docked.getByText('Setup in-process').isVisible())
  // its title is in its bar, not again in its body
  assert.equal(await docked.locator('.wp-window-body').getByText('Faster tests').count(), 0)
  assert.ok(await docked.locator('.wp-dock-close').isVisible(), 'its ✕')
  assert.equal(await docked.locator('.wp-dock-goto').isVisible(), false, 'no ↖')
  assert.equal(await page.locator('.wp-dock-place').isVisible(), false, 'no place on the page')
  // its card marked docked, and the card's progress line along the window's bottom edge
  await until('the card marked docked', async () => ((await card.getAttribute('data-task-docked')) === '' ? true : null))
  const edges = await docked.evaluate(w => {
    const line = w.querySelector(':scope > .wp-toast-bar')
    return line && { line: line.getBoundingClientRect().bottom, win: w.getBoundingClientRect().bottom }
  })
  assert.ok(edges && Math.abs(edges.line - edges.win) < 2, `the line at the window's bottom (${JSON.stringify(edges)})`)
  // a link to the task list still names its toast, not the window
  assert.equal(await page.locator('[id="task:faster"]').count(), 0)

  // a tick: live, its `:when` and "How it went", shown, not folded
  proj.cli('task', 'tick', 'goldens', 'faster', 'Setup in-process', '--reflection', reflection)
  await until('the tick', () => docked.locator('.wp-task-reflection').count())
  assert.equal(await docked.locator('details summary', { hasText: 'How it went' }).count(), 0, 'not folded')
  // the line logged while on that step, folded under it; the tick's own update is no line
  assert.equal(await docked.locator('details.wp-task-log').count(), 1, 'one log')
  assert.equal(await docked.locator('details.wp-task-log summary').textContent(), 'Log (1)')
  assert.match((await docked.locator('details.wp-task-log').textContent()) ?? '', /starting/)
  assert.equal(await docked.locator('time.wp-tl-when').count(), 1, 'its :when')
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
  assert.equal(await win.count(), 0, 'not back after a reload once closed')
  await page.locator('.wp-toasts [data-toast=task-faster]').click()
  await docked.waitFor({ state: 'visible' })

  // one at a time: another task list's window takes its place
  await page.locator('.wp-toasts [data-toast=task-other]').click()
  const other = page.locator('[id="task-window:other"][data-wp-docked]:popover-open')
  await other.waitFor({ state: 'visible' })
  assert.equal(await other.locator('.wp-window-title').textContent(), 'Other work')
  await until('its step', async () => ((await other.locator('.wp-window-body').innerText()).includes('Only step') ? true : null))
  await until('the other one closed', async () => ((await win.count()) === 0 ? true : null))

  // a click on the toast of the docked one again: undocked, and gone
  await page.locator('.wp-toasts [data-toast=task-other]').click()
  await until('undocked by its toast', async () =>
    (await page.locator('[id="task-window:other"]').count()) === 0 ? true : null,
  )
  assert.equal(await page.locator('.wp-toasts [data-task-docked]').count(), 0, 'no card marked docked')
  assert.deepEqual(errors, [])
})
