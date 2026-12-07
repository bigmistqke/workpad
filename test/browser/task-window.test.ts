// A task list's window: a click on its toast opens it, docked, with its plan as the page renders it
// (the timeline, the `:when` stamps, the "How it went" details), its title the plan's first heading.
// A tick updates it live; it is still docked after a reload; ✕ closes it and the toast opens it
// again. It has no ↖: it exists only while docked. Without a plan, its count and note.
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

test('task window: the toast docks it, a tick updates it, it stays after a reload, ✕ closes it', { timeout: 90000 }, async t => {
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
  proj.cli('task', 'move', 'goldens', 'faster', 'starting')
  proj.cli('task', 'move', 'goldens', 'plain', '3/10', 'the third')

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
  assert.ok(await docked.locator('.wp-dock-close').isVisible(), 'its ✕')
  assert.equal(await docked.locator('.wp-dock-goto').isVisible(), false, 'no ↖')
  assert.equal(await page.locator('.wp-dock-place').isVisible(), false, 'no place on the page')
  // a link to the task list still names its toast, not the window
  assert.equal(await page.locator('[id="task:faster"]').count(), 0)

  // a tick: live, its `:when` and "How it went"
  proj.cli('task', 'tick', 'goldens', 'faster', 'Setup in-process', '--reflection', reflection)
  await until('the tick', () => docked.locator('details summary', { hasText: 'How it went' }).count())
  assert.equal(await docked.locator('time.wp-tl-when').count(), 1, 'its :when')
  if (process.env.TASK_SHOTS) {
    fs.mkdirSync(process.env.TASK_SHOTS, { recursive: true })
    await page.screenshot({ path: path.join(process.env.TASK_SHOTS, 'task-window.png') })
  }

  // a reload: still docked, as it was
  await page.reload()
  await docked.waitFor({ state: 'visible' })
  await until('its steps again', () => docked.locator('details summary', { hasText: 'How it went' }).count())

  // ✕: gone, and the toast opens it again
  await docked.locator('.wp-dock-close').click()
  await until('closed', async () => ((await win.count()) === 0 ? true : null))
  await page.reload()
  await page.locator('.wp-toasts [data-toast=task-faster]').waitFor()
  assert.equal(await win.count(), 0, 'not back after a reload once closed')
  await page.locator('.wp-toasts [data-toast=task-faster]').click()
  await docked.waitFor({ state: 'visible' })

  // without a plan: its count and its note
  await page.locator('.wp-toasts [data-toast=task-plain]').click()
  const plain = page.locator('[id="task-window:plain"][data-wp-docked]:popover-open')
  await plain.waitFor({ state: 'visible' })
  assert.equal(await plain.locator('.wp-window-title').textContent(), 'plain')
  await until('its count and note', async () => ((await plain.locator('.wp-window-body').innerText()).trim() === '3/10 the third' ? true : null))
  assert.equal(await win.count(), 0, 'one at a time: the other one closed')
  assert.deepEqual(errors, [])
})
