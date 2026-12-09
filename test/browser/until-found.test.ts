// What a plugin hides is hidden until found (`hidden="until-found"`) where that changes nothing of how
// it looks: a tab not showing. The browser itself shows it when a #fragment goes into it (a trusted
// `beforematch`, its owner switching the tab), and its text is in reach of the browser's search,
// which `visibility: hidden` text is not. The page's own links and jumps (scroll.ts `reveal`) show it
// the same way, and tabs of the same height, which stay `visibility: hidden`, by `wp-reveal` as
// before. (A folded window is a <details>, which the browser opens itself: fold.test.ts.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, until } from './project.ts'

const TABS = `# Tabs

[to B](#tab:b) [to deep](#deep-in-b) [to two](#tab:two)

::::tabs[A or B]
:::item[A]
Short.
:::

:::item[B]
## Deep in B

Zebrafish live here.
:::
::::

::::tabs[Same]{same-height}
:::item[One]
1
:::
:::item[Two]
Two.
:::
::::
`

/** The beforematch events the page heard, each as [its target's id, whether the browser fired it]. */
const heard = (page: Page) => page.evaluate(() => (window as any).__heard as [string, boolean][])
const listen = (page: Page) =>
  page.evaluate(() => {
    const all: [string, boolean][] = ((window as any).__heard = [])
    document.addEventListener('beforematch', e => all.push([(e.target as Element).id, e.isTrusted]), true)
  })
const showing = (page: Page, nth: number) =>
  page
    .locator('.wp-tabs-window')
    .nth(nth)
    .evaluate(w =>
      [...w.querySelectorAll<HTMLElement>('.wp-tabs-item')]
        .filter(i => !i.hasAttribute('hidden') && getComputedStyle(i).visibility === 'visible')
        .map(i => i.id),
    )

test('tabs: a #fragment into a tab not showing shows it, by the browser; a link and same-height too', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: TABS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.locator('.wp-tabs-window[data-wp-tab]').first().waitFor()
  await becomes(() => showing(page, 0), ['tab:a'])
  await becomes(() => page.locator('[id="tab:b"]').getAttribute('hidden'), 'until-found')
  // same-height: still visibility: hidden, not hidden until found (it would take no room)
  await becomes(() => page.locator('[id="tab:two"]').getAttribute('hidden'), null)
  // its text is in reach of the browser's search, which leaves out what is visibility: hidden
  await becomes(() => page.evaluate(() => (window as any).find('Zebrafish', false, false, true)), true, 'findable')
  await becomes(() => showing(page, 0), ['tab:a'], 'found, not shown: only Find-in-page shows it')

  // a #fragment to a heading in B: the browser fires beforematch at the item, and B shows
  await listen(page)
  await page.evaluate(() => (location.hash = '#deep-in-b'))
  await until('B shows', async () => ((await showing(page, 0))[0] === 'tab:b' ? true : null))
  await becomes(async () => (await heard(page))[0], ['tab:b', true], 'by the browser')
  await becomes(() => page.locator('[id="tab:a"]').getAttribute('hidden'), 'until-found', 'A hidden until found now')
  await becomes(() => page.locator('[role=tab][aria-selected=true]').first().textContent().then(s => s?.trim()), 'B')

  // back to A by its tab; the page's own link to B (a click, not the browser's scroll) shows it too
  await page.locator('[role=tab]', { hasText: 'A' }).click()
  await becomes(() => showing(page, 0), ['tab:a'])
  await page.evaluate(() => history.replaceState(null, '', location.pathname))
  await listen(page)
  await page.locator('a[href="#tab:b"]').click()
  await until('B shows by a link', async () => ((await showing(page, 0))[0] === 'tab:b' ? true : null))

  // same-height: a link shows its item (wp-reveal), the pane as tall as before
  const pane = () => page.locator('.wp-tabs-window').nth(1).locator('.wp-tabs').evaluate(e => e.getBoundingClientRect().height)
  const tall = await pane()
  await page.locator('a[href="#tab:two"]').click()
  await until('Two shows', async () => ((await showing(page, 1))[0] === 'tab:two' ? true : null))
  await becomes(pane, tall)

  // the page updated: the item not showing stays hidden until found, and nothing is new
  proj.page('p', TABS + '\nA new paragraph.\n')
  await page.waitForSelector('text=A new paragraph.')
  await becomes(() => showing(page, 0), ['tab:b'])
  await becomes(() => page.locator('[id="tab:a"]').getAttribute('hidden'), 'until-found')
  await becomes(() => page.locator('.wp-tabs-window.wp-new, .wp-new .wp-tabs-window').count(), 0)
  assert.deepEqual(errors, [])
})
