/** Test that a pad keeps the newest list of who listens when the answers to its asks come back out of order. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, START, until } from './project.ts'

test('a listen that ended does not open its question again when an older list of listeners comes back last', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\n:::form{name=ask}\n:text[Why]{name=why}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const state = () =>
    page.evaluate(() => {
      const form = document.querySelector('form[name=ask]')
      return form?.hasAttribute('data-wp-open') ? 'open' : form?.hasAttribute('data-wp-handled') ? 'handled' : null
    })

  await page.goto(proj.url('q'))
  await page.waitForSelector('form[name=ask][data-wp-open]')
  await page.fill('input[name=why]', 'done')
  await page.click('form[name=ask] button')
  await proj.handle('ask')
  await becomes(state, 'handled')

  // each list of listeners the page asks for reaches the server at once; one that names the wait
  // is held back, and comes back only after a newer one, as a slow answer can
  const held: (() => Promise<void>)[] = []
  let newer = 0
  await page.route('**/api/wp/listeners?*', async route => {
    const res = await route.fetch()
    const body = await res.text()
    if (JSON.parse(body).some((l: { type?: string }) => l.type === 'ask')) held.push(() => route.fulfill({ response: res, body }))
    else {
      if (held.length) newer++
      await route.fulfill({ response: res, body })
    }
  })

  // a wait asks for the question again: open, as long as it waits
  const wait = proj.spawn('listen', '--wait', '--pad', 'q', '--type', 'ask')
  await until('the list naming the wait', () => held.length || null, START)
  // the wait ends: the newer list, without it, comes back first
  wait.kill()
  await until('a newer list, without the wait', () => newer || null)
  const arrived = page.waitForEvent('requestfinished', r => r.url().includes('/api/wp/listeners'))
  for (const release of held.splice(0)) await release()
  await arrived
  // drawn: what the page does with it is done by the next frame
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await becomes(state, 'handled', 'the question as the newest list says: no one asks for it')
  await page.unroute('**/api/wp/listeners?*')
  assert.deepEqual(errors, [])
})
