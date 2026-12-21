// Task lists in the corner: one or two have a card each; three or more share one card that counts
// them and unfolds, on a click, the list of them above it. A row docks that task list's window and
// folds the list back. A failed one turns the card to the alert colour and names it, until the
// reader opened it; an ended one opened leaves, and with two left they have a card each again.
// With TASK_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, until } from './project.ts'

const shot = async (page: Page, name: string) => {
  if (!process.env.TASK_SHOTS) return
  fs.mkdirSync(process.env.TASK_SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(process.env.TASK_SHOTS, `${name}.png`) })
}

const PAGE = `# Goldens

What the page says.
`

test('task toasts: one card for three or more task lists, unfolding to rows that dock their window', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { goldens: PAGE } })
  const { browser: b, page, errors } = await browser()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-toasts-'))
  t.after(async () => {
    await b.close()
    await proj.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const plan = (id: string, title: string, steps: string[]) => {
    const file = path.join(tmp, `${id}.json`)
    fs.writeFileSync(file, JSON.stringify({ title, steps }))
    proj.cli('task', 'new', 'goldens', id, '--file', file)
  }

  await page.setViewportSize({ width: 1000, height: 800 })
  plan('alpha', 'Alpha work', ['One', 'Two'])
  proj.cli('task', 'log', 'goldens', 'alpha', 'going')
  await page.goto(proj.url('goldens'))

  // one task list: its own card, as ever
  const own = (id: string) => page.locator(`.wp-toasts [data-toast=task-${id}]`)
  await own('alpha').waitFor()
  await becomes(() => page.locator('.wp-toasts [data-toast=tasks]').count(), 0, 'no shared card for one')

  // two: a card each, still
  plan('beta', 'Beta work', ['Stack', 'Images', 'Push'])
  proj.cli('task', 'log', 'goldens', 'beta', 'building')
  await own('beta').waitFor()
  await becomes(() => own('alpha').count(), 1)
  await becomes(() => page.locator('.wp-toasts [data-toast=tasks]').count(), 0, 'no shared card for two')

  // four: one card, counting them, naming the one moved last
  plan('delta', 'Delta work', ['Read', 'Write'])
  proj.cli('task', 'log', 'goldens', 'delta', 'reading')
  plan('gamma', 'Gamma work', ['Copy', 'Verify'])
  proj.cli('task', 'log', 'goldens', 'gamma', 'copying')
  const card = page.locator('.wp-toasts [data-toast=tasks]')
  await card.waitFor()
  await becomes(() => page.locator('.wp-toasts [data-toast^=task-]').count(), 0, 'no card of its own each')
  await becomes(card.locator('.wp-toast-text'), '4 task lists')
  await becomes(() => card.locator('.wp-toast-meta .wp-chip').allTextContents(), ['4 running'])
  await becomes(card.locator('.wp-toast-words'), 'newest: Gamma work')
  await becomes(card.locator('.wp-toast-lead'), 'just now')
  await becomes(() => card.getAttribute('data-kind'), 'quiet')
  await becomes(() => card.locator('.wp-toast-bar').count(), 1, 'a progress bar')

  // folded: no rows; a click unfolds them above the card, each its title and count
  const rows = page.locator('.wp-toasts .wp-task-rows')
  await becomes(() => rows.isVisible(), false, 'folded at first')
  await card.click()
  await becomes(() => rows.isVisible(), true, 'unfolded')
  const row = (id: string) => rows.locator(`[data-task="${id}"]`)
  await becomes(
    () => rows.locator('.wp-task-row').evaluateAll(els => els.map(el => [el.querySelector('.wp-task-row-title')?.textContent, el.querySelector('.wp-task-row-count')?.textContent])),
    [
      ['Alpha work', '0 / 2'],
      ['Beta work', '0 / 3'],
      ['Delta work', '0 / 2'],
      ['Gamma work', '0 / 2'],
    ],
  )
  await becomes(
    async () => (await rows.boundingBox())!.y + (await rows.boundingBox())!.height <= (await card.boundingBox())!.y,
    true,
    'the rows above the card',
  )
  await shot(page, 'tasks-unfolded')
  // a click again folds them
  await card.click()
  await becomes(() => rows.isVisible(), false, 'folded again')

  // a row docks its task list's window, and the list folds back; that row is marked docked
  await card.click()
  await row('beta').click()
  const docked = (id: string) => page.locator(`[id="task-window:${id}"][data-wp-docked]:popover-open`)
  await docked('beta').waitFor({ state: 'visible' })
  await becomes(() => rows.isVisible(), false, 'folded after the row')
  await until('the row marked docked', async () => ((await row('beta').getAttribute('data-task-docked')) === '' ? true : null))
  await becomes(() => rows.locator('[data-task-docked]').count(), 1)
  // the docked one's row again: undocked
  await card.click()
  await row('beta').click()
  await until('undocked by its row', async () => ((await page.locator('[id="task-window:beta"]').count()) === 0 ? true : null))

  // a failed one: the card in the alert colour, naming it
  proj.cli('task', 'failed', 'goldens', 'gamma', 'out of disk')
  await becomes(() => card.getAttribute('data-kind'), 'alert')
  await becomes(card.locator('.wp-toast-words'), 'Gamma work failed')
  await becomes(() => card.locator('.wp-toast-meta .wp-chip').allTextContents(), ['3 running', '1 ended'])
  // the page's own --bad, as a colour
  const bad = () =>
    card.evaluate(el => {
      const probe = el.appendChild(document.createElement('i'))
      probe.style.color = 'var(--bad)'
      const rgb = getComputedStyle(probe).color
      probe.remove()
      return rgb
    })
  await becomes(() => card.evaluate(el => getComputedStyle(el).backgroundColor), bad, 'the card in the alert colour')
  await shot(page, 'tasks-failed')
  await becomes(row('gamma').locator('.wp-task-row-count'), 'failed')
  // no ✗ on the card: an ended one is put away from its row's ✕, which a running one has none of
  await becomes(() => card.locator('.wp-toast-icon').count(), 0, 'no icon on the shared card')
  await card.click()
  await becomes(() => row('gamma').locator('xpath=following-sibling::button[contains(@class,"wp-task-row-dismiss")]').isVisible(), true, "the failed one's ✕")
  await becomes(() => row('beta').locator('xpath=following-sibling::button[contains(@class,"wp-task-row-dismiss")]').isVisible(), false, 'no ✕ on a running one')
  await card.click()
  // opened, it is seen: the card quiet again, and the failed one gone from it
  await card.click()
  await row('gamma').click()
  await docked('gamma').waitFor({ state: 'visible' })
  await becomes(() => card.getAttribute('data-kind'), 'quiet')
  await becomes(card.locator('.wp-toast-text'), '3 task lists')
  await becomes(() => row('gamma').count(), 0, 'the seen failed one left')

  // a done one leaves the colour as it is
  proj.cli('task', 'done', 'goldens', 'alpha', 'all done')
  await becomes(() => card.locator('.wp-toast-meta .wp-chip').allTextContents(), ['2 running', '1 ended'])
  await becomes(() => card.getAttribute('data-kind'), 'quiet')
  await becomes(row('alpha').locator('.wp-task-row-count'), 'done')

  // its ✕ puts it away unopened: two task lists left, a card each again
  await card.click()
  await row('alpha').locator('xpath=following-sibling::button[contains(@class,"wp-task-row-dismiss")]').click()
  await becomes(() => page.locator('[id="task-window:alpha"]').count(), 0, 'not opened')
  await own('beta').waitFor()
  await own('delta').waitFor()
  await becomes(() => card.count(), 0, 'no shared card for two')

  // a reload: the seen ones stay away
  await page.reload()
  await own('beta').waitFor()
  await becomes(() => page.locator('.wp-toasts [data-toast^=task]').count(), 2, 'only the running ones')
  assert.deepEqual(errors, [])
})
