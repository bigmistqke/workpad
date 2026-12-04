// The overview's documents: when each was last updated, and sorting them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

test(
  'overview: documents show when they were updated, and sort by folder, last updated or title; the choice stays',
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

    // kept across a reload, and across a live update of the overview
    await page.reload()
    assert.equal(await page.inputValue('[data-board=state] select[data-wp-sort=documents]'), 'updated')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'Zulu', 'README.md'])
    proj.page('p2', '# Another page\n')
    await page.waitForSelector('text=Another page')
    assert.deepEqual(await titles(), ['Alpha', 'Beta', 'Zulu', 'README.md'], 'still sorted after an update')
    assert.equal(await page.inputValue('[data-board=state] select[data-wp-sort=documents]'), 'updated')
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

test('overview: past eight documents, the rest wait under "Show all"; a search finds them still', { timeout: 60000 }, async t => {
  const files = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`d${String(i).padStart(2, '0')}.md`, `# Doc ${i}\n`]))
  const proj = await project({ pages: { p: '# A page\n' }, files })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url(''))
  const column = page.locator('[data-board=state] .wp-documents')
  const shown = () => column.locator('.wp-board-cards > li:visible').count()
  assert.equal(await shown(), 8)
  assert.equal(await column.locator('.wp-more > summary').innerText(), 'Show all 11')
  await column.locator('.wp-more > summary').click()
  assert.equal(await shown(), 11)
  assert.equal(await column.locator('.wp-more > summary').innerText(), 'Show fewer')
  await column.locator('.wp-more > summary').click()
  assert.equal(await shown(), 8)
  // a search reaches past the fold
  await page.fill('.wp-board-search', 'doc 10')
  await until('found', async () => (await column.locator('.wp-board-cards > li:visible').allTextContents()).length === 1 || null)
  assert.match((await column.locator('.wp-board-cards > li:visible').textContent())!, /Doc 10/)
  assert.deepEqual(errors, [])
})
