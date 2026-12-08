// The `::tasklist{id=…}` block: a task list drawn in place on its page, as its docked window draws it
// (its bar, its progress line, its steps), live as it is planned and ticked, with the page's file
// left as it is. Its corner card shows only while the block is out of view; a click on the card goes
// docks the block's own window (`?dock=task:<id>`), the page left where it is. A page without the
// block keeps its card, and a click on it docks the window, as before. With TASK_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, still, until } from './project.ts'

const SHOTS = process.env.TASK_SHOTS
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')

const PAGE = `# Goldens

## The plan

The goldens get faster, in four steps.

::tasklist{id=faster}

Then we cut the release.

${filler}
`

const PLAN = `# Faster tests

:::timeline
- [ ] Baseline

  Time the whole suite on main.
- [ ] Setup in-process

  Commands a test runs go to one host process per file.
- [ ] Parallel files
- [ ] Measure again
:::
`

const REFLECTION = `**Happened:** done.
**Why different:** it was not.
**Next:** on.
`

test(
  'tasklist: the block draws the task list in place, live; its card only while it is out of view, a click docks its window',
  { timeout: 90000 },
  async t => {
    const proj = await project({ pages: { goldens: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const write = (name: string, text: string) => {
      const file = path.join(proj.dir, name)
      fs.writeFileSync(file, text)
      return file
    }
    const plan = write('plan.md', PLAN)
    const reflection = write('reflection.md', REFLECTION)
    const pageFile = path.join(proj.dir, '.workpad', 'pages', 'goldens.md')
    const text = fs.readFileSync(pageFile, 'utf8')

    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto(proj.url('goldens'))
    const block = page.locator('section.wp-tasklist[data-task=faster]')
    const win = block.locator('.wp-task-window')
    const card = page.locator('.wp-toasts [data-toast=task-faster]')

    // before its plan: a quiet line, in place
    await block.locator('.wp-tasklist-empty').waitFor()
    assert.equal(await block.getAttribute('id'), 'tasklist:faster')
    assert.equal(await win.locator('.wp-window-title').textContent(), 'faster')

    // planned: it fills in, live, named by the plan's heading, its steps under it
    proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
    await until('its steps', async () => (await win.innerText()).includes('Parallel files') || null)
    assert.equal(await win.locator('.wp-window-title').textContent(), 'Faster tests')
    assert.equal(await block.locator('.wp-tasklist-empty').count(), 0)
    assert.equal(await win.locator('.wp-window-body').getByText('Faster tests').count(), 0, 'its title only in its bar')

    // ticked: drawn again, live, with how it went and its progress line; the page's file untouched
    proj.cli('task', 'tick', 'goldens', 'faster', 'Baseline', '--reflection', reflection)
    proj.cli('task', 'tick', 'goldens', 'faster', 'Setup in-process', '--reflection', reflection)
    proj.cli('task', 'log', 'goldens', 'faster', 'splitting the files')
    await until('the ticks in the block', async () => (await win.locator('.wp-task-went').count()) === 2 || null)
    const filled = () =>
      win.locator(':scope > .wp-toast-bar span').evaluate(el => {
        const bar = el.parentElement!.getBoundingClientRect().width
        return Math.round((el.getBoundingClientRect().width / bar) * 100)
      })
    await until('half full', async () => (await filled()) === 50 || null)
    assert.equal(fs.readFileSync(pageFile, 'utf8'), text, 'a tick never touches the page')

    // the card: there in the log, but hidden while the block is in view
    await card.waitFor({ state: 'attached' })
    await still()
    assert.equal(await card.isVisible(), false, 'no card while the block is in view')
    await shot(page, 'tasklist-block')

    // scrolled away: the card shows
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    await until('the card shown', () => card.isVisible() || null)
    assert.equal(await page.evaluate(() => location.hash), '')
    await shot(page, 'tasklist-card')

    // a click on it docks the block's own window, as its dock button does: ?dock= says so, and the page
    // doesn't move: what is in view stays where it is (the block, above, gets shorter as its window
    // lifts out, so scrollY follows it; a jump to the block would move it all)
    const inView = () =>
      page.evaluate(() => {
        const p = [...document.querySelectorAll('#wp-main p')].find(el => el.getBoundingClientRect().top > 100)!
        return { text: p.textContent, top: Math.round(p.getBoundingClientRect().top) }
      })
    const before = await inView()
    await card.click()
    const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
    await docked.waitFor({ state: 'visible' })
    assert.equal(await page.locator('[id="task-window:faster"]').count(), 1, "the block's window, no other")
    assert.equal(await block.locator('[id="task-window:faster"]').count(), 1, 'docked from its place in the block')
    await until('the address says so', async () => (await page.evaluate(() => location.search)) === '?dock=task:faster' || null)
    await still()
    const after = await page.evaluate(
      ({ text }) => {
        const p = [...document.querySelectorAll('#wp-main p')].find(el => el.textContent === text)!
        return { text, top: Math.round(p.getBoundingClientRect().top) }
      },
      { text: before.text },
    )
    assert.ok(Math.abs(after.top - before.top) <= 2, `the page did not scroll (${JSON.stringify({ before, after })})`)
    assert.equal(await page.evaluate(() => location.hash), '')
    // its close button puts it back in the block
    await docked.locator(':scope > .wp-window-bar .wp-dock-close').click()
    await until('undocked', async () => (await win.getAttribute('data-wp-docked')) === null || null)

    // a re-plan is drawn too, the ticks carried over
    write('plan.md', PLAN.replace('- [ ] Measure again', '- [ ] Measure again\n- [ ] Write it up').replace(/- \[ \] (Baseline|Setup in-process)/g, '- [x] $1'))
    proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
    await until('the new step', async () => (await win.innerText()).includes('Write it up') || null)
    assert.equal(fs.readFileSync(pageFile, 'utf8'), text, 'a re-plan never touches the page')

    // its anchor is listed and linked to
    assert.match(proj.cli('anchors', 'goldens'), /#tasklist:faster/)
    assert.match(proj.cli('url', 'goldens', 'tasklist:faster'), /\/goldens#tasklist:faster$/m)
    // `workpad docs tasklist` documents it
    assert.match(proj.cli('docs', 'tasklist'), /::tasklist\{id=/)
    assert.deepEqual(errors, [])
  },
)

test('tasklist: a page without the block keeps the card in view, and a click on it docks the window', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { goldens: `# Goldens\n\nNothing of it in the text.\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.md')
  fs.writeFileSync(plan, PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.waitFor()
  await still()
  assert.ok(await card.isVisible(), 'the card at the top of the page')
  assert.equal(await page.locator('.wp-tasklist').count(), 0)
  await card.click()
  await page.locator('[id="task-window:faster"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(() => location.search), '?dock=task:faster')
  assert.equal(await page.evaluate(() => location.hash), '')
  assert.deepEqual(errors, [])
})

/** A project with page `goldens` (its text), a task list `faster` planned and moving, and a browser on it. */
async function withTasklist(t: { after: (fn: () => Promise<void>) => void }, text = PAGE) {
  const proj = await project({ pages: { goldens: text } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.md')
  fs.writeFileSync(plan, PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')
  await page.setViewportSize({ width: 1000, height: 800 })
  return { proj, page, errors }
}

test('tasklist: the block has the dock and maximize buttons, as a chat window has', { timeout: 60000 }, async t => {
  const { proj, page, errors } = await withTasklist(t)
  await page.goto(proj.url('goldens'))
  const win = page.locator('section.wp-tasklist[data-task=faster] .wp-task-window')
  await win.locator('.wp-window-title').waitFor()
  await win.locator(':scope > .wp-window-bar [data-wp-dock]').waitFor()
  await win.locator(':scope > .wp-window-bar [data-wp-maximize]').waitFor()
  assert.equal(await win.getAttribute('data-wp-dockable'), '')
  await shot(page, 'tasklist-block-buttons')
  assert.deepEqual(errors, [])
})

test('tasklist: docking from the block docks the task list, ?dock= says so, a reload restores it', { timeout: 90000 }, async t => {
  const { proj, page, errors } = await withTasklist(t)
  await page.goto(proj.url('goldens'))
  const win = page.locator('[id="task-window:faster"]')
  await win.locator('.wp-window-title').waitFor()
  assert.equal(await page.locator('[id="task-window:faster"]').count(), 1, 'one window of it, the block\'s')
  await win.locator(':scope > .wp-window-bar [data-wp-dock]').click()
  await page.locator('[id="task-window:faster"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
  await until('the address says so', async () => (await page.evaluate(() => location.search)) === '?dock=task:faster' || null)
  await still()
  await shot(page, 'tasklist-docked')

  await page.reload()
  await page.locator('[id="task-window:faster"][data-wp-docked]:popover-open').waitFor({ state: 'visible' })
  assert.equal(await page.locator('[id="task-window:faster"]').count(), 1, 'still one window of it after a reload')
  assert.equal(await page.evaluate(() => location.search), '?dock=task:faster')

  // its ✕ puts it back, and the address is bare
  await win.locator(':scope > .wp-window-bar .wp-dock-close').click()
  await until('undocked', async () => (await win.getAttribute('data-wp-docked')) === null || null)
  assert.equal(await page.evaluate(() => location.search), '')
  assert.equal(await page.locator('section.wp-tasklist .wp-task-window').count(), 1, 'back in the block')
  assert.deepEqual(errors, [])
})

test('tasklist: maximizing from the block fills the screen, ?max= says so, a reload restores it', { timeout: 90000 }, async t => {
  const { proj, page, errors } = await withTasklist(t)
  await page.goto(proj.url('goldens'))
  const win = page.locator('section.wp-tasklist[data-task=faster] .wp-task-window')
  await win.locator('.wp-window-title').waitFor()
  const fills = () =>
    win.evaluate(el => {
      const r = el.getBoundingClientRect()
      const nav = document.querySelector('.wp-nav')!.getBoundingClientRect().bottom
      return { maximized: el.hasAttribute('data-wp-maximized'), left: r.left, width: r.width, top: r.top, nav, bottom: r.bottom, height: innerHeight, vw: innerWidth }
    })
  const expectFilled = async (when: string) => {
    await until(`${when}: maximized`, async () => (await fills()).maximized || null)
    await still()
    const f = await fills()
    assert.ok(f.left <= 1 && f.width >= f.vw - 20, `${when}: as wide as the view (${JSON.stringify(f)})`)
    assert.ok(Math.abs(f.top - f.nav) < 3, `${when}: under the header (${JSON.stringify(f)})`)
    assert.ok(f.bottom > f.height - 60, `${when}: down to the bottom of the view (${JSON.stringify(f)})`)
  }
  await win.locator(':scope > .wp-window-bar [data-wp-maximize]').click()
  await expectFilled('clicked')
  await until('the address says so', async () => (await page.evaluate(() => location.search)) === '?max=task:faster' || null)
  await shot(page, 'tasklist-maximized')

  await page.reload()
  await win.locator('.wp-window-title').waitFor()
  await expectFilled('reloaded')

  // restored: Esc, and the address is bare
  await page.keyboard.press('Escape')
  await until('restored', async () => !(await fills()).maximized || null)
  assert.equal(await page.evaluate(() => location.search), '')
  await page.reload()
  await win.locator('.wp-window-title').waitFor()
  await still()
  assert.equal((await fills()).maximized, false)
  assert.deepEqual(errors, [])
})

test('tasklist: #task:<id> goes to the block where the page has one, and keeps its old way where it has none', { timeout: 90000 }, async t => {
  const long = `# Goldens\n\n${filler}\n\n::tasklist{id=faster}\n\n${filler}\n`
  const { proj, page, errors } = await withTasklist(t, long)
  const block = page.locator('section.wp-tasklist[data-task=faster]')
  await page.goto(`${proj.url('goldens')}#task:faster`)
  await block.locator('.wp-window-title').waitFor()
  await until('the block in view', async () =>
    (await block.evaluate(el => {
      const r = el.getBoundingClientRect()
      return r.top >= 0 && r.top < innerHeight / 2
    })) || null,
  )
  assert.equal(await page.evaluate(() => location.hash), '#task:faster')
  await page.close()

  // no block on the page: the page stays at its top, its card there
  const { proj: bare, page: page2, errors: errors2 } = await withTasklist(t, `# Goldens\n\n${filler}\n`)
  await page2.goto(`${bare.url('goldens')}#task:faster`)
  await page2.locator('.wp-toasts [data-toast=task-faster]').waitFor()
  await still()
  assert.equal(await page2.evaluate(() => scrollY), 0)
  assert.equal(await page2.locator('.wp-tasklist').count(), 0)
  assert.deepEqual([...errors, ...errors2], [])
})
