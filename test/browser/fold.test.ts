// An open form's window and a chat's fold to their bar: the chevron at the bar's end, or a click on
// the bar, folds and unfolds it. Folding only hides: a folded open form still says "unanswered" and
// still waits (the tab title), a folded chat's bar still counts its unread messages, and a new one
// unfolds nothing. The fold is the reader's, kept in this browser across a reload and the page's
// updates. ☰, a pill or a link (#form:…) going to a folded window unfolds it. A docked chat that was
// folded is folded again once back. One part alone (`/<page>/~<part>`) has no chevron. With
// WORKPAD_FOLD_SHOT set, a screenshot of the page with a folded form and a folded chat, there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const PAGE = `# Fold

[to the question](#form:pick)

:::form[Which logger?]{name=pick}
Which logger do we use?

:radio[pino]{name=x} :radio[console + jq]{name=x}
:::

Storage: one log per project.

::chat{name=page}
`

const say = (proj: Project, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const shown = (page: Page, selector: string) => page.locator(selector).first().isVisible()
// the form's question: its body, less its chats (which a fold leaves)
const QUESTION = 'form[name=pick] > .wp-form-body > :not(.wp-form-chat)'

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
    const formChevron = form.locator(':scope > .wp-window-bar > [data-wp-unfold]')
    const chatChevron = chat.locator(':scope > .wp-window-bar > [data-wp-unfold]')
    assert.equal(await formChevron.isVisible(), true, 'the form has a chevron')
    assert.equal(await chatChevron.isVisible(), true, 'the chat has a chevron')
    assert.equal(
      await form.locator('.wp-chat-window[data-chat=pick] > .wp-window-bar > [data-wp-unfold]').isVisible(),
      true,
      "the form's own chat too",
    )
    assert.equal(await formChevron.getAttribute('aria-expanded'), 'true')

    // the form's chevron folds it: its bar, with its state; still open, still waiting
    await formChevron.click()
    assert.equal(await form.getAttribute('data-wp-collapsed'), '')
    assert.equal(await shown(page, QUESTION), false, 'its body hidden')
    assert.equal(await shown(page, 'form[name=pick] .wp-chat-window[data-chat=pick] > .wp-window-bar'), true, 'its chat stays')
    assert.equal(await shown(page, 'form[name=pick] .wp-chat-window[data-chat=pick] > .wp-chat-home'), true, 'open, as it was')
    assert.equal(await form.locator(':scope > .wp-form-bar').isVisible(), true)
    assert.equal(await formChevron.getAttribute('aria-expanded'), 'false')
    const state = await form.locator('.wp-form-state').evaluate(el => getComputedStyle(el, '::before').content)
    assert.equal(state, '"● unanswered"')
    assert.notEqual(await form.getAttribute('data-wp-open'), null, 'still open')
    await until('still waiting', async () => (await page.title()).startsWith('(!') || null)

    // a click on the chat's title folds it; its unread badge stays in the bar
    await chat.locator(':scope > .wp-window-bar .wp-window-title').click()
    assert.equal(await chat.getAttribute('data-wp-collapsed'), '')
    assert.equal(await shown(page, '.wp-chat-window[data-chat=page] > .wp-chat-home'), false)
    say(proj, 'page', 'One more thing.')
    await until('its badge', () =>
      chat
        .locator(':scope > .wp-window-bar .wp-unread-badge')
        .isVisible()
        .then(v => v || null),
    )
    assert.equal(await chat.getAttribute('data-wp-collapsed'), '', 'a new message unfolds nothing')
    if (process.env.WORKPAD_FOLD_SHOT) {
      await page.evaluate(() => scrollTo(0, 0))
      await page.waitForTimeout(200)
      await page.screenshot({ path: process.env.WORKPAD_FOLD_SHOT, fullPage: true })
    }

    // across a reload and an update of the page
    await page.reload()
    await until('folded again', () => chat.getAttribute('data-wp-collapsed').then(v => v === '' || null))
    assert.equal(await form.getAttribute('data-wp-collapsed'), '')
    assert.equal(await shown(page, QUESTION), false)
    proj.page('p', PAGE.replace('one log per project', 'one log per page'))
    await page.waitForSelector('text=one log per page')
    assert.equal(await form.getAttribute('data-wp-collapsed'), '', 'folded after an update')
    assert.equal(await shown(page, QUESTION), false)
    assert.equal(await chat.getAttribute('data-wp-collapsed'), '')

    // docked and back: folded as it was
    await chat.locator('[data-wp-chat-dock]').click()
    await page.locator('#wp-dock:not([hidden])').waitFor()
    assert.equal(await chatChevron.isVisible(), false, 'no chevron on the docked bar')
    await page.locator('#wp-dock .wp-chat-panel-close').click()
    assert.equal(await chat.getAttribute('data-wp-collapsed'), '', 'folded once back')

    // a link to the form unfolds it
    await page.locator('a[href="#form:pick"]').click()
    await until('unfolded by a link', () => form.getAttribute('data-wp-collapsed').then(v => v == null || null))
    assert.equal(await shown(page, QUESTION), true)

    // ☰'s line for it too
    await formChevron.click()
    assert.equal(await form.getAttribute('data-wp-collapsed'), '')
    await page.locator('#wp-bar .wp-bar-menu').click()
    await page.locator('#wp-outline').waitFor({ state: 'visible' })
    await page.locator('#wp-outline .wp-outline-line[data-form=pick] .wp-outline-title').first().click()
    await until('unfolded by ☰', () => form.getAttribute('data-wp-collapsed').then(v => v == null || null))

    // and the chat's chevron unfolds it again
    await chatChevron.click()
    assert.equal(await chat.getAttribute('data-wp-collapsed'), null)
    assert.equal(await shown(page, '.wp-chat-window[data-chat=page] > .wp-chat-home'), true)

    // one part alone: nothing folds, no chevron
    await formChevron.click()
    await page.goto(proj.url('p/~form:pick'))
    await until('the part', () => page.locator('form[name=pick][data-wp-open]').count())
    assert.equal(
      await page.locator('form[name=pick] [data-wp-unfold]').first().isVisible(),
      false,
      'no chevron on a part',
    )
    assert.equal(await shown(page, QUESTION), true)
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
  const chevron = form.locator(':scope > .wp-window-bar > [data-wp-unfold]')
  // the form's bar a little under the header, its chat in the middle of the view, the place the page
  // would keep if the chevron didn't count as used (place.ts)
  await page.evaluate(() => {
    const f = document.querySelector('form[name=pick]')!
    scrollTo({ top: scrollY + f.getBoundingClientRect().top - 100, behavior: 'instant' })
  })
  const top = () => form.locator(':scope > .wp-window-bar').evaluate(b => Math.round(b.getBoundingClientRect().top))
  const start = await top()
  for (let i = 0; i < 3; i++) {
    await chevron.click()
    assert.equal(await form.getAttribute('data-wp-collapsed'), '', `folded, round ${i}`)
    await page.waitForTimeout(100)
    assert.equal(await top(), start, `folded, its bar stays, round ${i}`)
    await chevron.click()
    assert.equal(await form.getAttribute('data-wp-collapsed'), null, `unfolded, round ${i}`)
    await page.waitForTimeout(100)
    assert.equal(await top(), start, `unfolded, its bar stays, round ${i}`)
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
  const chevron = asked.locator(':scope > .wp-window-bar > [data-wp-unfold]')
  assert.equal(await chevron.isVisible(), true, 'it has a chevron')
  await chevron.click()
  assert.equal(await asked.getAttribute('data-wp-collapsed'), '')
  assert.equal(await asked.locator(':scope > .wp-form-body').isVisible(), false, 'its question hidden')
  await page.reload()
  await until('folded again', () =>
    page
      .locator('#wp-main .wp-chat-message form.wp-form')
      .first()
      .getAttribute('data-wp-collapsed')
      .then(v => v === '' || null),
  )
  assert.deepEqual(errors, [])
})
