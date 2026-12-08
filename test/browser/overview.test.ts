// The overview's documents: when each was last updated, and sorting them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

test(
  'overview: documents show when they were updated, and sort by folder, last updated or title; the choice stays in the address',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: { p: '# A page\n' },
      files: {
        'b.md': '# Beta\n',
        'a.md': '# Zulu\n',
        'docs/c.md': '# Alpha\n',
        'docs/notes/README.md': 'No heading here.\n',
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // c newest, then b, then a
    const at = (file: string, minutesAgo: number) => {
      const when = new Date(Date.now() - minutesAgo * 60000)
      fs.utimesSync(path.join(proj.dir, file), when, when)
    }
    at('docs/notes/README.md', 40)
    at('a.md', 30)
    at('b.md', 20)
    at('docs/c.md', 10)

    await page.goto(proj.url(''))
    const titles = () => page.$$eval('[data-board=state] .wp-documents li > a', as => as.map(a => a.textContent))
    assert.deepEqual(
      await titles(),
      ['Zulu', 'Beta', 'Alpha', 'README.md'],
      'by folder: the top folder first, then by path',
    )
    assert.match((await page.textContent('[data-board=state] .wp-documents li'))!, /edited \d+m ago/)
    // without a heading: its file's name, and the folder it is in under it
    assert.equal(await page.textContent('[data-board=state] .wp-documents li:last-child code'), 'docs/notes/')

    await page.selectOption('[data-board=state] select[data-wp-sort=documents]', 'updated')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'Zulu', 'README.md'], 'last updated first')
    await page.selectOption('[data-board=state] select[data-wp-sort=documents]', 'title')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'README.md', 'Zulu'], 'by title')
    await page.selectOption('[data-board=state] select[data-wp-sort=documents]', 'updated')

    // in the address, kept across a reload, and across a live update of the overview
    assert.equal(await page.evaluate(() => location.search), '?sort=documents:updated')
    await page.reload()
    assert.equal(await page.inputValue('[data-board=state] select[data-wp-sort=documents]'), 'updated')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'Zulu', 'README.md'])
    proj.page('p2', '# Another page\n')
    await page.waitForSelector('text=Another page')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'Zulu', 'README.md'], 'still sorted after an update')
    assert.equal(await page.inputValue('[data-board=state] select[data-wp-sort=documents]'), 'updated')
    // the bare address: by folder again
    await page.goto(proj.url(''))
    await page.waitForSelector('text=Another page')
    assert.deepEqual(await titles(), ['Zulu', 'Beta', 'Alpha', 'README.md'], 'by folder on the bare address')
    assert.deepEqual(errors, [])
  },
)

test('overview: when one page of the list changes, only its item is marked new', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { a: '# A\n', b: '# B\n', c: '# C\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-board-card')
  proj.page('b', '# B, changed\n')
  await until('the change', () => page.$('text=B, changed'))
  const marked = await until('a mark', async () => {
    // the board has the card twice, a column per state and (hidden) a column per project: the one shown
    const m = await page.$$eval('#wp-main .wp-new:not(.wp-board[data-board=project] *)', els =>
      els.map(e => `${e.tagName} ${e.textContent!.trim().split('\n')[0]}`),
    )
    return m.length ? m : null
  })
  assert.deepEqual(marked, ['LI B, changed'])
  assert.deepEqual(errors, [])
})

test('overview: every document is listed, the column scrolling; a search finds one', { timeout: 60000 }, async t => {
  const files = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`d${String(i).padStart(2, '0')}.md`, `# Doc ${i}\n`]))
  const proj = await project({ pages: { p: '# A page\n' }, files })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url(''))
  const column = page.locator('[data-board=state] .wp-documents')
  assert.equal(await column.locator('.wp-board-cards > li:visible').count(), 11)
  assert.equal(await column.locator('details').count(), 0, 'nothing folded away')
  await page.fill('.wp-board-search', 'doc 10')
  await until('found', async () => (await column.locator('.wp-board-cards > li:visible').allTextContents()).length === 1 || null)
  assert.match((await column.locator('.wp-board-cards > li:visible').textContent())!, /Doc 10/)
  assert.deepEqual(errors, [])
})

test('overview: one project has no By state | By project switch, and its columns show even if the other view was chosen', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# A page\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url(''))
  await page.waitForSelector('[data-board=state] .wp-board-column')
  assert.equal(await page.locator('.wp-board-switch').count(), 0, 'no switch')
  assert.equal(await page.locator('.wp-board[data-board=project]').count(), 0, 'no view by project')
  // a choice made on a board of several projects doesn't hide this one's columns
  await page.evaluate(() => (document.documentElement.dataset.wpBoard = 'project'))
  assert.ok(await page.locator('[data-board=state]').isVisible())
  assert.deepEqual(errors, [])
})

test(
  'overview: an answer no agent received has its own pill, linked to it, and its page is in Active, not Waiting for you',
  { timeout: 60000 },
  async t => {
    const form = ':::form[Pick]{name=pick}\n- :radio[A]{name=x}\n:::\n'
    const proj = await project({ pages: { asked: form, answered: form } })
    // the reader answered the second page's form, and nobody listens: the answer waits for an agent
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      JSON.stringify({ id: 'u1', ts: new Date().toISOString(), page: 'answered', type: 'pick', action: 'Send', data: { x: 'A' } }) + '\n',
    )
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url(''))
    await page.waitForSelector('[data-board=state] .wp-board-column')
    const card = (column: string, name: string) =>
      page.locator(`[data-board=state] .wp-board-${column} li.wp-board-card`).filter({ hasText: name })
    const pill = card('active', 'answered').locator('.wp-count-pill[data-kind=unreceived]')
    await pill.waitFor()
    assert.equal(await pill.getAttribute('title'), '1 message no agent received')
    assert.equal((await pill.textContent())!.trim(), '1')
    assert.equal(await pill.locator('svg').count(), 1, 'its icon')
    assert.match((await pill.getAttribute('href'))!, /\/answered#form:pick$/)
    assert.equal(await card('active', 'answered').locator('.wp-count-pill[data-kind=question]').count(), 0, 'not under the question pill')
    assert.equal(await card('waiting', 'answered').count(), 0, 'not in Waiting for you')
    // an open question still waits for the reader
    assert.equal(await card('waiting', 'asked').locator('.wp-count-pill[data-kind=question]').count(), 1)
    assert.deepEqual(errors, [])
  },
)
