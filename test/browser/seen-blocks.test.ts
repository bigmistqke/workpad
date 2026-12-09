// What the reader has seen of a page is in the log, not the browser: each block's version they saw
// is flagged `seen` (workpad:flag), and a block changed while they were away is new on their next
// visit, in any browser, and waits for them in the page's attention list until seen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const PAGE = `# Plan\n\nIntro.\n\n## Steps\n\nFirst step.\n\nSecond step.\n`

test('a block changed between visits is new on the next, in another browser too, and waits until seen', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const first = await browser()
  t.after(async () => {
    await first.browser.close()
    await proj.close()
  })
  const flagged = () =>
    proj
      .events()
      .filter(e => e.type === 'workpad:flag' && e.data.flag === 'seen')
      .flatMap(e => e.data.ids as string[])
  // a first visit: nothing is new, everything is seen as it is
  await first.page.goto(proj.url('p'))
  await first.page.waitForSelector('#wp-main [data-wp-version]')
  const versions = await first.page.$$eval('#wp-main [data-wp-version]', els =>
    els.map(el => (el as HTMLElement).dataset.wpVersion!),
  )
  // the page's five, and what the plugins add at its end (its own chat)
  assert.ok(versions.length >= 5, versions.join(' '))
  await until('every block flagged seen', () => versions.every(v => flagged().includes(v)) || null)
  await becomes(() => first.page.$('.wp-new'), null, 'a first visit marks nothing')
  await becomes(async () => localStorageKeys(await first.page.evaluate(() => Object.keys(localStorage))), 0)
  await first.page.close()

  // the agent edits a block while no tab is open: it waits for the reader, as the status says
  proj.page('p', PAGE.replace('Second step.', 'Second step, changed.'))
  const waiting = await until('the changed block in the attention list', async () => {
    const res = await fetch(proj.url('api/wp/attention?page=p'))
    const { items } = (await res.json()) as { items: { id: string; kind: string; anchor: string }[] }
    return items.length ? items : null
  })
  assert.equal(waiting.length, 1)
  assert.equal(waiting[0]!.kind, 'read')
  assert.equal(waiting[0]!.anchor, 'steps')

  // another browser: no storage of the first's, yet the changed block is new there, and counted in the title
  const second = await browser()
  t.after(() => second.browser.close())
  await second.page.goto(proj.url('p'))
  const marked = await until('the changed block marked', () =>
    second.page.evaluate(() => document.querySelector('#wp-main .wp-new')?.textContent ?? null),
  )
  assert.equal(marked, 'Second step, changed.')
  await becomes(() => second.page.$$eval('#wp-main .wp-new', els => els.length), 1, 'only the block that changed')
  await until('seen once in view', () => flagged().includes(waiting[0]!.id) || null)
  await until('no longer waiting', async () => {
    const res = await fetch(proj.url('api/wp/attention?page=p'))
    return ((await res.json()) as { items: unknown[] }).items.length === 0 || null
  })
  assert.deepEqual([...first.errors, ...second.errors], [])
})

/** The storage keys for what was seen, which the page no longer keeps. */
const localStorageKeys = (keys: string[]) => keys.filter(k => k.includes('wp-seen')).length
