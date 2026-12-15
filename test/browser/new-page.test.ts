// `workpad new <name> --file <file|->`: the content checked as the page would render before anything
// is written. With problems: exit 1, the problems as `workpad check` prints them, no file and no name
// taken. Without: the file written, its URL printed, as `workpad show` does. And the reader's open
// tabs say a page was made: a toast that opens it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'

const BAD = '# Plan\n\nSee [the form](../other.md#form:nope).\n\n```mermaid\nflowchart LR\n  A -->\n```\n'
const GOOD = '# Plan\n\nSee [the other](../other.md#other).\n'

test(
  'new --file -: refused content leaves no file and takes no name; good content is written and its URL printed',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { other: '# Other\n\nText.\n' } })
    t.after(() => proj.close())
    const file = (id: string) => path.join(proj.dir, '.workpad', 'pages', `${id}.md`)

    const refused = proj.run(['new', 'design/plan', '--file', '-'], { input: BAD })
    assert.equal(refused.status, 1, refused.stderr)
    assert.match(refused.stdout, /^design\/plan\n {2}/)
    assert.match(refused.stdout, /mermaid: Parse error/)
    assert.match(refused.stdout, /a link to `other#form:nope`, which other doesn't have/)
    assert.match(refused.stderr, /nothing was written/)
    assert.equal(fs.existsSync(file('design/plan')), false, 'no file')
    assert.equal(proj.events().filter(e => e.page === 'design/plan').length, 0, 'nothing in the log for it')

    // the same name again, from standard input: it is still free
    const made = proj.run(['new', 'design/plan', '--file', '-'], { input: GOOD })
    assert.equal(made.status, 0, made.stderr)
    assert.equal(made.stdout.trim(), proj.url('design/plan'))
    assert.equal(fs.readFileSync(file('design/plan'), 'utf8'), GOOD)

    // a file, and a name that is taken now: the next one
    const from = path.join(proj.dir, 'plan.md')
    fs.writeFileSync(from, GOOD)
    const second = proj.run(['new', 'design/plan', '--file', from])
    assert.equal(second.status, 0, second.stderr)
    assert.equal(second.stdout.trim(), proj.url('design/plan-2'))
    assert.equal(fs.readFileSync(file('design/plan-2'), 'utf8'), GOOD)

    // without --file, as before: an empty page and its path
    const empty = proj.run(['new', 'notes'])
    assert.equal(empty.status, 0, empty.stderr)
    assert.equal(fs.realpathSync(empty.stdout.trim()), fs.realpathSync(file('notes')))
    assert.equal(fs.readFileSync(file('notes'), 'utf8'), '')
  },
)

test(
  'new: an open tab says "New page: <title>", and a click opens it; the new page\'s own tab is not told',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { home: '# Home\n\nText.\n' } })
    const { browser: b, page, errors, newPage } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // the page's clock, to move it on past a toast's 7 s below
    await page.clock.install()
    await page.goto(proj.url('home'))
    await until('the live channel', () => page.evaluate(() => 'wpLive' in document.documentElement.dataset || null))

    const made = proj.run(['new', 'fresh', '--file', '-'], { input: '# A fresh page\n\nHello.\n' })
    assert.equal(made.status, 0, made.stderr)
    const toast = page.locator('.wp-toast[data-toast=created]')
    await toast.waitFor({ state: 'visible' })
    await becomes(async () => (await toast.textContent())?.trim(), 'New page: A fresh page')

    await toast.click()
    await page.waitForURL(proj.url('fresh'))
    await until('the new page', () => page.evaluate(() => document.querySelector('h1')?.textContent || null))
    await until('its live channel', () => page.evaluate(() => 'wpLive' in document.documentElement.dataset || null))

    // a tab open at a page that isn't there yet becomes that page when it is made: it isn't told,
    // the other tab is
    const waiting = await newPage()
    await waiting.goto(proj.url('later'))
    await until('its live channel', () => waiting.evaluate(() => 'wpLive' in document.documentElement.dataset || null))
    // the "Not found" page shown a while (past the moment a page flags what the reader saw) leaves
    // nothing in the log: a name with events stays taken, and the page would be made as later-2
    await waiting.waitForTimeout(1500)
    assert.deepEqual(
      proj.events().filter(e => e.page === 'later'),
      [],
      'nothing in the log for a page not made yet',
    )
    const later = proj.run(['new', 'later', '--file', '-'], { input: '# Later\n' })
    assert.equal(later.status, 0, later.stderr)
    assert.equal(later.stdout.trim(), proj.url('later'), 'made under the name its tab waits at')
    await page.locator('.wp-toast[data-toast=created]', { hasText: 'New page: Later' }).waitFor({ state: 'visible' })
    await until('the page in its tab', () =>
      waiting.evaluate(() => document.querySelector('h1')?.textContent === 'Later' || null),
    )
    await becomes(() => waiting.locator('.wp-toast[data-toast=created]').count(), 0)
    // the cursor on the toast keeps it past its time; a second after the cursor leaves, it goes
    const laterToast = page.locator('.wp-toast[data-toast=created]', { hasText: 'New page: Later' })
    await laterToast.hover()
    await page.clock.fastForward(8000)
    await becomes(() => laterToast.isVisible(), true, 'held while the cursor is on it')
    await page.mouse.move(0, 0)
    await page.waitForTimeout(400)
    await becomes(() => laterToast.isVisible(), true, 'still there just after the cursor left')
    await laterToast.waitFor({ state: 'detached', timeout: 2000 })
    // the tab opened at a page not made yet loaded as a 404
    assert.deepEqual(errors.filter(e => !/status of 404/.test(e)), [])
  },
)
