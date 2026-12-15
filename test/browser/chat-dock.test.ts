// A chat is a window where its question is: every message and the box, and a title bar whose ↘ docks
// it, on request: the window itself is lifted into the top layer, above the page's bar at the bottom
// right, where it stays while the page scrolls, and a slim bar in its place says "in the dock". One at
// a time, kept in the page's address (`?dock=chat:<name>`); ✕ (or the slim bar) puts it back. When the agent writes, nothing
// docks: the badges count it. A jump to a message of the docked chat lands in it; one of a chat not
// docked lands where it is. With WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, scrollList, steady, still, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))
/** The agent's messages `texts` in `chat`, in one go (cliAll). */
const sayAll = (proj: Project, page: string, chat: string, texts: string[]) =>
  proj.loggedAll(proj.cliAll(texts.map(text => ['append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })])))
const numbered = (n: number, text: (i: number) => string) => Array.from({ length: n }, (_, i) => text(i))

const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** The docked chat, or none: its window, in the top layer. */
const docked = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>('[data-wp-docked]:popover-open')?.dataset.chat ?? '')

/** The docked window. */
const DOCKED = '.wp-chat-window[data-wp-docked]:popover-open'

test(
  '↘ docks a chat: its window lifted above the bar, its place "in the dock"; ✕ puts it back',
  { timeout: 60000 },
  async t => {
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
    await becomes(() => win.getAttribute('data-title'), 'pick')
    await becomes(() => docked(page), '', 'nothing docked')
    const dockButton = win.locator('[data-wp-dock]')
    await becomes(() => dockButton.getAttribute('aria-pressed'), 'false')
    // an icon, nothing around it; the bar's last icon, where the messages below end
    const look = await dockButton.evaluate(el => {
      const s = getComputedStyle(el)
      const barEl = el.closest('.wp-window-bar')!
      const bar = barEl.getBoundingClientRect()
      const messages = el.closest('.wp-chat-window')!.querySelector('.wp-chat-input')!.getBoundingClientRect()
      return {
        border: s.borderTopWidth,
        background: s.backgroundColor,
        gap: Math.round(bar.right - el.getBoundingClientRect().right),
        inset: Math.round(bar.right - messages.right),
      }
    })
    assert.equal(look.border, '0px')
    assert.equal(look.background, 'rgba(0, 0, 0, 0)')
    assert.equal(look.gap, look.inset, 'flush with the content below')
    await until('read once in view', async () => (await win.locator('.wp-unread-badge').count()) === 0 || null)

    // ↘: the window itself, lifted, the chat's question its title; its place a slim bar saying so
    const before = await win.elementHandle()
    await dockButton.click()
    const panel = page.locator(DOCKED)
    await panel.waitFor({ state: 'visible' })
    await becomes(() => docked(page), 'pick')
    await becomes(() => win.evaluate((el, was) => el === was, before), true, 'the same element, no copy')
    await becomes(() => page.locator('.wp-chat-message').count(), 1, 'its messages drawn once')
    await becomes(
      () => panel.locator('.wp-window-name').evaluate(el => getComputedStyle(el, '::before').content),
      '"Which logger?"',
    )
    const place = page.locator('form[name=pick] .wp-dock-place')
    await becomes(() => place.isVisible(), true, 'a slim bar in its place')
    await becomes(async () => /in the dock/.test(await place.innerText()), true)
    await becomes(() => win.getAttribute('data-wp-docked'), '')
    // its bar: ↖ and ✕, not its ↘ or its chevron
    await becomes(() => panel.locator('.wp-dock-goto').isVisible(), true)
    await becomes(() => panel.locator('.wp-dock-close').isVisible(), true)
    await becomes(() => dockButton.isHidden(), true)
    // its scroll stays in it
    await becomes(
      () => panel.locator('.wp-chat-messages').evaluate(el => getComputedStyle(el).overscrollBehaviorY),
      'contain',
    )
    // typed and sent from the dock: the window's own box
    await panel.locator('textarea').fill('ok, jq')
    await panel.locator('textarea').press('End')
    await panel.locator('textarea').pressSequentially(' then')
    await becomes(
      () => panel.locator('textarea').evaluate(el => el === document.activeElement),
      true,
      'focus in the dock',
    )
    await panel.locator('textarea').press('Enter')
    await until(
      'sent from the dock',
      () => proj.events().find(e => e.data?.text === 'ok, jq then' && e.data.chat === 'pick') ?? null,
    )
    await until('shown', async () => (await win.locator('.wp-chat-message').count()) === 2 || null)
    await becomes(() => win.locator('textarea').inputValue(), '', 'the box empty')
    await shoot(page, 'chat-dock-panel')
    // and settles its question from there
    await panel.locator('.wp-chat-settle').click()
    await until('settled', () => proj.events().find(e => e.type === 'form:settle' && e.data.form === 'pick') ?? null)
    // settled, its chat has no Settle, and no Reopen: the question opens again by unfolding it
    await until('no Settle', async () => (await panel.locator('.wp-chat-settle').count()) === 0 || null)

    // docked after a reload, in the finished question's form, which hides all but its card; its
    // question's bar for the chat says so, and brings it back under it
    await page.reload()
    await panel.waitFor({ state: 'visible' })
    await becomes(() => panel.locator('.wp-chat-message').first().isVisible(), true, 'drawn, its form folded')
    await until('lit', async () => (await dockButton.getAttribute('aria-pressed')) === 'true' || null)
    const chatBar = page.locator('form[name=pick][data-wp-folded] .wp-folded-chat')
    await until('in the dock', async () => (await chatBar.locator('.wp-chat-docked-note').isVisible()) || null)
    await becomes(() => page.locator('.wp-dock-place').isHidden(), true, 'the card has its own bar for it')
    await chatBar.locator('.wp-folded-chat-open').click()
    await becomes(() => docked(page), '')
    await win.locator('textarea').waitFor({ state: 'visible' })
    // docked again, ✕: back, and so after a reload
    await win.locator('[data-wp-dock]').click()
    await panel.waitFor({ state: 'visible' })
    await panel.locator('.wp-dock-close').click()
    await becomes(() => docked(page), '')
    await becomes(() => dockButton.getAttribute('aria-pressed'), 'false')
    await page.reload()
    await win.locator('.wp-chat-message').first().waitFor({ state: 'attached' })
    await still()
    await becomes(() => docked(page), '')
    assert.deepEqual(errors, [])
  },
)

test('↖ in the docked window takes the chat back to the page and goes to it; its ✕ is the dock icon\'s size', { timeout: 60000 }, async t => {
  const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of the page, to scroll past.`).join('\n\n')
  const proj = await project({
    pages: { q: `# Q\n\n:::form{name=pick}\nWhich logger?\n\n:radio[pino]{name=x}\n:radio[console]{name=x}\n:::\n\n${filler}\n` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'pick', 'A message to dock.')
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('q'))
  const win = page.locator('form[name=pick] .wp-chat-window')
  await until('its message', () => win.locator('.wp-chat-message').count())
  await win.locator('[data-wp-dock]').click()
  const panel = page.locator(DOCKED)
  await panel.waitFor({ state: 'visible' })
  const size = (sel: string) =>
    page.locator(sel).first().evaluate(el => Math.round(el.querySelector('svg')!.getBoundingClientRect().width))
  await becomes(() => size(`${DOCKED} .wp-dock-close`), 15, 'the ✕ as large as the dock icon')
  // read far down the page, then ↖: out of the dock, the chat in view below the header
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await steady('the page scrolled down', () => page.evaluate(() => scrollY))
  await panel.locator('.wp-dock-goto').click()
  await until('undocked', async () => ((await docked(page)) === '' ? true : null))
  await until('in view', async () => {
    const top = await win.evaluate(el => el.getBoundingClientRect().top)
    return top >= 0 && top < 400 ? true : null
  })
  assert.deepEqual(errors, [])
})

test(
  'when the agent writes, nothing docks: the badge counts it; another chat docked replaces the first',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=older}\n:::\n\n:::chat{name=newer}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
        say(proj, 'p', 'older', 'first')
    say(proj, 'p', 'newer', 'second')
    // nothing read: the chats not in view
    await page.setViewportSize({ width: 1000, height: 200 })
    await page.goto(`${proj.url('p')}?dock=chat:older`)
    const panel = page.locator(DOCKED)
    await panel.waitFor({ state: 'visible' })
    await becomes(() => docked(page), 'older', 'the kept one')
    // at the bottom right of the window, above the bar
    const box = await page.evaluate(() => {
      const r = document.querySelector('[data-wp-docked]:popover-open')!.getBoundingClientRect()
      return {
        right: innerWidth - r.right,
        bar: document.getElementById('wp-bar')!.getBoundingClientRect().top - r.bottom,
      }
    })
    assert.ok(box.right < 30 && box.bar >= 0, `bottom right, above the bar (${JSON.stringify(box)})`)

    // the agent writes in the other: its window's badge counts it, nothing docks
    say(proj, 'p', 'newer', 'and more')
    const newer = page.locator('.wp-chat-window[data-chat=newer] > .wp-window-bar')
    await until('counted', async () => (await newer.locator('.wp-unread-badge').textContent()) === '2' || null)
    await becomes(() => docked(page), 'older', 'nothing docked by itself')
    // its window's bar: the chevron that folds it, then the badge, the number alone, left of ↘
    // (the buttons copied in, ↘, laid out as the bar's own)
    const laidOut = (bar: Element) =>
      [...bar.children].flatMap(c => (c.matches('.wp-window-buttons') ? [...c.children] : [c])).map(c => c.className)
    await becomes(() => newer.evaluate(laidOut), [
      'wp-window-button wp-window-fold',
      'wp-window-name',
      'wp-unread-badge',
      'wp-window-button',
    ])
    await becomes(async () => (await newer.innerText()).replace(/\s+/g, ''), 'newer2', 'no count, no "new"')

    // docking the other: it takes the place of the first, which is back where it is
    await page.setViewportSize({ width: 1000, height: 700 })
    await newer.locator('[data-wp-dock]').click()
    await until('replaced', async () => (await docked(page)) === 'newer' || null)
    await becomes(() => page.locator('.wp-chat-window[data-chat=older] .wp-chat-home').isVisible(), true)
    await becomes(() => page.locator('.wp-chat-window[data-wp-docked]').count(), 1)
    // read in the dock, its badge goes
    await until('read', async () => (await newer.locator('.wp-unread-badge').count()) === 0 || null)
    // neither Esc nor a click outside puts it back: it stays while the reader reads on
    await page.keyboard.press('Escape')
    await page.mouse.click(200, 100)
    await becomes(() => docked(page), 'newer')
    // the slim bar in its place does
    await page.locator('.wp-dock-place').click({ position: { x: 20, y: 10 } })
    await becomes(() => docked(page), '')
    assert.deepEqual(errors, [])
  },
)

test('a chat window shows every message', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\nSome text.\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, 'p', 'talk', numbered(12, i => `Message ${i}: a line of talk from the agent.`))
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 12 || null)
  await becomes(() => win.locator('.wp-chat-home .wp-chat-message:visible').count(), 12, 'all of them')
  await becomes(() => page.locator('.wp-chat-earlier').count(), 0, 'no "n earlier"')
  say(proj, 'p', 'talk', 'Message 12: one more.')
  await until(
    'thirteen',
    async () => (await win.locator('.wp-chat-home .wp-chat-message:visible').count()) === 13 || null,
  )
  await becomes(() => docked(page), '', 'nothing docked')
  assert.deepEqual(errors, [])
})

test(
  'a jump to a message of the docked chat lands in it; of another, where it is',
  { timeout: 60000 },
  async t => {
    const filler = 'Text before the chat.\n\n'.repeat(40)
    const proj = await project({
      pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${filler}:::chat{name=side}\n:::\n` },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // the agent's fourteen, then the reader's four
    const at = (i: number) => new Date(Date.now() - (60 - i) * 1000).toISOString()
    const message = (i: number, text: string, agent: boolean) =>
      JSON.stringify({
        id: `m${i}`,
        ts: at(i),
        page: 'p',
        type: 'chat:message',
        data: { chat: 'talk', text },
        ...(agent ? { from: 'cli' } : {}),
      })
    fs.appendFileSync(
      path.join(proj.dir, '.workpad', 'events.ndjson'),
      [
        ...Array.from({ length: 14 }, (_, i) =>
          message(i, `Message ${i}: a line of talk, long enough to wrap once or twice in the panel.`, true),
        ),
        ...Array.from({ length: 4 }, (_, i) => message(14 + i, `Reply ${i}`, false)),
      ].join('\n') + '\n',
    )
    // the tab counts as hidden: nothing is read by being in view
    await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
        await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(`${proj.url('p')}?dock=chat:talk`)
    const pill = page.locator('#wp-bar [data-pill=unread]')
    await pill.waitFor({ state: 'visible' })
    await becomes(() => pill.getAttribute('aria-label'), 'unread: 14')
    const scroll0 = await page.evaluate(() => scrollY)
    await pill.click()
    // the first: in the dock, at it, lit, and the page where it was
    const first = await until('in view in the dock', () =>
      page.evaluate(() => {
        const list = document.querySelector('[data-wp-docked]:popover-open .wp-chat-messages')!.getBoundingClientRect()
        const m = document.querySelector('[data-wp-docked]:popover-open .wp-chat-message')!
        const r = m.getBoundingClientRect()
        return r.top >= list.top && r.top < list.top + 40 ? { lit: m.classList.contains('wp-flash') } : null
      }),
    )
    assert.ok(first.lit, 'lit up')
    await becomes(() => page.evaluate(() => scrollY), scroll0, 'the page not scrolled')

    // a link to a message of a chat not docked: where it is, nothing docked besides
    const sideMessage = say(proj, 'p', 'side', 'A message in the other chat.')
    const side = page.locator('.wp-chat-window[data-chat=side]')
    await until('its message', async () => (await side.locator('.wp-chat-message').count()) === 1 || null)
    await page.evaluate(id => (location.hash = `#message:${id}`), sideMessage.id)
    await until('the message in view where it is', () =>
      page.evaluate(id => {
        const r = document.getElementById(`message:${id}`)!.getBoundingClientRect()
        return (r.top >= 0 && r.bottom <= innerHeight) || null
      }, sideMessage.id),
    )
    await becomes(() => docked(page), 'talk', 'still the one docked')
    assert.deepEqual(errors, [])
  },
)

test('the dock opens at the newest message and keeps to it, unless the reader scrolled back', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\n:::form{name=pick}\nWhich logger?\n\n:radio[pino]{name=x}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  sayAll(proj, 'q', 'pick', numbered(24, i => `message ${i + 1}: ${'a line of text that takes room. '.repeat(3)}`))
    await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(`${proj.url('q')}?dock=chat:pick`)
  const scroller = page.locator(`${DOCKED} .wp-chat-messages`)
  await until('the dock holds them', () => page.locator(`${DOCKED} .wp-chat-message`).count().then(n => n >= 24 || null))
  const gap = () => scroller.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
  // opened: at the bottom, the newest in view, not somewhere among the unread
  await until('at the newest', async () => ((await gap()) < 2 ? true : null))
  // a message comes in while the reader is at the bottom: they stay at the bottom
  say(proj, 'q', 'pick', 'the newest one')
  await until('the new one', () => page.locator(`${DOCKED} .wp-chat-message`, { hasText: 'the newest one' }).count())
  await until('still at the newest', async () => ((await gap()) < 2 ? true : null))
  // scrolled back to read: a new message leaves them where they are
  await scrollList(scroller, 0)
  say(proj, 'q', 'pick', 'one more')
  await until('one more', () => page.locator(`${DOCKED} .wp-chat-message`, { hasText: 'one more' }).count())
  await still()
  await becomes(() => scroller.evaluate(s => s.scrollTop), 0, 'reading back: not moved')
  assert.deepEqual(errors, [])
})

test('a ↘ pressed before the dock plugin has mounted docks the chat once it has', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\n:::chat{name=early}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'early', 'Docked before the dock was there.')
  // the dock plugin's script held back until the ↘ has been pressed
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  await page.route(/\/plugins\/dock\/public\/client\.js/, async route => {
    await held
    await route.continue()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('q'), { waitUntil: 'commit' })
  const win = page.locator('.wp-chat-window').first()
  await until('its message', () => win.locator('.wp-chat-message').count())
  await win.locator('[data-wp-dock]').click()
  await becomes(() => docked(page), '', 'nothing to dock it yet')
  release()
  await page.locator(DOCKED).waitFor({ state: 'visible' })
  await becomes(() => docked(page), 'early')
  assert.ok(page.url().includes('dock=chat:early'), 'in the address')
  // mounted: a press undocks, it does not dock twice
  await page.locator(DOCKED).locator('.wp-dock-close').click()
  await becomes(() => docked(page), '')
  assert.deepEqual(errors, [])
})
