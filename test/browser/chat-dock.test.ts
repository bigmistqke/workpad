// A chat is a window where its question is: its last four messages and the box, a line saying how
// many came earlier, and a title bar whose ↘ adds it to the dock at the bottom right and opens its
// panel there; the window stays, its ↘ lit. The dock holds only the chats the reader put there, the
// newest first, each with how many are unread and an × that takes it out; a click opens its panel,
// one at a time. When the agent writes, nothing opens: the badge counts it. The (…) at the end of
// the dock lists every chat on the page (one whose form is gone too, marked), and counts what is
// unread in the chats not in the dock; a click on one docks it. A jump to a message earlier than a
// window shows docks its chat and opens the panel at the message. With WORKPAD_SHOTS set,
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

/** The chats in the dock, as this browser keeps them, set before the page loads. */
const keep = (page: Page, chats: string[]) =>
  page.addInitScript(c => localStorage.setItem(`wp-chat-dock:${location.pathname}`, JSON.stringify(c)), chats)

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

/** The dock's bubbles in order from the corner: each chat's name and its badge ('' for none). */
const bubbles = (page: Page) =>
  page.$$eval('#wp-chat-dock .wp-chat-dock-bubble[data-chat]', list =>
    list.map(b => ({
      chat: (b as HTMLElement).dataset.chat,
      badge: (b.querySelector('.wp-unread-badge') as HTMLElement).hidden
        ? ''
        : b.querySelector('.wp-unread-badge')!.textContent,
      x: Math.round(b.getBoundingClientRect().left),
    })),
  )

/**
 * The (…)'s count: what is unread in the chats not in the dock ('' for none), the number beside its
 * speech bubble, the whole pill solid (a count pill) only while there is one.
 */
const moreBadge = (page: Page) =>
  page.$eval('#wp-chat-dock .wp-chat-more', more => {
    const count = more.querySelector<HTMLElement>('.wp-chat-more-count')!
    const solid = more.classList.contains('wp-count-pill')
    if (solid === count.hidden) throw new Error(`solid ${solid} but count hidden ${count.hidden}`)
    return count.hidden ? '' : count.textContent
  })

test('a chat in the dock stays in the page: ↘ docks it and opens its panel, × takes it out', { timeout: 60000 }, async t => {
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
  assert.deepEqual(await bubbles(page), [], 'the dock holds only what the reader put there')
  assert.ok(await page.locator('#wp-chat-dock .wp-chat-more').isVisible(), 'the (…) is there')
  const dockButton = win.locator('[data-wp-chat-dock]')
  assert.equal(await dockButton.getAttribute('aria-pressed'), 'false')
  // an icon, nothing around it, its glyph where the messages below end
  const look = await dockButton.evaluate(el => {
    const s = getComputedStyle(el)
    const bar = el.parentElement!.getBoundingClientRect()
    const messages = el.closest('.wp-chat-window')!.querySelector('.wp-chat-new')!.getBoundingClientRect()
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
  await shoot(page, 'chat-window-open')

  // ↘: a bubble in the dock, its panel open, and the window where it was, its ↘ lit
  await dockButton.click()
  const bubble = page.locator('#wp-chat-dock .wp-chat-dock-bubble[data-chat=pick]')
  await bubble.waitFor()
  assert.deepEqual(await openPanels(page), ['pick'], 'its panel opens at once')
  assert.ok(await win.locator('.wp-chat-message').first().isVisible(), 'the window stays')
  assert.ok(await win.locator('textarea').isVisible())
  assert.equal(await dockButton.getAttribute('aria-pressed'), 'true')
  assert.equal(await win.getAttribute('data-wp-docked'), '')
  const panel = page.locator('.wp-chat-panel[data-chat=pick]')
  assert.equal(await panel.locator('.wp-chat-message').count(), 1, 'its messages in the panel too')
  // a form's chat: its scroll stays in it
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
  await until('in both', async () => ((await win.locator('.wp-chat-message').count()) === 2 || null))
  assert.equal(await panel.locator('.wp-chat-message').count(), 2)
  assert.equal(await win.locator('textarea').inputValue(), '', 'both boxes empty')
  await shoot(page, 'chat-dock-panel')
  // and settles its question from there
  await panel.locator('.wp-chat-settle').click()
  await until('settled', () => proj.events().find(e => e.type === 'form:settle' && e.data.form === 'pick') ?? null)
  await panel.locator('.wp-chat-settle', { hasText: 'Reopen' }).waitFor()

  // ↖: the panel closes and the page goes to the question
  const goto = panel.locator('[data-wp-chat-goto]')
  assert.equal(await goto.getAttribute('title'), 'Go to where it is on the page')
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await goto.click()
  assert.deepEqual(await openPanels(page), [])
  await until('the question in view', () =>
    page.locator('form[name=pick]').evaluate(f => {
      const r = f.getBoundingClientRect()
      return (r.top >= 0 && r.top < innerHeight / 2) || null
    }),
  )

  // in the dock after a reload, nothing open; the lit ↘ opens its panel
  await page.reload()
  await bubble.waitFor()
  assert.deepEqual(await openPanels(page), [], 'a reload opens nothing')
  await until('lit', async () => (await dockButton.getAttribute('aria-pressed')) === 'true' || null)
  // settled, the question is a finished box: its chat bar is the way to the chat
  const chatBar = page.locator('form[name=pick][data-wp-folded] .wp-folded-chat')
  await chatBar.click()
  assert.deepEqual(await openPanels(page), ['pick'])
  // ×: out of the dock, the ↘ no longer lit, and so after a reload
  await page.click('#wp-chat-dock .wp-chat-dock-item:has([data-chat=pick]) .wp-chat-dock-close')
  await until('out', async () => ((await bubbles(page)).length === 0 || null))
  assert.equal(await dockButton.getAttribute('aria-pressed'), 'false')
  await page.reload()
  await win.locator('.wp-chat-message').first().waitFor({ state: 'attached' })
  await page.waitForTimeout(300)
  assert.deepEqual(await bubbles(page), [])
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
    await keep(page, ['older', 'newer'])
    say(proj, 'p', 'older', 'first')
    await new Promise(r => setTimeout(r, 20))
    say(proj, 'p', 'newer', 'second')
    // nothing read: the chats not in view
    await page.setViewportSize({ width: 1000, height: 200 })
    await page.goto(proj.url('p'))
    // both, once what is unread is known (it comes after the page's first draw)
    let list = await until('both bubbles', async () => {
      const l = await bubbles(page)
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
    const more = await page.$eval('#wp-chat-dock .wp-chat-more', el => el.getBoundingClientRect().left)
    assert.ok(more > list[0].x, 'the (…) at the end, in the corner')
    assert.equal(await moreBadge(page), '', 'nothing unread elsewhere')
    // at the bottom right of the window
    const box = await page.$eval('#wp-chat-dock', el => {
      const r = el.getBoundingClientRect()
      return { right: innerWidth - r.right, bottom: innerHeight - r.bottom }
    })
    assert.ok(box.right < 30 && box.bottom < 30, `bottom right (${JSON.stringify(box)})`)

    // the agent writes: the badge counts it, the chat comes first, nothing opens
    say(proj, 'p', 'older', 'and more')
    list = await until('the count goes up', async () => {
      const l = await bubbles(page)
      return l[0]?.chat === 'older' && l[0].badge === '2' ? l : null
    })
    assert.deepEqual(await openPanels(page), [], 'nothing opened')
    // its window's bar: the same badge, the number alone, left of its ↘
    const older = page.locator('.wp-chat-window[data-chat=older] > .wp-window-bar')
    assert.equal(await older.locator('.wp-unread-badge').textContent(), '2')
    assert.deepEqual(await older.evaluate(bar => [...bar.children].map(c => c.className)), [
      'wp-window-name',
      'wp-unread-badge',
      'wp-window-button',
    ])
    assert.equal((await older.textContent())!.replace(/\s+/g, ''), 'older2↘', 'no count, no "new"')

    // a click opens its panel; read there, its badge goes
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.click('#wp-chat-dock .wp-chat-dock-bubble[data-chat=older]')
    assert.deepEqual(await openPanels(page), ['older'])
    await until('read', async () => (await bubbles(page)).find(b => b.chat === 'older')!.badge === '' || null)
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
  'the (…): every chat on the page, a count of what is unread outside the dock, and a click docks one',
  { timeout: 60000 },
  async t => {
    const filler = 'A paragraph of the page.\n\n'.repeat(30)
    const proj = await project({
      pages: { p: `# P\n\n:::chat{name=talk}\n:::\n\n${filler}:::chat{name=storage}\n:::\n` },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    say(proj, 'p', 'talk', 'About the **logger**: pino.')
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    const more = page.locator('#wp-chat-dock .wp-chat-more')
    await more.waitFor()
    await until('talk read, in view', async () => ((await page.locator('[data-chat=talk] .wp-unread-badge').count()) === 0 || null))
    assert.equal(await moreBadge(page), '')
    // the agent writes in a chat out of view and not in the dock: the (…) counts it, nothing opens
    say(proj, 'p', 'storage', 'One log per project?')
    await until('counted on the (…)', async () => ((await moreBadge(page)) === '1' || null))
    say(proj, 'p', 'storage', 'And rotate them daily?')
    await until('two', async () => ((await moreBadge(page)) === '2' || null))
    assert.deepEqual(await openPanels(page), [])
    assert.deepEqual(await bubbles(page), [], 'nothing docked by itself')

    // the list: every chat on the page, its title, how it stands (no count, no last line)
    await more.click()
    const list = page.locator('#wp-chat-list')
    assert.ok(await list.isVisible())
    const rows = () =>
      list.locator('.wp-chat-list-row').evaluateAll(rows =>
        rows.map(r => [
          (r as HTMLElement).dataset.chat,
          r.querySelector('.wp-chat-list-title')!.textContent,
          r.querySelector('.wp-chat-list-in')?.textContent ?? '',
          r.querySelector('.wp-unread-badge')?.textContent ?? '',
          r.textContent!.replace(/\s+/g, ' ').trim(),
        ]),
      )
    assert.deepEqual(await rows(), [
      ['talk', 'talk', '', '', 'talk'],
      ['storage', 'storage', '', '2', 'storage2'],
      ['page', 'Questions or remarks about this page', '', '', 'Questions or remarks about this page'],
    ])
    await shoot(page, 'chat-dock-list')
    // its ↖: to where the chat is on the page, the list closed, nothing docked
    assert.equal(await list.locator('.wp-chat-list-goto').count(), 3)
    await list.locator('.wp-chat-list-goto[data-chat=storage]').click()
    assert.ok(await list.isHidden(), 'the list closes')
    await until('storage in view', async () => {
      const top = await page.locator('.wp-chat-window[data-chat=storage]').evaluate(w => w.getBoundingClientRect().top)
      return (top >= 0 && top < 700) || null
    })
    assert.deepEqual(await bubbles(page), [], 'nothing docked')
    assert.deepEqual(await openPanels(page), [])
    await more.click()
    // a click: into the dock, its panel open, the list closed
    await list.locator('.wp-chat-list-row[data-chat=storage]').click()
    assert.ok(await list.isHidden(), 'the list closes')
    assert.deepEqual(await openPanels(page), ['storage'])
    assert.deepEqual(
      (await bubbles(page)).map(b => b.chat),
      ['storage'],
    )
    // in the dock: the (…) no longer counts it; read in its panel, its row's badge goes too
    await until('not counted on the (…)', async () => ((await moreBadge(page)) === '' || null))
    await until('read in the panel', async () => (await bubbles(page))[0].badge === '' || null)
    await more.click()
    assert.deepEqual((await rows())[1].slice(0, 4), ['storage', 'storage', 'in the dock', ''])
    await page.keyboard.press('Escape')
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
    // the line docks it and opens its panel, which has them all; the window keeps its four
    await earlier.click()
    assert.deepEqual(await openPanels(page), ['talk'])
    assert.deepEqual((await bubbles(page)).map(b => b.chat), ['talk'])
    const panel = page.locator('.wp-chat-panel[data-chat=talk]')
    const inPanel = await panel
      .locator('.wp-chat-message')
      .evaluateAll(list => list.filter(m => m.getClientRects().length).length)
    assert.equal(inPanel, 13, 'all of them in the panel')
    assert.equal((await shown()).length, 4)
    assert.deepEqual(errors, [])
  },
)

test(
  'a chat whose form is gone is in the (…) list, marked; docked, it is read-only, until the form is back',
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
    // the writer removes the form: its chat is in the list, marked, and no list after the page
    proj.page('q', '# Q\n\nThe question is gone.\n')
    await page.click('#wp-chat-dock .wp-chat-more')
    const row = page.locator('#wp-chat-list .wp-chat-list-row[data-chat=pick]')
    await until('marked', async () => ((await row.getAttribute('data-orphan')) === '' || null))
    assert.equal(await row.locator('.wp-chat-list-title').textContent(), '⚑ pick')
    assert.equal(await page.locator('.wp-orphans').count(), 0, 'no list after the page')
    await row.click()
    const bubble = page.locator('#wp-chat-dock .wp-chat-dock-bubble[data-chat=pick]')
    assert.equal(await bubble.getAttribute('data-orphan'), '')
    const panel = page.locator('.wp-chat-panel[data-chat=pick]')
    assert.ok(await panel.locator('.wp-chat-panel-note').isVisible(), 'it says its question is gone')
    assert.ok(await panel.locator('[data-wp-chat-goto]').isHidden(), 'nowhere on the page to go to')
    assert.ok((await panel.textContent())!.includes('about pick'))
    // the agent can still answer in it; a record, not something to read
    say(proj, 'q', 'pick', 'still here')
    await until('the answer shows', async () => (await panel.textContent())!.includes('still here') || null)
    assert.ok(await bubble.locator('.wp-unread-badge').isHidden(), 'no badge')
    assert.equal(await moreBadge(page), '', 'nothing counted on the (…)')
    assert.ok(await page.locator('[data-toast=unread]').isHidden(), 'no pill for it')
    assert.doesNotMatch(await page.title(), /\(!/, 'no badge in the tab title')
    await page.keyboard.press('Escape')

    // the form comes back: so does its chat, under it, still in the dock
    proj.page('q', `# Q\n\n${FORM}`)
    await until('back under its form', () =>
      page.evaluate(() => !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here')),
    )
    await until('not marked', async () => (await bubble.getAttribute('data-orphan')) === null || null)
    await bubble.click()
    await until('its panel draws the chat again', () =>
      panel.locator('.wp-chat textarea').count().then(n => n === 1 || null),
    )
    assert.deepEqual(errors, [])
  },
)

test('a jump to a message earlier than a window shows docks its chat and opens the panel at it', { timeout: 60000 }, async t => {
  const filler = 'Text before the chat.\n\n'.repeat(40)
  const proj = await project({ pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n:::chat{name=side}\n:::\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the agent's fourteen, then the reader's four: what is unread is all earlier than the window shows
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
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  const pill = page.locator('[data-toast=unread]')
  await pill.waitFor({ state: 'visible' })
  assert.equal(await pill.getAttribute('aria-label'), 'unread: 14')
  const scroll0 = await page.evaluate(() => scrollY)
  await pill.click()
  // the first: its chat in the dock, its panel open at it, lit, and the page where it was
  assert.deepEqual(await openPanels(page), ['talk'])
  assert.deepEqual((await bubbles(page)).map(b => b.chat), ['talk'])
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
  await page.keyboard.press('Escape')

  // a link to a message earlier than a window shows: the same
  const sideMessage = say(proj, 'p', 'side', 'An older message, not among the last four.')
  for (let i = 0; i < 4; i++) say(proj, 'p', 'side', `Later ${i}`)
  const side = page.locator('.wp-chat-window[data-chat=side]')
  await until('its messages', async () => ((await side.locator('.wp-chat-message').count()) === 5 || null))
  assert.ok(await side.locator('.wp-chat-message').first().isHidden(), 'the oldest not shown in the window')
  await page.evaluate(id => (location.hash = `#message:${id}`), sideMessage.id)
  await until('its panel', async () => (await openPanels(page))[0] === 'side' || null)
  await until('the message in view there', () =>
    page.evaluate(id => {
      const el = document.querySelector(`.wp-chat-panel [data-wp-id="${id}"]`)!
      return el.getBoundingClientRect().height > 0 || null
    }, sideMessage.id),
  )
  assert.ok(await side.locator('.wp-chat-message').last().isVisible(), 'the window as it was')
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
  await keep(page, ['logger', 'storage'])
  say(proj, 'p', 'logger', 'console + jq it is. Storage: one log per project.')
  say(proj, 'p', 'storage', 'One log per project, or per page?')
  await page.setViewportSize({ width: 1100, height: 700 })
  await page.goto(proj.url('p'))
  await page.locator('[data-toast=unread]').waitFor({ state: 'visible' })
  await page.waitForTimeout(300)
  await shoot(page, 'toasts-top-right')
})
