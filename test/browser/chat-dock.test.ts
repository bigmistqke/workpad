// A chat is a window where its question is: every message and the box, and a title bar whose ↘ docks
// it, on request: it lifts into one panel above the page's bar at the bottom right, which stays while
// the page scrolls, and its place says "in the dock". One at a time, kept in this browser; ✕ (or its
// place's bar) puts it back. When the agent writes, nothing docks: the badges count it. A jump to a
// message of the docked chat lands in its panel; one of a chat not docked lands where it is. A chat
// whose form is gone is not shown, nor counted, until the form is back. With WORKPAD_SHOTS set,
// screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

/** The chat in the dock, as this browser keeps it, set before the page loads. */
const keep = (page: Page, chat: string) =>
  page.addInitScript(c => localStorage.setItem(`wp-chat-dock:${location.pathname}`, JSON.stringify(c)), chat)

const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** The docked chat, or none. */
const docked = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>('#wp-dock:not([hidden])')?.dataset.chat ?? '')

test(
  '↘ docks a chat: its panel above the bar, its place "in the dock"; one draft; ✕ puts it back',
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
    assert.equal(await win.getAttribute('data-title'), 'pick')
    assert.equal(await docked(page), '', 'nothing docked')
    const dockButton = win.locator('[data-wp-chat-dock]')
    assert.equal(await dockButton.getAttribute('aria-pressed'), 'false')
    // an icon, nothing around it; the bar's last icon (the chevron, after it) where the messages below end
    const look = await dockButton.evaluate(el => {
      const s = getComputedStyle(el)
      const bar = el.parentElement!.getBoundingClientRect()
      const messages = el.closest('.wp-chat-window')!.querySelector('.wp-chat-input')!.getBoundingClientRect()
      return {
        border: s.borderTopWidth,
        background: s.backgroundColor,
        gap: Math.round(bar.right - el.parentElement!.lastElementChild!.getBoundingClientRect().right),
        inset: Math.round(bar.right - messages.right),
      }
    })
    assert.equal(look.border, '0px')
    assert.equal(look.background, 'rgba(0, 0, 0, 0)')
    assert.equal(look.gap, look.inset, 'flush with the content below')
    await until('read once in view', async () => (await win.locator('.wp-unread-badge').count()) === 0 || null)

    // ↘: the panel, the chat's question its title; its place a slim bar saying so, its ↘ lit
    await dockButton.click()
    const panel = page.locator('#wp-dock')
    await panel.waitFor({ state: 'visible' })
    assert.equal(await docked(page), 'pick')
    assert.equal(await panel.locator('.wp-window-title').textContent(), 'Which logger?')
    assert.ok(await win.locator('.wp-chat-docked-note').isVisible(), '"in the dock"')
    assert.ok(await win.locator('.wp-chat-home').isHidden(), 'its messages only in the panel')
    assert.equal(await dockButton.getAttribute('aria-pressed'), 'true')
    assert.equal(await win.getAttribute('data-wp-docked'), '')
    assert.equal(await panel.locator('.wp-chat-message').count(), 1, 'its messages in the panel')
    // its scroll stays in it
    assert.equal(await panel.locator('.wp-chat').evaluate(el => getComputedStyle(el).overscrollBehaviorY), 'contain')
    // what is typed in one box is in the other
    await panel.locator('textarea').fill('ok, jq')
    assert.equal(await win.locator('textarea').inputValue(), 'ok, jq', 'one draft')
    await panel.locator('textarea').press('End')
    await panel.locator('textarea').pressSequentially(' then')
    await panel.locator('textarea').press('Enter')
    await until(
      'sent from the dock',
      () => proj.events().find(e => e.data?.text === 'ok, jq then' && e.data.chat === 'pick') ?? null,
    )
    await until('in both', async () => (await win.locator('.wp-chat-message').count()) === 2 || null)
    assert.equal(await panel.locator('.wp-chat-message').count(), 2)
    assert.equal(await win.locator('textarea').inputValue(), '', 'both boxes empty')
    await shoot(page, 'chat-dock-panel')
    // and settles its question from there
    await panel.locator('.wp-chat-settle').click()
    await until('settled', () => proj.events().find(e => e.type === 'form:settle' && e.data.form === 'pick') ?? null)
    // settled, its chat has no Settle, and no Reopen: the question opens again by unfolding it
    await until('no Settle', async () => (await panel.locator('.wp-chat-settle').count()) === 0 || null)

    // docked after a reload; settled, its question's bar for it says so, and brings it back under it
    await page.reload()
    await panel.waitFor({ state: 'visible' })
    await until('lit', async () => (await dockButton.getAttribute('aria-pressed')) === 'true' || null)
    const chatBar = page.locator('form[name=pick][data-wp-folded] .wp-folded-chat')
    await until('in the dock', async () => (await chatBar.locator('.wp-chat-docked-note').isVisible()) || null)
    await chatBar.locator('.wp-folded-chat-open').click()
    assert.equal(await docked(page), '')
    await win.locator('textarea').waitFor({ state: 'visible' })
    // docked again, ✕: back, and so after a reload
    await dockButton.click()
    await panel.waitFor({ state: 'visible' })
    await panel.locator('.wp-chat-panel-close').click()
    assert.equal(await docked(page), '')
    assert.equal(await dockButton.getAttribute('aria-pressed'), 'false')
    await page.reload()
    await win.locator('.wp-chat-message').first().waitFor({ state: 'attached' })
    await page.waitForTimeout(300)
    assert.equal(await docked(page), '')
    assert.deepEqual(errors, [])
  },
)

test('↖ in the docked panel takes the chat back to the page and goes to it; its ✕ is the focus icon\'s size', { timeout: 60000 }, async t => {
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
  await win.locator('[data-wp-chat-dock]').click()
  const panel = page.locator('#wp-dock')
  await panel.waitFor({ state: 'visible' })
  const size = (sel: string) =>
    page.locator(sel).first().evaluate(el => Math.round(el.querySelector('svg')!.getBoundingClientRect().width))
  assert.equal(await size('#wp-dock .wp-chat-panel-close'), 15, 'the ✕ as large as the focus icon')
  // read far down the page, then ↖: out of the dock, the chat in view below the header
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.waitForTimeout(200)
  await panel.locator('.wp-chat-panel-goto').click()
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
    await keep(page, 'older')
    say(proj, 'p', 'older', 'first')
    say(proj, 'p', 'newer', 'second')
    // nothing read: the chats not in view
    await page.setViewportSize({ width: 1000, height: 200 })
    await page.goto(proj.url('p'))
    const panel = page.locator('#wp-dock')
    await panel.waitFor({ state: 'visible' })
    assert.equal(await docked(page), 'older', 'the kept one')
    // at the bottom right of the window, above the bar
    const box = await page.evaluate(() => {
      const r = document.getElementById('wp-dock')!.getBoundingClientRect()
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
    assert.equal(await docked(page), 'older', 'nothing docked by itself')
    // its window's bar: the chevron that folds it, then the badge, the number alone, left of ↘ and its focus button
    assert.deepEqual(await newer.evaluate(bar => [...bar.children].map(c => c.className)), [
      'wp-window-button wp-window-fold',
      'wp-window-name',
      'wp-unread-badge',
      'wp-window-button',
      'wp-window-button',
    ])
    assert.equal((await newer.innerText()).replace(/\s+/g, ''), 'newer2', 'no count, no "new"')

    // docking the other: it takes the place of the first, which is back where it is
    await page.setViewportSize({ width: 1000, height: 700 })
    await newer.locator('[data-wp-chat-dock]').click()
    await until('replaced', async () => (await docked(page)) === 'newer' || null)
    assert.ok(await page.locator('.wp-chat-window[data-chat=older] .wp-chat-home').isVisible())
    assert.equal(await page.locator('.wp-chat-window[data-wp-docked]').count(), 1)
    // read in the panel, its badge goes
    await until('read', async () => (await newer.locator('.wp-unread-badge').count()) === 0 || null)
    // neither Esc nor a click outside puts it back: it stays while the reader reads on
    await page.keyboard.press('Escape')
    await page.mouse.click(200, 100)
    assert.equal(await docked(page), 'newer')
    // its place's bar does
    await newer.click({ position: { x: 20, y: 10 } })
    assert.equal(await docked(page), '')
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
  for (let i = 0; i < 12; i++) say(proj, 'p', 'talk', `Message ${i}: a line of talk from the agent.`)
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 12 || null)
  assert.equal(await win.locator('.wp-chat-home .wp-chat-message:visible').count(), 12, 'all of them')
  assert.equal(await page.locator('.wp-chat-earlier').count(), 0, 'no "n earlier"')
  say(proj, 'p', 'talk', 'Message 12: one more.')
  await until(
    'thirteen',
    async () => (await win.locator('.wp-chat-home .wp-chat-message:visible').count()) === 13 || null,
  )
  assert.equal(await docked(page), '', 'nothing docked')
  assert.deepEqual(errors, [])
})

test(
  'a chat whose form is gone is not shown nor counted; the form back, so is its chat',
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
    proj.page('q', '# Q\n\nThe question is gone.\n')
    await until('gone', async () => (await page.locator('.wp-chat-window[data-chat=pick]').count()) === 0 || null)
    assert.equal(await page.locator('.wp-orphans').count(), 0, 'no list after the page')
    // the agent answers in it: a record, not something to read
    say(proj, 'q', 'pick', 'still here')
    await page.waitForTimeout(1500)
    assert.ok(await page.locator('[data-pill=unread]').isHidden(), 'no pill for it')
    assert.doesNotMatch(await page.title(), /\(!/, 'no badge in the tab title')
    // the form comes back: so does its chat, under it
    proj.page('q', `# Q\n\n${FORM}`)
    await until('back under its form', () =>
      page.evaluate(() => !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here')),
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'a jump to a message of the docked chat lands in its panel; of another, where it is',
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
    await keep(page, 'talk')
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    const pill = page.locator('#wp-bar [data-pill=unread]')
    await pill.waitFor({ state: 'visible' })
    assert.equal(await pill.getAttribute('aria-label'), 'unread: 14')
    const scroll0 = await page.evaluate(() => scrollY)
    await pill.click()
    // the first: in the panel, at it, lit, and the page where it was
    const first = await until('in view in the panel', () =>
      page.evaluate(() => {
        const panel = document.querySelector('#wp-dock .wp-chat')!.getBoundingClientRect()
        const m = document.querySelector('#wp-dock .wp-chat-message')!
        const r = m.getBoundingClientRect()
        return r.top >= panel.top && r.top < panel.top + 40 ? { lit: m.classList.contains('wp-flash') } : null
      }),
    )
    assert.ok(first.lit, 'lit up')
    assert.equal(await page.evaluate(() => scrollY), scroll0, 'the page not scrolled')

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
    assert.equal(await docked(page), 'talk', 'still the one docked')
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
  for (let i = 1; i <= 24; i++) say(proj, 'q', 'pick', `message ${i}: ${'a line of text that takes room. '.repeat(3)}`)
  await keep(page, 'pick')
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('q'))
  const scroller = page.locator('#wp-dock .wp-chat-panel-body > *').first()
  await until('the dock holds them', () => page.locator('#wp-dock .wp-chat-message').count().then(n => n >= 24 || null))
  const gap = () => scroller.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
  // opened: at the bottom, the newest in view, not somewhere among the unread
  await until('at the newest', async () => ((await gap()) < 2 ? true : null))
  // a message comes in while the reader is at the bottom: they stay at the bottom
  say(proj, 'q', 'pick', 'the newest one')
  await until('the new one', () => page.locator('#wp-dock .wp-chat-message', { hasText: 'the newest one' }).count())
  await until('still at the newest', async () => ((await gap()) < 2 ? true : null))
  // scrolled back to read: a new message leaves them where they are
  await scroller.evaluate(s => (s.scrollTop = 0))
  await page.waitForTimeout(100)
  say(proj, 'q', 'pick', 'one more')
  await until('one more', () => page.locator('#wp-dock .wp-chat-message', { hasText: 'one more' }).count())
  await page.waitForTimeout(200)
  assert.equal(await scroller.evaluate(s => s.scrollTop), 0, 'reading back: not moved')
  assert.deepEqual(errors, [])
})
