// The page's bar at the bottom right: what waits, side by side (open questions, unread), then ☰.
// ☰ opens the page's table of contents (its numbered headings, their questions, each one's chats,
// the page's chat last), filtered by All | Questions & chats | Needs you at its foot, remembered. A
// line takes the reader there: the panel closes, the page goes to the question, the chat open in
// place with what is new marked.
// Docking is on request, one chat at a time: ↘ lifts a chat into the panel above the bar, its place
// a slim "in the dock" bar; another replaces it; ✕ puts it back; ☰ hides it while open. A finished
// question's chat opens under it from its bar, there to talk in, without docking. With
// WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, still, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const filler = (n: number) => 'A paragraph of the page, as you read it.\n\n'.repeat(n)

const PAGE =
  `# Windows\n\n${filler(2)}## The strategy\n\n` +
  `:::form{name=strategy}\n**Which strategy?**\n\n:radio[One window]{name=pick} :radio[Two kinds]{name=pick}\n:::\n\n${filler(6)}` +
  `:::form{name=serif}\n**Serif titles?**\n\n:radio[Yes]{name=pick} :radio[No]{name=pick}\n:::\n\n${filler(6)}` +
  `## Chat bars\n\n:::form{name=naming}\n**Name or icon?**\n\n:radio[Name]{name=pick} :radio[Icon]{name=pick}\n:::\n\n${filler(6)}` +
  `## Small fixes\n\n${filler(4)}`

/** The lines of ☰ as they read: a heading by its number and text, a line by its kind, its title and what its end says. */
const rows = (page: Page) =>
  page.$$eval('#wp-outline .wp-outline-line', els =>
    els.map(el => {
      const line = el as HTMLElement
      const title = el.querySelector('.wp-outline-title')!.textContent!.trim()
      if (line.dataset.kind === 'heading') return `${el.querySelector('.wp-outline-no')!.textContent} ${title}`
      const pills = [...el.querySelectorAll('.wp-count-pill')].map(p => p.textContent!.trim() || 'pill')
      const note = el.querySelector('.wp-outline-note')?.textContent!.trim()
      return `  ${line.dataset.kind} ${title}${pills.length ? ` [${pills.join(' ')}]` : ''}${note ? ` (${note})` : ''}${el.querySelector('.wp-outline-done') ? ' ✓' : ''}${el.querySelector('.wp-outline-open') ? ' ☐' : ''}`
    }),
  )

async function setUp(t: { after(fn: () => Promise<void>): void }) {
  const proj = await project({ pages: { w: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the tab counts as hidden: nothing is read by being in view
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
  await page.setViewportSize({ width: 1000, height: 760 })
  return { proj, page, errors }
}

/** Answer `form` with its first choice, and an agent handles it: it folds. */
async function answer(proj: Project, page: Page, form: string) {
  await page.locator(`form[name=${form}] input[type=radio]`).first().check()
  await page.click(`form[name=${form}] button.wp-primary`)
  await proj.handle(form)
  await page.waitForSelector(`form[name=${form}][data-wp-folded] .wp-folded`)
}

test(
  'the bar: the pills side by side at the bottom right, then ☰; none in the top corner',
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    say(proj, 'w', 'strategy', 'A is closest to what you said yesterday.')
    say(proj, 'w', 'page', 'I built the bar, have a look.')
    await page.goto(proj.url('w'))
    const bar = page.locator('#wp-bar')
    const questions = bar.locator('[data-pill=questions]')
    const unread = bar.locator('[data-pill=unread]')
    await questions.waitFor({ state: 'visible' })
    await unread.waitFor({ state: 'visible' })
    assert.equal(await questions.locator('.wp-bar-pill-count').textContent(), '3')
    assert.equal(await unread.locator('.wp-bar-pill-count').textContent(), '2')
    assert.equal(await questions.locator('svg').count(), 1, 'an icon and the number')
    // an open question and unread messages are told apart by their colour, each soft: its colour as the text
    const colours = (loc: typeof questions) =>
      loc.evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }))
    const [q, u] = [await colours(questions), await colours(unread)]
    assert.notEqual(q.color, u.color, 'a question and an unread message have different colours')
    assert.notEqual(q.background, u.background)
    await questions.hover()
    await until('filled on hover', async () => (await colours(questions)).background === q.color || null)
    await page.mouse.move(0, 0)
    assert.equal(await page.locator('#wp-corner [data-pill]').count(), 0)
    const at = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      return {
        bar: r('#wp-bar'),
        q: r('[data-pill=questions]'),
        u: r('[data-pill=unread]'),
        menu: r('.wp-bar-menu'),
        w: innerWidth,
        h: innerHeight,
      }
    })
    assert.ok(at.w - at.bar.right < 40 && at.h - at.bar.bottom < 40, 'bottom right')
    assert.ok(at.q.right <= at.u.left && at.u.right < at.menu.left, 'questions, unread, then ☰')
    assert.ok(await bar.locator('.wp-bar-rule').isVisible(), 'a rule before ☰')
    await shoot(page, 'bar-at-rest')

    // the pill goes from one to the next, says where the reader is; shift-click the one before
    await questions.click()
    await until('at 1', async () => (await questions.locator('.wp-bar-pill-count').textContent()) === '1/3' || null)
    await questions.click()
    await until('at 2', async () => (await questions.locator('.wp-bar-pill-count').textContent()) === '2/3' || null)
    await questions.click({ modifiers: ['Shift'] })
    await until(
      'back at 1',
      async () => (await questions.locator('.wp-bar-pill-count').textContent()) === '1/3' || null,
    )
    // the unread's ✕ puts it away
    await unread.locator('.wp-bar-pill-dismiss').click()
    assert.ok(await unread.isHidden())
    assert.deepEqual(errors, [])
  },
)

test(
  "☰: the contents, Needs you and All, remembered; a question's chat count goes to the chat open in place",
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    say(proj, 'w', 'strategy', 'A is closest to what you said yesterday.')
    say(proj, 'w', 'strategy', 'B keeps a window per chat.')
    say(proj, 'w', 'page', 'I built the bar, have a look.')
    await page.goto(proj.url('w'))
    await page.locator('form[name=strategy] .wp-chat-message').first().waitFor()
    // one settled with nothing unread
    const wait = proj.spawn('listen', '--page', 'w')
    t.after(() => void wait.kill())
    await until(
      'a watch listens',
      async () => (await (await fetch(proj.url('api/listeners?page=w'))).json()).length === 1 || null,
    )
    await answer(proj, page, 'serif')

    const menu = page.locator('#wp-bar .wp-bar-menu')
    const panel = page.locator('#wp-outline')
    await menu.click()
    await panel.waitFor({ state: 'visible' })
    assert.deepEqual(await rows(page), [
      '1 The strategy',
      // its own chat's unread on the question's line, not a line of its own
      '  form Which strategy? [2] ☐',
      '2 Chat bars',
      '  form Name or icon? ☐',
      '  chat Questions or remarks about this page [1]',
    ])
    assert.equal(await panel.locator('.wp-outline-filter [aria-pressed=true]').textContent(), 'Needs you')
    // the filter at the foot, right-aligned
    const foot = await page.evaluate(() => {
      const p = document.getElementById('wp-outline')!.getBoundingClientRect()
      const f = document.querySelector('.wp-outline-filter')!.getBoundingClientRect()
      return { right: p.right - f.right, bottom: p.bottom - f.bottom }
    })
    assert.ok(foot.right < 30 && foot.bottom < 30, 'bottom right of the panel')
    await shoot(page, 'outline-needs-you')

    await panel.locator('.wp-outline-filter [data-filter=all]').click()
    assert.deepEqual(await rows(page), [
      '1 The strategy',
      '  form Which strategy? [2] ☐',
      '  form Serif titles? ✓',
      '2 Chat bars',
      '  form Name or icon? ☐',
      '3 Small fixes',
      '  chat Questions or remarks about this page [1]',
    ])
    await shoot(page, 'outline-all')
    // remembered
    await page.keyboard.press('Escape')
    assert.ok(await panel.isHidden(), 'Esc closes it')
    await page.reload()
    await page.locator('form[name=strategy] .wp-chat-message').first().waitFor()
    await menu.click()
    assert.equal(await panel.locator('.wp-outline-filter [aria-pressed=true]').textContent(), 'All')
    // a click outside closes it
    await page.mouse.click(300, 300)
    assert.ok(await panel.isHidden(), 'a click outside closes it')

    // a question's chat count: the panel closes, the page at the question, its chat open there,
    // its new marked
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await menu.click()
    await panel.locator('.wp-outline-line[data-form=strategy] .wp-outline-talk').click()
    assert.ok(await panel.isHidden())
    await until('at its question', () =>
      page.evaluate(() => {
        const r = document.querySelector('form[name=strategy]')!.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= innerHeight
      }),
    )
    assert.equal(await page.locator('form[name=strategy] .wp-chat-message.wp-chat-fresh').count(), 2, 'its new marked')
    assert.equal(await page.locator('[data-wp-docked]').count(), 0, 'nothing docked')
    await shoot(page, 'row-clicked')

    // a line's ↘ (on hover) docks its chat, as the chat's own ↘ does; again, it goes back
    await menu.click()
    await panel.locator('.wp-outline-line[data-form=strategy]').hover()
    await panel.locator('.wp-outline-dock[data-dock=strategy]').click()
    assert.ok(await panel.isHidden(), 'the panel closes on the dock')
    await page.locator('[data-wp-docked][data-chat=strategy]:popover-open').waitFor()
    // ☰ open over the corner: drawn above the docked chat, which stays
    await menu.click()
    assert.equal(await page.locator('[data-wp-docked]:popover-open').count(), 1, 'the dock under ☰')
    assert.equal(await panel.locator('.wp-outline-dock[data-dock=strategy]').getAttribute('aria-pressed'), 'true')
    await panel.locator('.wp-outline-dock[data-dock=strategy]').click()
    await until('back on the page', async () => (await page.locator('[data-wp-docked]').count()) === 0 || null)
    assert.deepEqual(errors, [])
  },
)

test(
  'docking on request: one chat lifted above the bar, its place says so; ✕ puts it back',
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    say(proj, 'w', 'strategy', 'A is closest to what you said yesterday.')
    say(proj, 'w', 'naming', 'An icon, with its title on hover?')
    await page.goto(proj.url('w'))
    const strategy = page.locator('form[name=strategy] .wp-chat-window')
    const naming = page.locator('form[name=naming] .wp-chat-window')
    await strategy.locator('.wp-chat-message').first().waitFor()
    const dock = page.locator('[data-wp-docked]:popover-open')
    assert.ok(await dock.isHidden(), 'nothing docks by itself')
    say(proj, 'w', 'strategy', 'And another thought.')
    await until('it arrives', async () => (await strategy.locator('.wp-chat-message').count()) === 2 || null)
    assert.ok(await dock.isHidden(), 'not when a message comes either')

    await strategy.locator('[data-wp-dock]').click()
    await dock.waitFor({ state: 'visible' })
    assert.equal(await dock.getAttribute('data-chat'), 'strategy')
    assert.equal(
      await dock.locator(':scope > .wp-window-bar > .wp-window-name').evaluate(el => getComputedStyle(el, '::before').content),
      '"Which strategy?"',
    )
    assert.equal(await dock.locator('.wp-chat-message:visible').count(), 2, 'every message')
    assert.ok(await page.locator('form[name=strategy] .wp-dock-place').isVisible(), '"in the dock" where it was')
    assert.match(await page.locator('form[name=strategy] .wp-dock-place').innerText(), /in the dock/)
    // it stays while the page scrolls
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    assert.ok(await dock.isVisible())
    await dock.locator('textarea').fill('Then A it is')
    await dock.locator('textarea').press('Enter')
    await until('sent from the dock', () => proj.events().find(e => e.data?.text === 'Then A it is') ?? null)
    // its form, further up, says where its chat is
    await page.evaluate(() =>
      scrollTo(0, scrollY + document.querySelector('form[name=strategy]')!.getBoundingClientRect().top - 120),
    )
    await shoot(page, 'docked')
    // the dock sits above the bar
    const gap = await page.evaluate(
      () =>
        document.getElementById('wp-bar')!.getBoundingClientRect().top -
        document.querySelector('[data-wp-docked]:popover-open')!.getBoundingClientRect().bottom,
    )
    assert.ok(gap >= 0 && gap < 30, `above the bar (${gap})`)

    // ☰ open is drawn above it (the top layer's order); Esc closes ☰, not the dock
    await page.click('#wp-bar .wp-bar-menu')
    await page.locator('#wp-outline').waitFor({ state: 'visible' })
    const covered = await page.evaluate(() => {
      const o = document.getElementById('wp-outline')!.getBoundingClientRect()
      const d = document.querySelector('[data-wp-docked]')!.getBoundingClientRect()
      const x = Math.max(o.left, d.left) + 5
      const y = Math.max(o.top, d.top) + 5
      return !!document.elementFromPoint(x, y)?.closest('#wp-outline')
    })
    assert.ok(covered, 'under ☰')
    await page.keyboard.press('Escape')
    assert.ok(await dock.isVisible(), 'still docked once ☰ closes')

    // another replaces it; the first back in its place
    await naming.locator('[data-wp-dock]').click()
    await until('replaced', async () => (await dock.getAttribute('data-chat')) === 'naming' || null)
    assert.ok(await strategy.locator('.wp-chat-home').isVisible(), 'the first back in its place')
    assert.equal(await page.locator('.wp-chat-window[data-wp-docked]').count(), 1, 'one at a time')
    // kept across a reload
    await page.reload()
    await dock.waitFor({ state: 'visible' })
    assert.equal(await dock.getAttribute('data-chat'), 'naming')
    // its slim bar brings it back; so does ✕
    await page.locator('form[name=naming] .wp-dock-place').click()
    assert.ok(await dock.isHidden())
    assert.ok(await naming.locator('.wp-chat-home').isVisible())
    await naming.locator('[data-wp-dock]').click()
    await dock.waitFor({ state: 'visible' })
    await dock.locator('.wp-dock-close').click()
    assert.ok(await dock.isHidden())
    assert.deepEqual(errors, [])
  },
)

test(
  "a finished question's chat opens under it from its bar, to talk in there without docking",
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    say(proj, 'w', 'serif', 'Serif reads calmer in the bars.')
    await page.goto(proj.url('w'))
    await page.locator('form[name=serif] .wp-chat-message').first().waitFor()
    const wait = proj.spawn('listen', '--page', 'w')
    t.after(() => void wait.kill())
    await until(
      'a watch listens',
      async () => (await (await fetch(proj.url('api/listeners?page=w'))).json()).length === 1 || null,
    )
    await answer(proj, page, 'serif')
    const form = page.locator('form[name=serif]')
    const bar = form.locator('.wp-folded-chat')
    const win = form.locator('.wp-chat-window')
    assert.ok(await win.isHidden(), 'folded: no messages')
    const before = await page.evaluate(() => scrollY)
    await bar.locator('.wp-folded-chat-open').click()
    await win.locator('textarea').waitFor({ state: 'visible' })
    // it opens where its bar was: the page does not scroll it to the top
    await still()
    assert.equal(await page.evaluate(() => scrollY), before, 'the page stays where it was')
    assert.ok(await form.evaluate(f => f.hasAttribute('data-wp-folded')), 'still folded')
    assert.ok(await form.locator('input[type=radio]').first().isHidden(), 'its options still hidden')
    assert.ok(await win.locator('.wp-chat-message').first().isVisible(), 'every message')
    await win.locator('textarea').fill('Agreed, keep them')
    await win.locator('textarea').press('Enter')
    await until(
      'sent',
      () => proj.events().find(e => e.data?.text === 'Agreed, keep them' && e.data.chat === 'serif') ?? null,
    )
    await until('shown', async () => (await win.locator('.wp-chat-message').count()) === 2 || null)
    assert.equal(await page.locator('[data-wp-docked]').count(), 0, 'no dock needed')
    assert.ok(await form.evaluate(f => f.hasAttribute('data-wp-folded')), 'still folded after sending')
    // its bar again folds it
    await win.locator('.wp-window-bar').click({ position: { x: 20, y: 10 } })
    await until('folded again', async () => (await win.isHidden()) || null)
    assert.ok(await bar.isVisible())
    // its ↘ still docks it
    await bar.locator('.wp-folded-chat-dock').click()
    await page.locator('[data-wp-docked]:popover-open').waitFor({ state: 'visible' })
    assert.ok(await bar.locator('.wp-chat-docked-note').isVisible(), '"in the dock"')
    // the bar brings it back, under the question
    await bar.locator('.wp-folded-chat-open').click()
    assert.equal(await page.locator('[data-wp-docked]').count(), 0)
    await win.locator('textarea').waitFor({ state: 'visible' })
    assert.deepEqual(errors, [])
  },
)
