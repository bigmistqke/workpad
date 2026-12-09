// An open form's window and a chat's fold to their bar: the chevron at the bar's end, or a click on
// the bar, folds and unfolds it. Folding only hides: a folded open form still says "unanswered" and
// still waits (the tab title), a folded chat's bar still counts its unread messages, and a new one
// unfolds nothing. The fold is the reader's, kept in the page's address (`?fold=`) across a reload and
// the page's updates; the page opened bare has nothing folded. ☰, a pill or a link (#form:…) going to a folded window unfolds it. A docked chat that was
// folded is folded again once back. With WORKPAD_FOLD_SHOT set, a screenshot of the page with a
// folded form and a folded chat, there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, folded, project, still, until, type Project } from './project.ts'

const PAGE = `# Fold

[to the question](#form:pick)

:::form[Which logger?]{name=pick}
Which logger do we use?

:radio[pino]{name=x} :radio[console + jq]{name=x}
:::

Storage: one log per project.

::chat{name=page}

Not the last block, so the page's chat keeps its glimpse and its maximize button.
`

const say = (proj: Project, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const shown = (page: Page, selector: string) => page.locator(selector).first().isVisible()
// the form's question: its body, in its fold (its chat, after the fold, stays)
const QUESTION = 'form[name=pick] > .wp-fold > .wp-form-body'

test(
  'open forms and chats fold to their bar, kept across a reload; going to one unfolds it',
  { timeout: 90000 },
  async t => {
    const proj = await project({ pages: { p: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    say(proj, 'page', 'Hello there.')
    await page.setViewportSize({ width: 1000, height: 900 })
    await page.goto(proj.url('p'))
    const form = page.locator('form[name=pick]')
    const chat = page.locator('.wp-chat-window[data-chat=page]')
    await until('open', () => form.getAttribute('data-wp-open').then(v => v != null || null))
    await until('the chat drawn', () => chat.locator('.wp-chat-message').count())
    const formChevron = form.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]')
    const chatChevron = chat.locator(':scope > .wp-window-bar > [data-wp-unfold]')
    await becomes(() => formChevron.isVisible(), true, 'the form has a chevron')
    await becomes(() => chatChevron.isVisible(), true, 'the chat has a chevron')
    await becomes(
      () => form.locator('.wp-chat-window[data-chat=pick] > .wp-window-bar > [data-wp-unfold]').isVisible(),
      true,
      "the form's own chat too",
    )
    await becomes(() => folded(form), false)

    // the form's chevron folds it: its bar, with its state; still open, still waiting
    await formChevron.click()
    await becomes(() => folded(form), true)
    await becomes(() => shown(page, QUESTION), false, 'its body hidden')
    await becomes(
      () => shown(page, 'form[name=pick] .wp-chat-window[data-chat=pick] > .wp-window-bar'),
      true,
      'its chat stays',
    )
    await becomes(
      () => shown(page, 'form[name=pick] .wp-chat-window[data-chat=pick] > .wp-chat-home'),
      true,
      'open, as it was',
    )
    await becomes(() => form.locator(':scope > .wp-fold > .wp-form-bar').isVisible(), true)
    const state = await form.locator('.wp-form-state').evaluate(el => getComputedStyle(el, '::before').content)
    assert.equal(state, '"● unanswered"')
    await becomes(async () => await form.getAttribute('data-wp-open') !== null, true, 'still open')
    await until('still waiting', async () => (await page.title()).startsWith('(!') || null)

    // a click on the chat's title folds it; its unread badge stays in the bar
    await chat.locator(':scope > .wp-window-bar .wp-window-title').click()
    await becomes(() => folded(chat), true)
    await becomes(() => shown(page, '.wp-chat-window[data-chat=page] > .wp-chat-home'), false)
    say(proj, 'page', 'One more thing.')
    await until('its badge', () =>
      chat
        .locator(':scope > .wp-window-bar .wp-unread-badge')
        .isVisible()
        .then(v => v || null),
    )
    await becomes(() => folded(chat), true, 'a new message unfolds nothing')
    if (process.env.WORKPAD_FOLD_SHOT) {
      await page.evaluate(() => scrollTo(0, 0))
      await page.waitForTimeout(200)
      await page.screenshot({ path: process.env.WORKPAD_FOLD_SHOT, fullPage: true })
    }

    // in the page's address; across a reload and an update of the page
    await becomes(() => page.evaluate(() => location.search), '?fold=form:pick,chat:page')
    await page.reload()
    await until('folded again', () => folded(chat).then(v => v || null))
    await becomes(() => folded(form), true)
    await becomes(() => shown(page, QUESTION), false)
    proj.page('p', PAGE.replace('one log per project', 'one log per page'))
    await page.waitForSelector('text=one log per page')
    await becomes(() => folded(form), true, 'folded after an update')
    await becomes(() => shown(page, QUESTION), false)
    await becomes(() => folded(chat), true)

    // docked and back: folded as it was
    await chat.locator('[data-wp-dock]').click()
    await page.locator('[data-wp-docked]:popover-open').waitFor()
    await becomes(() => chatChevron.isVisible(), false, 'no chevron on the docked bar')
    await becomes(() => chat.locator('.wp-chat-home textarea').isVisible(), true, 'shown whole in the dock')
    await page.locator('[data-wp-docked]:popover-open .wp-dock-close').click()
    await becomes(() => folded(chat), true, 'folded once back')

    // a link to the form unfolds it
    await page.locator('a[href="#form:pick"]').click()
    await until('unfolded by a link', () => folded(form).then(v => !v || null))
    await becomes(() => shown(page, QUESTION), true)

    // ☰'s line for it too
    await formChevron.click()
    await becomes(() => folded(form), true)
    await page.locator('#wp-bar .wp-bar-menu').click()
    await page.locator('#wp-outline').waitFor({ state: 'visible' })
    await page.locator('#wp-outline .wp-outline-line[data-form=pick] .wp-outline-title').first().click()
    await until('unfolded by ☰', () => folded(form).then(v => !v || null))

    // and the chat's chevron unfolds it again
    await chatChevron.click()
    await becomes(() => folded(chat), false)
    await becomes(() => shown(page, '.wp-chat-window[data-chat=page] > .wp-chat-home'), true)
    // a button in its bar does its own thing, and folds nothing
    await chat.locator(':scope > .wp-window-bar [data-wp-chat-maximize]').click()
    await becomes(() => folded(chat), false, 'the maximize button folds nothing')
    await chat.locator(':scope > .wp-window-bar [data-wp-chat-maximize]').click()

    // the bar is a control the keyboard reaches: Enter folds and unfolds
    await form.locator(':scope > .wp-fold > .wp-form-bar').focus()
    await page.keyboard.press('Enter')
    await becomes(() => folded(form), true, 'Enter folds')
    await page.keyboard.press('Enter')
    await becomes(() => folded(form), false, 'Enter unfolds')

    // folded, then the page opened bare: nothing folded
    await formChevron.click()
    await becomes(() => folded(form), true)
    await becomes(async () => /[?&]fold=form:pick(&|$)/.test(await page.evaluate(() => location.search)), true)
    await page.goto(proj.url('p'))
    await until('open', () => form.getAttribute('data-wp-open').then(v => v != null || null))
    await still()
    await becomes(() => folded(form), false, 'unfolded on the bare page')
    await becomes(() => folded(chat), false)

    assert.deepEqual(errors, [])
  },
)

test('a form folded and unfolded again keeps its bar where it was, not its chat in the middle of the view', { timeout: 90000 }, async t => {
  const filler = 'Some text of the page.\n\n'.repeat(40)
  const options = Array.from({ length: 2 }, (_, i) => `- :radio[Option ${i}]{name=x}`).join('\n')
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::form[Which one?]{name=pick}\n${options}\n:::\n\n${filler}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 6; i++) say(proj, 'pick', `Message ${i} about the question.`)
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const form = page.locator('form[name=pick]')
  await until('open', () => form.getAttribute('data-wp-open').then(v => v != null || null))
  await until('its chat drawn', async () => ((await form.locator('.wp-chat-message').count()) === 6 ? true : null))
  const chevron = form.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]')
  // what the server brings after the chat is drawn (the messages' delivery, a read) changes the layout
  // above the page's place, and the page, keeping its place, scrolls by as much: the bar is read, and
  // the chevron pressed, once nothing more has come (under load it comes late, after the bar was read)
  await page.evaluate(() => {
    const w = window as unknown as { lastChange: number }
    w.lastChange = performance.now()
    document.addEventListener('wp-server-change', () => (w.lastChange = performance.now()))
  })
  await until('the server quiet', () => page.evaluate(() => performance.now() - (window as any).lastChange > 1500 || null), 20000)
  // the form's bar a little under the header, its chat in the middle of the view, the place the page
  // would keep if the chevron didn't count as used (place.ts)
  await page.evaluate(() => {
    const f = document.querySelector('form[name=pick]')!
    scrollTo({ top: scrollY + f.getBoundingClientRect().top - 100, behavior: 'instant' })
  })
  const top = () => form.locator(':scope > .wp-fold > .wp-window-bar').evaluate(b => Math.round(b.getBoundingClientRect().top))
  const start = await top()
  for (let i = 0; i < 3; i++) {
    await chevron.click()
    await becomes(() => folded(form), true, `folded, round ${i}`)
    await still()
    await becomes(top, start, `folded, its bar stays, round ${i}`)
    await chevron.click()
    await becomes(() => folded(form), false, `unfolded, round ${i}`)
    await still()
    await becomes(top, start, `unfolded, its bar stays, round ${i}`)
  }
  assert.deepEqual(errors, [])
})

test('a form in a chat message folds as one on the page does, kept across a reload', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'page', 'One question:\n\n:::form[Which level?]{name=level}\n:radio[info]{name=x} :radio[debug]{name=x}\n:::\n')
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const asked = page.locator('#wp-main .wp-chat-message form.wp-form').first()
  await until('the form in the message', () => asked.count())
  const chevron = asked.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]')
  await becomes(() => chevron.isVisible(), true, 'it has a chevron')
  await chevron.click()
  await becomes(() => folded(asked), true)
  await becomes(() => asked.locator(':scope > .wp-fold > .wp-form-body').isVisible(), false, 'its question hidden')
  await page.reload()
  await until('folded again', () => folded(page.locator('#wp-main .wp-chat-message form.wp-form').first()).then(v => v || null))
  assert.deepEqual(errors, [])
})

test('a folded form keeps its own chat under its bar; a chat written in its prose folds with the question', { timeout: 90000 }, async t => {
  const proj = await project({
    pages: {
      p: '# Prose chat\n\n:::form[Which logger?]{name=logger}\nPino is fast.\n\n::chat{name=speed}\n\n:radio[pino]{name=x} :radio[console]{name=x}\n:::\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const form = page.locator('form[name=logger]')
  const speed = form.locator('.wp-chat-window[data-chat="logger/speed"]')
  const own = form.locator('.wp-chat-window[data-chat=logger]')
  await until('both chats drawn', async () => ((await speed.count()) && (await own.count())) || null)
  await becomes(() => speed.isVisible(), true)
  await form.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]').click()
  await becomes(() => folded(form), true)
  await becomes(() => speed.isVisible(), false, 'the chat in its prose folds with the question')
  await becomes(() => own.locator(':scope > .wp-window-bar').isVisible(), true, 'its own chat stays under the bar')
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

test('a #fragment into a folded window opens it, by the browser, and it stays open; a link too; Find-in-page reaches it', { timeout: 90000 }, async t => {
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
  const chevron = form.locator(':scope > .wp-fold > .wp-window-bar > [data-wp-unfold]')
  /** Go to `hash` as a link does, and whether the browser had opened `fold` by then, before the page heard of it. */
  const go = (hash: string, fold: string) =>
    page.evaluate(
      ([hash, fold]) => {
        location.hash = hash
        return document.querySelector<HTMLDetailsElement>(fold)!.open
      },
      [hash, fold],
    )

  // folded: the question and the chat's messages out of sight, taking no room
  const top = () => page.locator('text=Between.').evaluate(e => e.getBoundingClientRect().top + scrollY)
  const open = await top()
  await chevron.click()
  await chat.locator(':scope > .wp-window-bar > [data-wp-unfold]').click()
  await becomes(() => folded(form), true)
  await becomes(() => folded(chat), true)
  await becomes(() => page.locator('#why-ask').isVisible(), false)
  await becomes(() => chat.locator('.wp-chat-message').first().isVisible(), false)
  await becomes(async () => (await top()) < open, true, 'the folded question takes no room')
  // in reach of the browser's search. window.find, the script's way into it, passes over a closed
  // details' text the first time after a layout that skipped it, bringing it up to date, and finds
  // it the next: so it is asked twice. (Find-in-page itself opens the details for what it finds.)
  const findable = (text: string) =>
    page.evaluate(t => (window as any).find(t, false, false, true) || (window as any).find(t, false, false, true), text)
  await becomes(() => findable('Quokkas'), true)
  await becomes(() => findable('Wombats'), true)
  await becomes(() => folded(form), true, 'found, not unfolded')

  // a #fragment into the question: the browser opens the form's fold, kept as the reader's unfold
  assert.equal(await go('#why-ask', 'form[name=pick] > .wp-fold'), true, 'by the browser')
  await until('the form unfolds', () => folded(form).then(v => !v || null))
  await becomes(() => page.locator('#why-ask').isVisible(), true)

  // the same into the folded chat: a message in it
  assert.equal(await go(`#message:${said.id}`, '.wp-chat-window[data-chat=page]'), true, 'by the browser')
  await until('the chat unfolds', () => folded(chat).then(v => !v || null))
  await becomes(() => chat.locator('.wp-chat-message').first().isVisible(), true)
  await page.evaluate(() => history.replaceState(null, '', location.pathname + location.search))
  await page.reload()
  await until('the chat drawn again', () => chat.locator('.wp-chat-message').count())
  await becomes(() => folded(form), false, 'unfolded by the browser, kept so')
  await becomes(() => folded(chat), false)

  // folded again, the page's own link into the question unfolds it
  await chevron.click()
  await becomes(() => folded(form), true)
  await page.locator('a[href="#why-ask"]').click()
  await until('unfolded by a link', () => folded(form).then(v => !v || null))

  // folded, across a reload and an update
  await chevron.click()
  await page.evaluate(() => history.replaceState(null, '', location.pathname + location.search))
  await page.reload()
  await until('folded again', () => folded(form).then(v => v || null))
  proj.page('p', WINDOWS.replace('Between.', 'Between, changed.'))
  await page.waitForSelector('text=Between, changed.')
  await becomes(() => folded(form), true)
  await becomes(() => page.locator('#why-ask').isVisible(), false)
  assert.deepEqual(errors, [])
})
