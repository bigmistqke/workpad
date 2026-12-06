// What a plugin hides is hidden until found (`hidden="until-found"`) where that changes nothing of how
// it looks: a tab not showing, a folded window's question and messages. The browser itself shows it
// when a #fragment goes into it (a trusted `beforematch`, its owner switching the tab or unfolding
// the window), and its text is in reach of the browser's search, which `visibility: hidden` text is
// not. The page's own links and jumps (scroll.ts `reveal`) show it the same way, and tabs of the same
// height, which stay `visibility: hidden`, by `wp-reveal` as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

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
  assert.deepEqual(await showing(page, 0), ['tab:a'])
  assert.equal(await page.locator('[id="tab:b"]').getAttribute('hidden'), 'until-found')
  // same-height: still visibility: hidden, not hidden until found (it would take no room)
  assert.equal(await page.locator('[id="tab:two"]').getAttribute('hidden'), null)
  // its text is in reach of the browser's search, which leaves out what is visibility: hidden
  assert.equal(await page.evaluate(() => (window as any).find('Zebrafish', false, false, true)), true, 'findable')
  assert.deepEqual(await showing(page, 0), ['tab:a'], 'found, not shown: only Find-in-page shows it')

  // a #fragment to a heading in B: the browser fires beforematch at the item, and B shows
  await listen(page)
  await page.evaluate(() => (location.hash = '#deep-in-b'))
  await until('B shows', async () => ((await showing(page, 0))[0] === 'tab:b' ? true : null))
  assert.deepEqual((await heard(page))[0], ['tab:b', true], 'by the browser')
  assert.equal(await page.locator('[id="tab:a"]').getAttribute('hidden'), 'until-found', 'A hidden until found now')
  assert.equal(await page.locator('[role=tab][aria-selected=true]').first().textContent().then(s => s?.trim()), 'B')

  // back to A by its tab; the page's own link to B (a click, not the browser's scroll) shows it too
  await page.locator('[role=tab]', { hasText: 'A' }).click()
  assert.deepEqual(await showing(page, 0), ['tab:a'])
  await page.evaluate(() => history.replaceState(null, '', location.pathname))
  await listen(page)
  await page.locator('a[href="#tab:b"]').click()
  await until('B shows by a link', async () => ((await showing(page, 0))[0] === 'tab:b' ? true : null))

  // same-height: a link shows its item (wp-reveal), the pane as tall as before
  const pane = () => page.locator('.wp-tabs-window').nth(1).locator('.wp-tabs').evaluate(e => e.getBoundingClientRect().height)
  const tall = await pane()
  await page.locator('a[href="#tab:two"]').click()
  await until('Two shows', async () => ((await showing(page, 1))[0] === 'tab:two' ? true : null))
  assert.equal(await pane(), tall)

  // the page updated: the item not showing stays hidden until found, and nothing is new
  proj.page('p', TABS + '\nA new paragraph.\n')
  await page.waitForSelector('text=A new paragraph.')
  assert.deepEqual(await showing(page, 0), ['tab:b'])
  assert.equal(await page.locator('[id="tab:a"]').getAttribute('hidden'), 'until-found')
  assert.equal(await page.locator('.wp-tabs-window.wp-new, .wp-new .wp-tabs-window').count(), 0)
  assert.deepEqual(errors, [])
})

const WINDOWS = `# Windows

[to the reason](#why-ask)

:::form[Which logger?]{name=pick}
### Why ask

Quokkas decide this.

:radio[pino]{name=x} :radio[console + jq]{name=x}
:::

Between.

::chat{name=page}

The end.
`

test('folded windows: a #fragment into what a fold hides unfolds it, by the browser; a link too', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: WINDOWS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const said = proj.logged(
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'page', text: 'Wombats here.' })),
  )
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const form = page.locator('form[name=pick]')
  const chat = page.locator('.wp-chat-window[data-chat=page]')
  await until('the chat drawn', () => chat.locator('.wp-chat-message').count())
  const question = form.locator(':scope > .wp-form-body > :not(.wp-form-chat)').first()
  const home = chat.locator(':scope > .wp-chat-home')

  // folded: the question and the chat's messages hidden until found, and out of sight
  const top = () => page.locator('text=Between.').evaluate(e => e.getBoundingClientRect().top + scrollY)
  const open = await top()
  await form.locator(':scope > .wp-window-bar > [data-wp-unfold]').click()
  await chat.locator(':scope > .wp-window-bar > [data-wp-unfold]').click()
  assert.equal(await form.getAttribute('data-wp-collapsed'), '')
  assert.equal(await chat.getAttribute('data-wp-collapsed'), '')
  assert.equal(await question.getAttribute('hidden'), 'until-found')
  assert.equal(await home.getAttribute('hidden'), 'until-found')
  assert.equal(await page.locator('#why-ask').isVisible(), false)
  assert.equal(await chat.locator('.wp-chat-message').first().isVisible(), false)
  assert.ok((await top()) < open, 'the folded question takes no room')
  // in reach of the browser's search
  assert.equal(await page.evaluate(() => (window as any).find('Quokkas', false, false, true)), true)
  assert.equal(await page.evaluate(() => (window as any).find('Wombats', false, false, true)), true)
  assert.equal(await form.getAttribute('data-wp-collapsed'), '', 'found, not unfolded')

  // a #fragment into the question: the browser fires beforematch at it, and the form unfolds
  await listen(page)
  await page.evaluate(() => (location.hash = '#why-ask'))
  await until('the form unfolds', () => form.getAttribute('data-wp-collapsed').then(v => v == null || null))
  assert.equal((await heard(page))[0]?.[1], true, 'by the browser')
  assert.equal(await page.locator('#why-ask').isVisible(), true)
  assert.equal(await question.getAttribute('hidden'), null)

  // the same into the folded chat: a message in it
  await listen(page)
  await page.evaluate(id => (location.hash = `#message:${id}`), said.id)
  await until('the chat unfolds', () => chat.getAttribute('data-wp-collapsed').then(v => v == null || null))
  assert.equal((await heard(page))[0]?.[1], true, 'by the browser')
  assert.equal(await chat.locator('.wp-chat-message').first().isVisible(), true)

  // folded again, the page's own link into the question unfolds it (reveal: beforematch, not trusted)
  await page.evaluate(() => history.replaceState(null, '', location.pathname))
  await form.locator(':scope > .wp-window-bar > [data-wp-unfold]').click()
  assert.equal(await question.getAttribute('hidden'), 'until-found')
  await page.locator('a[href="#why-ask"]').click()
  await until('unfolded by a link', () => form.getAttribute('data-wp-collapsed').then(v => v == null || null))

  // folded, across a reload and an update: still hidden until found
  await form.locator(':scope > .wp-window-bar > [data-wp-unfold]').click()
  await page.evaluate(() => history.replaceState(null, '', location.pathname))
  await page.reload()
  await until('folded again', () => form.getAttribute('data-wp-collapsed').then(v => v === '' || null))
  assert.equal(await question.getAttribute('hidden'), 'until-found')
  proj.page('p', WINDOWS.replace('Between.', 'Between, changed.'))
  await page.waitForSelector('text=Between, changed.')
  assert.equal(await form.getAttribute('data-wp-collapsed'), '')
  assert.equal(await question.getAttribute('hidden'), 'until-found')
  assert.equal(await page.locator('#why-ask').isVisible(), false)
  assert.deepEqual(errors, [])
})
