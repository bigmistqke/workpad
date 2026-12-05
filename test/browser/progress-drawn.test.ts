// A page update leaves what the browser drew alone: a `:progress` marker moved to 3/10 never shows
// its server placeholder ("waiting to start") again when the page is saved with a change elsewhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const CONFIG = `import progress from '@bigmistqke/workpad/progress'
export default { plugins: [progress()] }
`
const page = (extra: string) => `# Drawn\n\nBuilding it :progress{id=build}\n\n${extra}\n`

test('progress: a page update does not redraw a marker the browser drew', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { drawn: page('First line.') } })
  const { browser: b, page: tab, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await tab.goto(proj.url('drawn'))
  proj.cliWith({ WORKPAD_AGENT: 'agent-probe' }, 'progress', 'drawn', 'build', '3/10', 'images')
  const body = '.wp-progress[data-progress=build] .wp-progress-body'
  await until('the marker at 3/10', async () => /3 \/ 10/.test(await tab.locator(body).innerText()))
  await tab.evaluate(sel => {
    const el = document.querySelector(sel)!
    const w = window as any
    w.__body = el
    w.__text = el.textContent
    w.__bad = 0
    // the patch resets the body and the client draws it again within the same task, so no frame
    // shows the placeholder: what shows is that the body was touched at all
    new MutationObserver(records => (w.__bad += records.length)).observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    const watch = () => {
      const now = document.querySelector(sel)
      if (/waiting to start/.test(now?.textContent ?? '') || now !== w.__body || now!.textContent !== w.__text) w.__bad++
      requestAnimationFrame(watch)
    }
    watch()
  }, body)
  proj.page('drawn', page('First line.\n\nA new paragraph elsewhere.'))
  await until('the page patched', () => tab.getByText('A new paragraph elsewhere.').count().then(n => n > 0))
  await tab.waitForTimeout(1000)
  assert.equal(await tab.evaluate(() => (window as any).__bad), 0, 'the body was never redrawn or reset')
  assert.deepEqual(errors, [])
})
