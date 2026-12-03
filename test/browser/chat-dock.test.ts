// A chat is a window where its question is: its last four messages and the box, a line saying how
// many came earlier (which opens its panel in the dock), and a title bar that moves it to the dock at
// the bottom right (its panel opens) and back, the reader's choice kept. Docked, a line stays in its
// place. The dock has a bubble per chat with talk in it, the newest first, with how many
// are unread; a click opens its panel, one at a time. When the agent writes, nothing opens: the badge
// counts it. A chat whose form is gone is a bubble too, marked. A jump to a message in a docked chat,
// or one earlier than its window shows, opens its panel at the message. With WORKPAD_SHOTS set,
// screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

/** Where a chat is, as this browser keeps it, set before the page loads. */
const keep = (page: Page, places: Record<string, string>) =>
  page.addInitScript(p => {
    for (const [chat, place] of Object.entries(p))
      localStorage.setItem(`wp-chat-place:${location.pathname}|${chat}`, place)
  }, places)

const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const openPanels = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.wp-chat-panel:popover-open')].map(p => p.dataset.chat),
  )

test('a chat as a window: dock (its panel opens), and back, kept across a reload', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      q: '# Q\n\n:::form{name=pick}\nWhich logger?\n\n:radio[pino]{name=x}\n:radio[console + jq]{name=x}\n:::\n\nStorage: one log per project.\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'pick', 'It is, but its transports run in a worker.')
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('q'))
  const win = page.locator('form[name=pick] .wp-chat-window')
  await until('its message', () => win.locator('.wp-chat-message').count())
  assert.equal(await win.locator('.wp-chat-title').textContent(), 'pick')
  assert.equal(await win.getAttribute('data-place'), 'open')
  assert.equal(await win.locator('.wp-chat-earlier').count(), 0, 'nothing earlier')
  await until('read once in view', async () => (await win.locator('.wp-chat-fresh').count()) === 0 || null)
  await shoot(page, 'chat-window-open')
  // the reader talks from there
  await win.locator('textarea').fill('and winston?')
  await win.locator('textarea').press('Enter')
  await until('sent', () => proj.events().find(e => e.data?.text === 'and winston?') ?? null)

  // docked: a line in its place, a bubble in the dock, and its panel open at once
  await win.locator('[data-wp-chat-dock]').click()
  assert.equal(await win.getAttribute('data-place'), 'docked')
  assert.equal((await win.locator('.wp-chat-away').innerText()).trim(), 'pick is in the dock ↘ · bring it back')
  assert.ok(await win.locator('.wp-chat-bar').isHidden(), 'only the line')
  const bubble = page.locator('#wp-chat-dock .wp-chat-dock-bubble[data-chat=pick]')
  await bubble.waitFor()
  assert.deepEqual(await openPanels(page), ['pick'], 'its panel opens at once')
  assert.equal(await page.locator('.wp-chat-panel[data-chat=pick] .wp-chat').count(), 1, 'its messages in the panel')
  await page.keyboard.press('Escape')
  await page.reload()
  await until('still docked after a reload', async () => (await win.getAttribute('data-place')) === 'docked' || null)
  assert.deepEqual(await openPanels(page), [], 'a reload opens nothing')
  await bubble.click()
  assert.deepEqual(await openPanels(page), ['pick'])
  const panel = page.locator('.wp-chat-panel[data-chat=pick]')
  await until('its messages', () =>
    panel
      .locator('.wp-chat-message')
      .count()
      .then(n => n === 2 || null),
  )
  // a form's chat links to its question; its scroll stays in it
  assert.equal(await panel.locator('.wp-chat-panel-question').getAttribute('href'), '#form:pick')
  assert.equal(await panel.locator('.wp-chat').evaluate(el => getComputedStyle(el).overscrollBehaviorY), 'contain')
  // its box sends from the dock
  await panel.locator('textarea').fill('ok, jq then')
  await panel.locator('textarea').press('Enter')
  await until(
    'sent from the dock',
    () => proj.events().find(e => e.data?.text === 'ok, jq then' && e.data.chat === 'pick') ?? null,
  )
  await shoot(page, 'chat-dock-panel')
  // and settles its question from there
  await panel.locator('.wp-chat-settle').click()
  await until('settled', () => proj.events().find(e => e.type === 'form:settle' && e.data.form === 'pick') ?? null)
  await until('marked settled', () =>
    page.locator('form[name=pick]').evaluate(f => f.hasAttribute('data-wp-settled') || null),
  )
  await panel.locator('.wp-chat-settle', { hasText: 'Reopen' }).waitFor()

  // ↖ page: back into the page, open, the panel closed
  await panel.locator('[data-wp-chat-undock]').click()
  assert.deepEqual(await openPanels(page), [])
  assert.equal(await win.getAttribute('data-place'), 'open')
  assert.equal(await win.locator('.wp-chat-message').count(), 3, 'its messages back in the window')
  assert.ok(await win.locator('.wp-chat-message').first().isVisible())

  // bring it back from the line in its place: the panel closes too
  await win.locator('[data-wp-chat-dock]').click()
  assert.deepEqual(await openPanels(page), ['pick'])
  await win.locator('.wp-chat-back').click()
  assert.deepEqual(await openPanels(page), [])
  assert.equal(await win.getAttribute('data-place'), 'open')
  assert.ok(await win.locator('.wp-chat-message').first().isVisible())
  await page.reload()
  await until('open after a reload', async () => (await win.getAttribute('data-place')) === 'open' || null)
  assert.deepEqual(errors, [])
})

test(
  'the dock: the newest first, a badge when the agent writes, nothing opens, one panel at a time',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=older}\n:::\n\n:::chat{name=newer}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await keep(page, { older: 'docked', newer: 'docked' })
    say(proj, 'p', 'older', 'first')
    await new Promise(r => setTimeout(r, 20))
    say(proj, 'p', 'newer', 'second')
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    const bubbles = () =>
      page.$$eval('#wp-chat-dock .wp-chat-dock-bubble', list =>
        list.map(b => ({
          chat: (b as HTMLElement).dataset.chat,
          badge: (b.querySelector('.wp-chat-dock-badge') as HTMLElement).hidden
            ? ''
            : b.querySelector('.wp-chat-dock-badge')!.textContent,
          x: Math.round(b.getBoundingClientRect().left),
        })),
      )
    // both, once what is unread is known (it comes after the page's first draw)
    let list = await until('both bubbles', async () => {
      const l = await bubbles()
      return l.length === 2 && l.every(b => b.badge) ? l : null
    })
    assert.deepEqual(
      list.map(b => [b.chat, b.badge]),
      [
        ['newer', '1'],
        ['older', '1'],
      ],
      'the newest first, each with its unread count',
    )
    assert.ok(list[0].x > list[1].x, 'the newest nearest the corner')
    // at the bottom right of the window, the page chat (no talk) not there
    const box = await page.$eval('#wp-chat-dock', el => {
      const r = el.getBoundingClientRect()
      return { right: innerWidth - r.right, bottom: innerHeight - r.bottom }
    })
    assert.ok(box.right < 30 && box.bottom < 30, `bottom right (${JSON.stringify(box)})`)

    // the agent writes: the badge counts it, the chat comes first, nothing opens
    say(proj, 'p', 'older', 'and more')
    list = await until('the count goes up', async () => {
      const l = await bubbles()
      return l[0]?.chat === 'older' && l[0].badge === '2' ? l : null
    })
    assert.deepEqual(await openPanels(page), [], 'nothing opened')
    // the title bar of the window says so too
    assert.equal(await page.locator('.wp-chat-window[data-chat=older] .wp-chat-fresh').textContent(), '2 new')

    // a click opens its panel; read there, its badge goes
    await page.click('#wp-chat-dock .wp-chat-dock-bubble[data-chat=older]')
    assert.deepEqual(await openPanels(page), ['older'])
    await until('read', async () => (await bubbles()).find(b => b.chat === 'older')!.badge === '' || null)
    // another: it takes the place of the first
    await page.click('#wp-chat-dock .wp-chat-dock-bubble[data-chat=newer]')
    assert.deepEqual(await openPanels(page), ['newer'], 'one panel at a time')
    // Esc closes it, as a click outside does
    await page.keyboard.press('Escape')
    assert.deepEqual(await openPanels(page), [])
    await page.click('#wp-chat-dock .wp-chat-dock-bubble[data-chat=newer]')
    await page.mouse.click(200, 200)
    assert.deepEqual(await openPanels(page), [])
    assert.deepEqual(errors, [])
  },
)

test(
  'a chat window shows its last four messages; "n earlier" opens them all in the dock',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\nSome text.\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // one run of the agent's: the first the window shows follows one it doesn't
    for (let i = 0; i < 4; i++) say(proj, 'p', 'talk', `An earlier note ${i}`)
    for (let i = 0; i < 8; i++) say(proj, 'p', 'talk', `Message ${i}: a line of talk from the agent.`)
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto(proj.url('p'))
    const win = page.locator('.wp-chat-window[data-chat=talk]')
    await until('its messages', async () => ((await win.locator('.wp-chat-message').count()) === 12 || null))
    const shown = () =>
      win.locator('.wp-chat-home .wp-chat-message').evaluateAll(list =>
        list.filter(m => m.getClientRects().length).map(m => m.querySelector('.wp-chat-bubble')!.textContent!.trim()),
      )
    assert.deepEqual(await shown(), [4, 5, 6, 7].map(i => `Message ${i}: a line of talk from the agent.`), 'the last four')
    // the first shown says who wrote it, though it follows the same author's
    const first = win.locator('.wp-chat-home .wp-chat-message[data-first-shown]')
    assert.equal(await first.getAttribute('data-follows'), '', 'it follows one not shown')
    assert.ok(await first.locator('.wp-chat-who').isVisible(), 'its author shown')
    assert.equal(
      await win.locator('.wp-chat-home .wp-chat-message[data-follows]:not([data-first-shown]) .wp-chat-who').first().isVisible(),
      false,
      'the others follow it',
    )
    const earlier = win.locator('.wp-chat-earlier')
    assert.equal((await earlier.textContent())!.trim(), '8 earlier · open in the dock')
    await shoot(page, 'chat-window-last-four')
    // a new message: still four, one more earlier
    say(proj, 'p', 'talk', 'Message 8: one more.')
    await until('one more earlier', async () => ((await earlier.textContent())!.trim() === '9 earlier · open in the dock' || null))
    assert.equal((await shown()).length, 4)
    // the line opens its panel, which has them all
    await earlier.click()
    assert.deepEqual(await openPanels(page), ['talk'])
    const panel = page.locator('.wp-chat-panel[data-chat=talk]')
    const inPanel = await panel
      .locator('.wp-chat-message')
      .evaluateAll(list => list.filter(m => m.getClientRects().length).length)
    assert.equal(inPanel, 13, 'all of them in the panel')
    assert.ok(await win.locator('.wp-chat-away').isVisible(), 'the window: a line in its place')
    // closed, they are back in the window, four of them
    await page.keyboard.press('Escape')
    assert.equal(await win.getAttribute('data-place'), 'open')
    assert.equal((await shown()).length, 4)
    // a stored 'folded' (an older place) is just open
    await page.evaluate(() => localStorage.setItem(`wp-chat-place:${location.pathname}|talk`, 'folded'))
    await page.reload()
    await until('open', async () => (await win.getAttribute('data-place')) === 'open' || null)
    await until('four shown', async () => ((await shown()).length === 4 || null))
    assert.deepEqual(errors, [])
  },
)

test(
  'a chat whose form is gone is a bubble in the dock, marked, until the form is back',
  { timeout: 60000 },
  async t => {
    const FORM = ':::form{name=pick}\n:radio[A]{name=x}\n:::\n'
    const proj = await project({ pages: { q: `# Q\n\n${FORM}` } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    say(proj, 'q', 'pick', 'about pick')
    await page.goto(proj.url('q'))
    await until('the thread under its form', () =>
      page.evaluate(() => document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('about pick')),
    )
    const bubble = page.locator('#wp-chat-dock .wp-chat-dock-bubble[data-chat=pick]')
    await bubble.waitFor()
    assert.equal(await bubble.getAttribute('data-orphan'), null, 'on the page')

    // the writer removes the form: its chat is a marked bubble, and no list after the page
    proj.page('q', '# Q\n\nThe question is gone.\n')
    await until('marked', async () => (await bubble.getAttribute('data-orphan')) === '' || null)
    assert.equal(await bubble.locator('.wp-chat-dock-name').textContent(), '⚑ pick')
    assert.equal(await page.locator('.wp-orphans').count(), 0, 'no list after the page')
    await bubble.click()
    const panel = page.locator('.wp-chat-panel[data-chat=pick]')
    assert.ok(await panel.locator('.wp-chat-panel-note').isVisible(), 'it says its question is gone')
    assert.ok((await panel.textContent())!.includes('about pick'))
    // the agent can still answer in it; a record, not something to read
    say(proj, 'q', 'pick', 'still here')
    await until('the answer shows', async () => (await panel.textContent())!.includes('still here') || null)
    assert.ok(await bubble.locator('.wp-chat-dock-badge').isHidden(), 'no badge')
    assert.ok(await page.locator('[data-toast=unread]').isHidden(), 'no pill for it')
    assert.doesNotMatch(await page.title(), /\(!/, 'no badge in the tab title')
    await page.keyboard.press('Escape')

    // the form comes back: so does its chat, under it
    proj.page('q', `# Q\n\n${FORM}`)
    await until('back under its form', () =>
      page.evaluate(() => !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here')),
    )
    await until('not marked', async () => (await bubble.getAttribute('data-orphan')) === null || null)
    assert.deepEqual(errors, [])
  },
)

test('a jump to a message in a docked chat, or earlier than a window shows, opens its panel there', { timeout: 60000 }, async t => {
  const filler = 'Text before the chat.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n:::chat{name=side}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await keep(page, { talk: 'docked' })
  for (let i = 0; i < 14; i++)
    say(proj, 'p', 'talk', `Message ${i}: a line of talk, long enough to wrap once or twice in the panel.`)
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const pill = page.locator('[data-toast=unread]')
  await pill.waitFor({ state: 'visible' })
  assert.equal(await pill.locator('.wp-toast-meta').textContent(), '– of 14')
  const scroll0 = await page.evaluate(() => scrollY)
  await pill.click()
  // the first: in the dock, its panel opens at it, lit, and the page stays where it was
  assert.deepEqual(await openPanels(page), ['talk'])
  const first = await until('in view in the panel', () =>
    page.evaluate(() => {
      const panel = document.querySelector('.wp-chat-panel[data-chat=talk] .wp-chat')!.getBoundingClientRect()
      const m = document.querySelector('.wp-chat-panel[data-chat=talk] .wp-chat-message')!
      const r = m.getBoundingClientRect()
      return r.top >= panel.top && r.top < panel.top + 40 ? { lit: m.classList.contains('wp-flash') } : null
    }),
  )
  assert.ok(first.lit, 'lit up')
  assert.equal(await page.evaluate(() => scrollY), scroll0, 'the page not scrolled')

  // a link to an open chat's message earlier than its last four opens its panel there (the chat stays open)
  await page.keyboard.press('Escape')
  const sideMessage = say(proj, 'p', 'side', 'An older message, not among the last four.')
  for (let i = 0; i < 4; i++) say(proj, 'p', 'side', `Later ${i}`)
  const side = page.locator('.wp-chat-window[data-chat=side]')
  await until('its messages', async () => ((await side.locator('.wp-chat-message').count()) === 5 || null))
  assert.ok(await side.locator('.wp-chat-message').first().isHidden(), 'the oldest not shown in the window')
  await page.evaluate(id => (location.hash = `#message:${id}`), sideMessage.id)
  await until('its panel', async () => (await openPanels(page))[0] === 'side' || null)
  await until('the message in view there', () =>
    page.evaluate(id => {
      const el = document.getElementById(`message:${id}`)!
      return !!el.closest('.wp-chat-panel') && el.getBoundingClientRect().height > 0
    }, sideMessage.id),
  )
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.wp-chat-window[data-chat=side]').getAttribute('data-place'), 'open')
  assert.ok(await page.locator('.wp-chat-window[data-chat=side] .wp-chat-home .wp-chat').count(), 'back in its window')
  assert.deepEqual(errors, [])
})

test('a bubble\'s × takes the chat out of the dock until it has a new message', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=docked}\n:::\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'p', 'docked', 'one')
  say(proj, 'p', 'talk', 'two')
  await page.goto(proj.url('p'))
  await page.click('.wp-chat-window[data-chat=docked] [data-wp-chat-dock]')
  const names = () => page.$$eval('#wp-chat-dock .wp-chat-dock-bubble', l => l.map(b => (b as HTMLElement).dataset.chat).sort())
  await until('both bubbles', async () => ((await names()).length === 2 || null))
  // a docked chat: back into the page, its bubble gone
  await page.click('#wp-chat-dock .wp-chat-dock-item:has([data-chat=docked]) .wp-chat-dock-close')
  await until('docked one gone', async () => (String(await names()) === 'talk' || null))
  assert.equal(await page.getAttribute('.wp-chat-window[data-chat=docked]', 'data-place'), 'open')
  // a chat with talk: its bubble goes, and stays gone across a reload
  await page.click('#wp-chat-dock .wp-chat-dock-item:has([data-chat=talk]) .wp-chat-dock-close')
  await until('dock empty', async () => ((await page.isHidden('#wp-chat-dock')) || null))
  await page.reload()
  await page.waitForTimeout(500)
  assert.deepEqual(await names(), [])
  // a new message brings it back
  say(proj, 'p', 'talk', 'three')
  await until('back with the new message', async () => (String(await names()) === 'talk' || null))
  assert.deepEqual(errors, [])
})

test('screenshots: the toasts at the top right with the dock', { timeout: 60000 }, async t => {
  if (!SHOTS) return t.skip('WORKPAD_SHOTS is not set')
  const filler = 'A paragraph of the page.\n\n'.repeat(30)
  const proj = await project({
    pages: {
      p: `# P\n\n${filler}:::form{name=logger}\nWhich logger?\n\n:radio[pino]{name=x}\n:radio[console + jq]{name=x}\n:::\n\n${filler}:::form{name=storage}\nWhere?\n\n:radio[per project]{name=x}\n:::\n\n${filler}`,
    },
  })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await keep(page, { logger: 'docked', storage: 'docked' })
  say(proj, 'p', 'logger', 'console + jq it is. Storage: one log per project.')
  say(proj, 'p', 'storage', 'One log per project, or per page?')
  await page.setViewportSize({ width: 1100, height: 700 })
  await page.goto(proj.url('p'))
  await page.locator('[data-toast=unread]').waitFor({ state: 'visible' })
  await page.locator('[data-toast=waiting]').click()
  await page.waitForTimeout(300)
  await shoot(page, 'toasts-top-right')
})
