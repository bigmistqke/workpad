// A form is a window (base.css .wp-window): a bar with its question's title and where it stands
// ("● unanswered", "● waiting for an agent", …), and its body. A chat in it is no window of its own:
// a band across the form, edge to edge, its bar (its title, the unread badge, ↘) and every message
// and its box under it; a form can hold several, prose between them, each named in the form
// (`<form>/<name>`; a bare `::chat` is the form's own, put there). Folded (finished), the window
// shows its bar, the answer, and a bar at its foot for each chat, which opens that chat under it; its
// ↘ docks it. With WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const shoot = async (page: Page, name: string, clip?: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    if (clip) await page.locator(clip).screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
    else await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

/** The docked chat, or none. */
const docked = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('[data-wp-docked]:popover-open')?.dataset.chat ?? '')

const PAGE = `# Logging

:::form{name=logger}
**Which logger? The one we keep for years.**

Pino writes JSON lines; jq reads them back.

::chat{name=pick}

Whichever we pick, the name goes in the config.

::chat

:radio[pino]{name=x} :radio[console + jq]{name=x}
:::

:::form{name=plain}
### A heading as the title

:radio[Yes]{name=y} :radio[No]{name=y}
:::

:::form{name=lead}
**Is this it?** The words after the question stay in the form.

:radio[Yes]{name=z}
:::

::image[The new onboarding]{src="shot.svg" compose=window}
`

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="400" height="120" fill="#8ab"/></svg>'

test('form window: its bar holds the title and the state; chats are bands across it, prose between', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { w: PAGE }, files: { '.workpad/pages/shot.svg': SVG } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 1100 })
  for (let i = 1; i <= 6; i++) say(proj, 'w', 'logger/pick', i % 2 ? `agent line ${i}` : `more ${i}`)
  say(proj, 'w', 'logger', 'is pino fast?')
  await page.goto(proj.url('w'))
  const form = page.locator('form[name=logger]')
  await page.waitForSelector('form[name=logger][data-wp-open]')

  // a window: framed all round, its bar on top with the title (taken out of the body) and the state
  await becomes(() => form.evaluate(f => f.classList.contains('wp-window')), true)
  const bar = form.locator(':scope > .wp-fold > .wp-form-bar')
  await becomes(bar.locator('.wp-window-title'), 'Which logger?')
  // only the first sentence: the rest stays at the top of the body, in bold as written
  await becomes(
    async () => (await form.locator('.wp-form-body > p').first().textContent())!.trim(),
    'The one we keep for years.',
  )
  await becomes(
    () => form.locator('.wp-form-body > p strong', { hasText: 'Which logger' }).count(),
    0,
    'not said again',
  )
  // every window's title in one face: the form's, a chat's, the image window's
  const faces = await page.evaluate(() =>
    [...document.querySelectorAll('.wp-window-title')].map(t => getComputedStyle(t).fontFamily),
  )
  assert.equal(new Set(faces).size, 1, `one face: ${[...new Set(faces)].join(' | ')}`)
  const state = () => bar.locator('.wp-form-state').evaluate(el => getComputedStyle(el, '::before').content)
  await becomes(state, '"● unanswered"')
  const frame = await form.evaluate(el => getComputedStyle(el).borderLeftWidth)
  assert.notEqual(frame, '0px')
  // the bar is one line, the state after the title
  const [title, word] = await Promise.all([
    bar.locator('.wp-window-title').boundingBox(),
    bar.locator('.wp-form-state').boundingBox(),
  ])
  assert.ok(word!.x > title!.x + title!.width - 1, 'the state after the title')
  assert.ok(Math.abs(word!.y + word!.height / 2 - (title!.y + title!.height / 2)) < 4, 'on one line')
  // centred in the bar, as its icons
  const barBox = (await bar.boundingBox())!
  assert.ok(Math.abs(word!.y + word!.height / 2 - (barBox.y + barBox.height / 2)) < 1.5, 'centred in the bar')

  // a heading as the title; a bold question leading a paragraph, the rest kept
  await becomes(() => page.textContent('form[name=plain] .wp-form-bar .wp-window-title'), 'A heading as the title')
  await becomes(() => page.locator('form[name=plain] .wp-form-body h3').count(), 0)
  await becomes(() => page.textContent('form[name=lead] .wp-form-bar .wp-window-title'), 'Is this it?')
  await becomes(
    async () => (await page.textContent('form[name=lead] .wp-form-body > p'))!.trim(),
    'The words after the question stay in the form.',
  )

  // its chats, in order, prose between: each a band across the form, edge to edge
  const chats = form.locator('.wp-chat-window')
  await becomes(() => chats.evaluateAll(cs => cs.map(c => (c as HTMLElement).dataset.chat)), ['logger/pick', 'logger'])
  await becomes(() => chats.evaluateAll(cs => cs.map(c => (c as HTMLElement).dataset.form)), ['logger', 'logger'])
  // the question's parts, then its own chat, after the fold that holds the question
  const order = await form.evaluate(f =>
    [...f.querySelector(':scope > .wp-fold > .wp-form-body')!.children, ...f.querySelectorAll(':scope > .wp-form-chat')].map(el =>
      el.classList.contains('wp-form-chat') ? `chat:${el.querySelector<HTMLElement>('[data-chat]')?.dataset.chat}` : (el.textContent ?? '').trim().slice(0, 12),
    ),
  )
  assert.deepEqual(order.slice(1, 5), ['Pino writes ', 'chat:logger/pick', 'Whichever we', 'chat:logger'])
  const outer = (await form.boundingBox())!
  for (const box of await chats.evaluateAll(cs => cs.map(c => c.getBoundingClientRect().toJSON()))) {
    assert.ok(Math.abs(box.x - outer.x) <= 1.5, `edge to edge on the left: ${box.x} ${outer.x}`)
    assert.ok(Math.abs(box.x + box.width - (outer.x + outer.width)) <= 1.5, 'and on the right')
  }
  const pick = chats.nth(0)
  await becomes(() => pick.evaluate(c => c.classList.contains('wp-window-band')), true)
  // in a form: a speech bubble for its title (the form's bar names the question), no count
  await becomes(() => pick.locator('.wp-window-bar .wp-window-title').count(), 0)
  const icon = pick.locator('.wp-window-bar .wp-chat-icon')
  await becomes(() => icon.getAttribute('aria-label'), 'chat pick')
  await becomes(() => icon.locator('svg').getAttribute('stroke'), 'currentColor')
  await becomes(() => pick.getAttribute('data-title'), 'pick', 'the dock still names it')
  await becomes(() => pick.locator('.wp-window-bar .wp-window-count').count(), 0)
  // every message, and its box
  await until('drawn', async () => (await pick.locator('.wp-chat-home .wp-chat-message').count()) === 6 || null)
  await becomes(() => pick.locator('.wp-chat-home .wp-chat-message:visible').count(), 6)
  await becomes(() => pick.locator('.wp-chat-home textarea').isVisible(), true)
  // the own chat, placed: Settle in its box, as in every chat of the form
  await becomes(() => chats.nth(1).locator('.wp-window-bar .wp-chat-icon').getAttribute('aria-label'), 'chat logger')
  // the box and its buttons: one height
  const heights = await chats
    .nth(1)
    .locator('.wp-chat-input')
    .evaluate(row => [...row.querySelectorAll('textarea, button')].map(el => el.getBoundingClientRect().height))
  assert.equal(new Set(heights).size, 1, `one height: ${heights.join(' ')}`)
  await becomes(() => pick.locator('.wp-chat-settle').isVisible(), true, 'a chat written in the form settles it too')
  await shoot(page, 'form-window-open', 'form[name=logger]')

  // the page's chat: its label is its title, no line of prose above it
  const pageChat = page.locator('.wp-chat-window[data-chat=page]')
  await becomes(pageChat.locator('.wp-window-title'), 'Questions or remarks about this page')
  await becomes(() => page.locator('.wp-chat-block > p').count(), 0)
  await shoot(page, 'page-chat', '.wp-chat-block')

  // a link to it: #chat:logger/pick
  await becomes(() => page.locator('[id="chat:logger/pick"]').count(), 1)

  // the image window: its bar, the same icons (no background)
  const img = page.locator('.wp-window:has(img)')
  await becomes(img.locator('.wp-window-title'), 'The new onboarding')
  await becomes(
    () => img.locator('[data-wp-maximize]').evaluate(b => getComputedStyle(b).backgroundColor),
    'rgba(0, 0, 0, 0)',
  )
  await shoot(page, 'window-image', '.wp-window:has(img)')

  // answering: "● waiting for an agent" in the bar
  await page.check('form[name=logger] input[value=pino]')
  await page.click('form[name=logger] button.wp-primary')
  await until('pending', async () => ((await state()) === '"● waiting for an agent"' || null))

  // an agent takes it: folded, its bar, the answer, a bar for each chat
  const wait = proj.spawn('listen', '--page', 'w')
  await until('a watch listens', async () => (await (await fetch(proj.url('api/wp/listeners?page=w'))).json()).length === 1 || null)
  await proj.handle('logger')
  await page.waitForSelector('form[name=logger][data-wp-folded] .wp-folded')
  const box = form.locator('.wp-folded')
  await becomes(box.locator('.wp-folded-question'), 'Which logger?')
  await becomes(box.locator('.wp-folded-choice'), 'pino')
  const feet = box.locator('.wp-folded-chat')
  await becomes(
    () => feet.evaluateAll(fs =>
      fs.map(f => [
        f.querySelector('.wp-window-title')!.textContent,
        // what opens it (its title, an unread badge), then ↘
        [...f.children].map(c => c.className).join(' '),
        [...f.firstElementChild!.children].map(c => c.className).join(' '),
      ]),
    ),
    [
      ['pick', 'wp-folded-chat-open wp-window-button wp-folded-chat-dock', 'wp-window-name wp-unread-badge'],
      ['1 message', 'wp-folded-chat-open wp-window-button wp-folded-chat-dock', 'wp-window-name wp-unread-badge'],
    ],
  )
  await becomes(() => form.locator('.wp-chat-window').first().isHidden(), true, 'no messages folded')
  await shoot(page, 'form-window-folded', 'form[name=logger]')

  // each bar opens its own chat under the question, the form still folded
  await feet.nth(0).locator('.wp-folded-chat-open').click()
  await until('pick open', async () => (await pick.locator('.wp-chat-home textarea').isVisible()) || null)
  await becomes(() => form.evaluate(f => f.hasAttribute('data-wp-folded')), true, 'still folded')
  await becomes(() => form.locator('.wp-chat-window[data-chat=logger]').isHidden(), true, 'the other stays in its bar')
  await becomes(() => docked(page), '', 'nothing docked')
  // opened there, its maximize button maximizes it; it doesn't fold it back into its bar
  await pick.locator(':scope > .wp-window-bar [data-wp-chat-maximize]').click()
  await until('maximized', async () => ((await pick.getAttribute('data-wp-chat-maximized')) === '' || null))
  await becomes(() => pick.locator('.wp-chat-home textarea').isVisible(), true, 'still open, maximized')
  await pick.locator(':scope > .wp-window-bar [data-wp-chat-maximize]').click()
  await until('restored', async () => ((await pick.getAttribute('data-wp-chat-maximized')) === null || null))
  await becomes(() => pick.locator('.wp-chat-home textarea').isVisible(), true, 'still open')
  // each bar's ↘ docks its own chat, lit
  await feet.nth(1).locator('.wp-folded-chat-dock').click()
  await until('logger in the dock', async () => ((await docked(page)) === 'logger' || null))
  await until('lit', async () => (await feet.nth(1).evaluate(f => f.hasAttribute('data-wp-docked'))) || null)
  await becomes(() => feet.nth(0).evaluate(f => f.hasAttribute('data-wp-docked')), false)
  await pick.locator('[data-wp-dock]').click()
  await until('pick in the dock', async () => ((await docked(page)) === 'logger/pick' || null))
  // docked, it is its window: its bar, its title (a chat written in the form: its own), no count
  const panel = page.locator('[data-wp-docked]:popover-open')
  await becomes(() => panel.evaluate(p => p.classList.contains('wp-window')), true)
  await becomes(
    () => panel.locator(':scope > .wp-window-bar > .wp-window-name').evaluate(el => getComputedStyle(el, '::before').content),
    '"pick"',
  )
  await becomes(() => panel.locator('.wp-window-bar .wp-window-count').count(), 0)
  await until('all six in the dock', async () => (await panel.locator('.wp-chat-message:visible').count()) === 6 || null)
  await shoot(page, 'dock-panel')
  wait.kill()
  assert.deepEqual(errors, [])
})

test('form window: --settles from a chat written in a form settles that form', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { s: PAGE }, files: { '.workpad/pages/shot.svg': SVG } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('s'))
  await page.waitForSelector('form[name=logger][data-wp-open]')
  const out = proj.run(
    ['append', '--page', 's', '--type', 'chat:message', '--data', '{"chat":"logger/pick"}', '--settles', '--text-file', '-'],
    { input: 'pino, then.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /settled logger/)
  await page.waitForSelector('form[name=logger][data-wp-settled][data-wp-folded]')
  await until('its message', async () => (await page.textContent('form[name=logger] .wp-folded-message')) === 'pino, then.' || null)
  await becomes(() => page.locator('form[name=logger] .wp-folded-chat').count(), 2)
  assert.deepEqual(errors, [])
})
