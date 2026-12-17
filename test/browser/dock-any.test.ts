// Any window that says it can be docked (`data-wp-dockable`) docks, not only a chat: here a window
// a plugin of the project's own draws (a page's raw HTML is text), around an open question. It gets the dock's ↘; docked, it is lifted
// into the top layer as it is, named by the title in its bar, its place a slim bar that copies that
// title and counts what waits inside it (the open question, by scope); it is kept by its id in the
// page's address (`?dock=<id>`, no step for Back, the rest of the address kept), docked again after
// a reload; ✕ puts it back; the page opened bare docks nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, still, until } from './project.ts'

// `::::notes` … `::::`: its content in a window that says it can be docked
const CONFIG = `const window = body => '<section class="wp-window" id="notes" data-wp-dockable>' +
  '<header class="wp-window-bar"><span class="wp-window-name"><span class="wp-window-title">Notes</span></span><span class="wp-window-buttons"></span></header>' +
  '<div class="wp-window-body">' + body + '</div></section>'
export default { plugins: [{ name: 'notes', blocks: { notes: { html: async ctx => window(await ctx.toHtml(ctx.children)) } } }] }
`

const PAGE = `# Any

::::notes
:::form{name=pick}
Which one?

:radio[a]{name=x}
:radio[b]{name=x}
:::
::::

After the window.
`

const DOCKED = '#notes[data-wp-docked]:popover-open'

test('a window that is not a chat docks, counted and kept by its own id', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { any: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(`${proj.url('any')}?other=1#after`)
  const steps = await page.evaluate(() => history.length)
  const win = page.locator('#notes')
  const dockButton = win.locator(':scope > .wp-window-bar > .wp-window-buttons > [data-wp-dock]')
  await until('its ↘', () => dockButton.count())
  await becomes(() => win.getAttribute('data-chat'), null, 'no chat')
  await becomes(() => dockButton.getAttribute('aria-pressed'), 'false')

  // ↘: the window itself, lifted to the bottom right, named by its bar's title
  const before = await win.elementHandle()
  await dockButton.click()
  const docked = page.locator(DOCKED)
  await docked.waitFor({ state: 'visible' })
  await becomes(() => docked.evaluate((el, was) => el === was, before), true, 'the same element')
  await becomes(
    () => win.locator(':scope > .wp-window-bar > .wp-window-name').getAttribute('data-wp-dock-title'),
    'Notes',
  )
  const box = await docked.evaluate(el => ({ right: innerWidth - el.getBoundingClientRect().right }))
  assert.ok(box.right < 30, `at the right (${JSON.stringify(box)})`)
  await becomes(() => docked.getByText('Which one?').isVisible(), true, 'what is in it, shown in the dock')
  await becomes(() => docked.locator('.wp-dock-close').isVisible(), true)
  await becomes(() => dockButton.isHidden(), true, 'its ↘ hidden in the dock')
  // the toasts and the rest keep clear of it
  const top = await page.evaluate(() => document.documentElement.style.getPropertyValue('--wp-dock-top'))
  assert.ok(parseFloat(top) > 0, `--wp-dock-top while docked (${top})`)

  // its place: the slim bar, with the title copied from its bar and what waits in it counted
  const place = page.locator('.wp-dock-place')
  await becomes(() => place.isVisible(), true)
  await becomes(() => place.evaluate(el => el.nextElementSibling?.id === 'notes'), true, 'where the window is')
  await becomes(async () => /Notes[\s\S]*in the dock/.test(await place.innerText()), true)
  await until('the open question counted', async () => (await place.locator('.wp-unread-badge').textContent()) === '1' || null)
  // and only it, once the page flagged what the reader saw of it: the form, inside the page's own
  // HTML, seen with the section it is in; its closing tags no block to see
  const flagged = await until('the page flagged its blocks seen', () => proj.events().find(e => e.type === 'workpad:flag'))
  const since = async () => {
    const all = proj.events().map(e => e.id)
    const now = (await (await fetch(proj.url('api/wp/attention?page=any'))).json()) as { items: { id: string }[]; upTo: string }
    return all.indexOf(now.upTo) >= all.indexOf(flagged.id) ? now : null
  }
  const after = await until('the server read the flag', since)
  assert.deepEqual(after.items.map(i => i.id), ['form:pick'], 'nothing else waits')
  await becomes(() => place.locator('.wp-unread-badge').textContent(), '1')
  await becomes(
    async () => /^Notes, 1 waiting, in the dock/.test((await place.locator('.wp-dock-place-bar').getAttribute('aria-label'))!),
    true,
  )

  // kept by its id in the address, the rest of it as it was, no step for Back; docked again after a reload
  await becomes(() => page.evaluate(() => location.search + location.hash), '?other=1&dock=notes#after')
  await becomes(() => page.evaluate(() => history.length), steps)
  await page.reload()
  await docked.waitFor({ state: 'visible' })

  // ✕: back where it is, nothing kept, no slim bar
  await docked.locator('.wp-dock-close').click()
  await until('back', async () => (await win.getAttribute('data-wp-docked')) === null || null)
  await becomes(() => win.evaluate(el => el.matches(':popover-open')), false)
  await becomes(() => page.evaluate(() => location.search + location.hash), '?other=1#after')
  await becomes(() => place.count(), 0)
  await becomes(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--wp-dock-top')), '')
  await becomes(() => dockButton.getAttribute('aria-pressed'), 'false')

  // docked again, then ☰'s panel opened: the window leaves the dock; ☰ closed, it stays out
  await dockButton.click()
  await docked.waitFor({ state: 'visible' })
  await page.click('#wp-bar .wp-bar-menu')
  await page.locator('#wp-outline:popover-open').waitFor()
  await until('out of the dock', async () => (await win.getAttribute('data-wp-docked')) === null || null)
  await page.keyboard.press('Escape')
  await becomes(() => page.locator(DOCKED).count(), 0, 'not docked again once ☰ closes')

  // docked, then the page opened bare: nothing docked
  await dockButton.click()
  await docked.waitFor({ state: 'visible' })
  await page.goto(proj.url('any'))
  await until('its ↘', () => dockButton.count())
  await still()
  await becomes(() => page.locator(DOCKED).count(), 0, 'nothing docked on the bare page')
  assert.deepEqual(errors, [])
})
