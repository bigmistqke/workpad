// A finished question folds, whether it was answered with the form or settled in its chat: its
// window shows its card: a bar (the chevron, ✓, the question, how it was decided when that says more),
// the answer after a ↳, and a bar at its foot for its chat (its title, the unread badge, ↘), with none
// of its messages. The chat bar opens the chat under the question, the form still folded, and its ↘
// docks it; a new message from the agent opens nothing, it is counted on the bar. The chevron unfolds
// it: the question again with its chat window, still decided (decided.test.ts has the rest). With
// WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { START, becomes, browser, project, still, until, type Project } from './project.ts'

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

/** What a bar reads, as shown. */
const reads = async (el: { innerText(): Promise<string> }) => (await el.innerText()).replace(/\s+/g, '')

const PAGE = `# Fold\n\n:::form{name=go}\n**Build the new header now?**\n\n:radio[Yes, build it]{name=pick} :radio[Not yet]{name=pick}\n\n:textarea[Why]{name=why}\n:::\n\n:::form{name=note chat=false}\n:textarea[Anything]{name=text}\n:::\n\nThe page goes on.\n`

test(
  'folded: an answered form is a box: the question, the answer, its chat bar; the bar opens the chat under it; the chevron unfolds it',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { f: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 700 })
    say(proj, 'f', 'go', 'Does it need the new font first?')
    say(proj, 'f', 'go', 'yes, the font and the density fix ship together')
    await page.goto(proj.url('f'))
    const wait = proj.spawn('listen', '--page', 'f')
    await until(
      'a watch listens',
      async () => (await (await fetch(proj.url('api/wp/listeners?page=f'))).json()).length === 1 || null,
      START,
    )

    const form = page.locator('form[name=go]')
    await page.check('input[value="Yes, build it"]')
    await page.fill('form[name=go] textarea[name=why]', 'because it ships together with the font and density fix in the same build')
    await page.click('form[name=go] button.wp-primary')
    await proj.handle('go')
    await page.waitForSelector('form[name=go][data-wp-folded] .wp-folded')
    const box = form.locator('.wp-folded')
    // the bar: the chevron, ✓, the question, how it was decided when that says more
    await becomes(box.locator('.wp-folded-tick'), '✓')
    await becomes(box.locator('.wp-folded-question'), 'Build the new header now?')
    // handled: the ✓ says it is decided, nothing more; the chevron unfolds it, an icon as the bar's others
    await until('decided', async () => (await box.locator('.wp-folded-how').textContent()) === '' || null)
    const chevron = box.locator('.wp-folded-bar > [data-wp-unfold]')
    await becomes(() => chevron.getAttribute('aria-label'), 'Unfold')
    await becomes(() => chevron.getAttribute('aria-expanded'), 'false')
    await becomes(() => chevron.evaluate(b => getComputedStyle(b).backgroundColor), 'rgba(0, 0, 0, 0)')
    await becomes(() => box.locator('.wp-folded-reopen').count(), 0, 'no ✎')
    // the question in the windows' title face; the answer after a ↳
    await becomes(
      async () => /serif/i.test(await box.locator('.wp-folded-question').evaluate(q => getComputedStyle(q).fontFamily)),
      true,
    )
    await becomes(box.locator('.wp-folded-arrow'), '↳')
    // the answer, large, what was written under it
    await becomes(box.locator('.wp-folded-choice'), 'Yes, build it')
    await becomes(
      box.locator('.wp-folded-text'),
      'because it ships together with the font and density fix in the same build',
    )
    // the answer as the page writes it: body text, as the deciding message is, not bold
    const style = (sel: string) =>
      box.locator(sel).evaluate(el => {
        const s = getComputedStyle(el)
        return [s.fontSize, s.fontWeight, s.fontFamily]
      })
    const body = await page.locator('p').first().evaluate(el => {
      const s = getComputedStyle(el)
      return [s.fontSize, s.fontWeight, s.fontFamily]
    })
    await becomes(() => style('.wp-folded-choice'), body, 'the answer is body text')
    // nothing else of the form: no options, no messages, the window hidden
    await becomes(() => form.locator('input[value="Yes, build it"]').isHidden(), true)
    await becomes(() => form.locator('.wp-chat-window').isHidden(), true, 'no messages in the box')
    // the form's window is its frame
    const frame = await form.evaluate(el => {
      const s = getComputedStyle(el)
      return { border: s.borderTopWidth !== '0px' || s.boxShadow.includes('inset'), radius: s.borderTopLeftRadius }
    })
    assert.ok(frame.border, 'framed: a border, or in the page an inset line')
    assert.notEqual(frame.radius, '0px')
    // its chat's title bar: its title only (nothing unread: no badge), ↘ not lit
    const bar = box.locator('.wp-folded-chat')
    await becomes(() => bar.isVisible(), true)
    // the form's own chat: the bubble and how much was said, not its name
    await becomes(bar.locator('.wp-window-title'), '2 messages')
    await becomes(() => bar.locator('.wp-unread-badge').isHidden(), true, 'nothing unread, no badge')
    await becomes(() => reads(bar), '2messages↘', 'how many messages, not its name nor its last message')
    const lit = () => bar.locator('.wp-folded-chat-dock').evaluate(el => getComputedStyle(el).fontWeight)
    const unlit = await lit()
    // the bar is one line
    const barHeight = await bar.evaluate(el => el.getBoundingClientRect().height)
    assert.ok(barHeight < 40, `one line: ${barHeight}`)
    // no chat: no bar
    await page.fill('form[name=note] textarea', 'just a remark, long enough to count as written text rather than a choice')
    await page.click('form[name=note] button.wp-primary')
    await proj.handle('note')
    await page.waitForSelector('form[name=note][data-wp-folded] .wp-folded')
    await becomes(
      async () => /^just a remark/.test((await page.textContent('form[name=note] .wp-folded-choice'))!),
      true,
    )
    await becomes(() => page.locator('form[name=note] .wp-folded-text').isHidden(), true, 'only written: said once')
    await becomes(() => page.locator('form[name=note] .wp-folded-chat').count(), 0, 'no chat, no bar')
    await shoot(page, 'form-done-answered', 'form[name=go]')

    // the agent writes: nothing opens, the bar and the bar's pill count it, with the same look
    const agentMessage = say(proj, 'f', 'go', 'building it now')
    const barBadge = bar.locator('.wp-unread-badge')
    await until('counted', async () => ((await barBadge.isVisible()) && (await barBadge.textContent()) === '1') || null)
    const pill = page.locator('#wp-bar [data-pill=unread]')
    await pill.waitFor({ state: 'visible' })
    const look = (el: Element) => {
      const s = getComputedStyle(el)
      return [s.backgroundColor, s.color, s.borderRadius].join()
    }
    await becomes(() => barBadge.evaluate(look), () => pill.evaluate(look))
    // right-aligned, just left of the ↘
    const at = await bar.evaluate(el => {
      const r = (s: string) => el.querySelector(s)!.getBoundingClientRect()
      return { bar: el.getBoundingClientRect(), badge: r('.wp-unread-badge'), dock: r('.wp-folded-chat-dock') }
    })
    assert.ok(at.badge.right <= at.dock.left + 0.5 && at.dock.left - at.badge.right < 16, `left of the ↘: ${JSON.stringify(at)}`)
    assert.ok(at.badge.left > at.bar.left + at.bar.width / 2, 'on the right')
    await becomes(() => reads(bar), '3messages1↘', 'how many messages and the unread badge, not its last message')
    await becomes(() => form.locator('.wp-chat-window').isHidden(), true, 'nothing opens')
    await becomes(() => docked(page), '')

    // the bar: the chat under the question, every message and its box; the form stays decided
    await bar.locator('.wp-folded-chat-open').click()
    const win = form.locator('.wp-chat-window')
    await until('its messages under it', async () => (await win.locator('.wp-chat-message:visible').count()) === 3 || null)
    await becomes(() => win.locator('textarea').isVisible(), true)
    await becomes(() => form.evaluate(f => f.hasAttribute('data-wp-folded')), true, 'the form stays decided')
    await becomes(() => docked(page), '', 'nothing docked')
    await until('read there', async () => (await win.locator('.wp-unread-badge').count()) === 0 || null)
    // reading it sets its seen flag, sent a moment after: in the log before the count below is taken
    await until('its seen flag in the log', () => proj.events().find(e => e.type === 'workpad:flag' && e.data.ids.includes(agentMessage.id)))
    await shoot(page, 'form-done-chat-open')
    // its own bar folds it again
    await win.locator('.wp-window-bar').click({ position: { x: 20, y: 10 } })
    await until('folded again', async () => (await win.isHidden()) || null)
    // the ↘: into the dock, lit; the form stays decided
    await bar.locator('.wp-folded-chat-dock').click()
    await until('docked', async () => (await docked(page)) === 'go' || null)
    await becomes(() => page.locator('[data-wp-docked]:popover-open .wp-chat-message:visible').count(), 3)
    await becomes(() => form.evaluate(f => f.hasAttribute('data-wp-folded')), true, 'the form stays decided')
    await becomes(async () => await lit() !== unlit, true, 'lit while in the dock')
    await becomes(() => reads(bar), '3messagesinthedock↘', 'it says where the chat is')
    await page.locator('[data-wp-docked]:popover-open .wp-dock-close').click()

    // the chevron unfolds it: the form again, its answer in it, with its chat window (its last
    // messages and the box) at its foot
    const sent = proj.events().length
    await chevron.click()
    await until('unfolded', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
    await becomes(() => form.locator('.wp-folded').count(), 0)
    await becomes(() => form.locator('input[value="Yes, build it"]').isChecked(), true)
    await becomes(
      () => form.locator('textarea[name=why]').inputValue(),
      'because it ships together with the font and density fix in the same build',
    )
    await becomes(() => form.locator('.wp-chat-window').isVisible(), true)
    await becomes(() => form.locator('.wp-chat-home .wp-chat-message:visible').count(), 3)
    await becomes(() => form.locator('.wp-chat-home textarea').isVisible(), true)
    // and back: its chevron folds it to the answer as it was, a choice changed meanwhile sent nowhere
    await form.locator('input[value="Not yet"]').check()
    await form.locator(':scope > .wp-fold > .wp-form-bar > [data-wp-unfold]').click()
    await until('folded again', async () => (await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
    await becomes(box.locator('.wp-folded-choice'), 'Yes, build it')
    assert.equal(proj.events().length, sent, 'nothing sent')
    wait.kill()
    assert.deepEqual(errors, [])
  },
)

test('folded: a question settled in its chat is the same box: the settling line, "in the chat"', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      s: `# Settle\n\n:::form{name=logger}\n**Which logger?**\n\n:radio[pino]{name=x} :radio[console + jq]{name=x}\n:::\n\n:::form{name=cache}\n**A cache?**\n\n:radio[Yes]{name=y} :radio[No]{name=y}\n:::\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 700 })
  say(proj, 's', 'logger', 'is pino fast?')
  await page.goto(proj.url('s'))
  await until('open', () => page.locator('form[data-wp-open]').count().then(n => n === 2 || null))
  // the agent settles it with its reply
  const out = proj.run(
    ['append', '--page', 's', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
    { input: 'Pino, for **its speed**; console + jq stays for scripts.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  const form = page.locator('form[name=logger]')
  await page.waitForSelector('form[name=logger][data-wp-settled][data-wp-folded] .wp-folded')
  const box = form.locator('.wp-folded')
  await becomes(box.locator('.wp-folded-question'), 'Which logger?')
  await becomes(box.locator('.wp-folded-how'), '', 'that it was in the chat goes without saying')
  // the message is rendered as markdown after the box shows (fetched when not yet cached)
  await becomes(box.locator('.wp-folded-message'), 'Pino, for its speed; console + jq stays for scripts.')
  await becomes(() => form.locator('input[value=pino]').isHidden(), true, 'no greyed options')
  await becomes(() => form.locator('.wp-chat-window').isHidden(), true, 'no chat open below')
  await becomes(box.locator('.wp-folded-chat .wp-window-title'), '2 messages')
  await becomes(() => box.locator('.wp-folded-chat .wp-window-last').count(), 0, 'no last message in the bar')
  // not dimmed as a settled form's parts are
  await becomes(() => box.evaluate(el => getComputedStyle(el).opacity), '1')
  await shoot(page, 'form-done-settled', 'form[name=logger]')

  // settled by the reader with nothing in the box: where it was settled
  await page.locator('form[name=cache] .wp-chat-settle').click()
  await page.waitForSelector('form[name=cache][data-wp-folded] .wp-folded')
  await becomes(() => page.textContent('form[name=cache] .wp-folded-choice'), 'settled in the chat')
  await becomes(() => page.locator('form[name=cache] .wp-folded-message').isHidden(), true)
  await becomes(
    () => reads(page.locator('form[name=cache] .wp-folded-chat')),
    '↘',
    'the bubble alone: no title, no "0 messages"',
  )

  // unfolded: the form again, its options and its chat window, no Reopen there (answering opens it)
  await form.locator('.wp-folded-bar > [data-wp-unfold]').click()
  await until('unfolded', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
  await becomes(() => form.locator('input[value=pino]').isVisible(), true)
  await becomes(() => form.locator('.wp-chat-window').isVisible(), true)
  await becomes(() => form.locator('.wp-chat-settle').count(), 0)
  await becomes(
    () => form.evaluate(f => f.hasAttribute('data-wp-settled')),
    true,
    'still settled: unfolding only shows it on the page',
  )
  assert.deepEqual(errors, [])
})

test('folded: an answer sent with a button and several choices: the button is the answer, each choice a line', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      m: '# Many\n\n:::form{name=many}\n:radio[Option A]{name=one} :radio[Option B]{name=one}\n\n:radio[Option C]{name=two} :radio[Option D]{name=two}\n\n:button[Decide] :button[Talk first]\n:::\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('m'))
  const wait = proj.spawn('listen', '--wait', '--page', 'm')
  await until(
    'a wait listens',
    async () => (await (await fetch(proj.url('api/wp/listeners?page=m'))).json()).length === 1 || null,
    START,
  )
  await page.check('input[value="Option B"]')
  await page.check('input[value="Option C"]')
  await page.click('button:text("Decide")')
  await proj.handle('many')
  await page.waitForSelector('form[name=many][data-wp-folded] .wp-folded')
  await becomes(() => page.textContent('.wp-folded-choice'), 'Decide')
  await becomes(() => page.$$eval('.wp-folded-choices li', ls => ls.map(l => l.textContent)), ['Option B', 'Option C'])
  wait.kill()
  assert.deepEqual(errors, [])
})

test("folded: a chat being written in doesn't fold when its form is decided; it folds once left", { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { w: '# Writing\n\n:::form{name=ask}\n:radio[Yes]{name=pick} :radio[No]{name=pick}\n:::\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('w'))
  await page.check('input[value=Yes]')
  await page.click('form[name=ask] button.wp-primary')
  await page.waitForSelector('form[name=ask][data-wp-pending]')
  // writing in the chat while the answer waits for the agent
  const box = page.locator('form[name=ask] .wp-chat-input textarea')
  await box.click()
  await page.keyboard.type('one more thing')
  // the agent picks the answer up: the form doesn't fold from under the box
  const wait = proj.spawn('listen', '--wait', '--page', 'w')
  await proj.handle('ask')
  await until('handled', () => page.locator('form[name=ask][data-wp-handled]').count().then(n => n === 1 || null))
  await still()
  await becomes(() => box.isVisible(), true, 'the box is still there')
  await becomes(() => box.inputValue(), 'one more thing')
  await becomes(() => box.evaluate(b => document.activeElement === b), true, 'and still has the focus')
  // sent, and left: it folds, its chat's bar there (its title only: no last message)
  await page.keyboard.press('Enter')
  await until('sent', () => proj.events().find(e => e.data?.text === 'one more thing') ?? null)
  await page.locator('h1').click()
  await page.waitForSelector('form[name=ask][data-wp-folded] .wp-folded')
  await becomes(() => reads(page.locator('form[name=ask] .wp-folded-chat')), '1message↘')
  wait.kill()
  assert.deepEqual(errors, [])
})

test('folded: in a timeline, the box sits in its step, the dot no longer filled', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      t: '# Plan\n\n:::::timeline\n::::item[Pick a logger]\nWe need logs.\n\n:::form{name=pick}\n**Which logger?**\n\n:radio[pino]{name=x} :radio[console + jq]{name=x}\n:::\n::::\n\n::::item[Ship it]\nThen it goes out.\n::::\n:::::\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 700 })
  say(proj, 't', 'pick', 'pino is the fastest of the common ones')
  await page.goto(proj.url('t'))
  const dot = () =>
    page.locator('.wp-tl-step').first().locator('.wp-tl-title').evaluate(el => getComputedStyle(el, '::before').backgroundColor)
  const accent = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent'))
  await page.waitForSelector('form[name=pick][data-wp-open]')
  const open = await dot()
  const wait = proj.spawn('listen', '--wait', '--page', 't')
  await page.check('input[value=pino]')
  await page.click('form[name=pick] button.wp-primary')
  await proj.handle('pick')
  await page.waitForSelector('.wp-tl-step form[name=pick][data-wp-folded] .wp-folded')
  await becomes(async () => await dot() !== open, true, `the dot no longer filled (${accent})`)
  await becomes(() => page.locator('form[name=pick] .wp-folded-chat').isVisible(), true)
  await shoot(page, 'form-done-timeline', '.wp-timeline')
  wait.kill()
  assert.deepEqual(errors, [])
})

test('folded: a settled form in a chat message unfolds on a click on its bar', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { m: '# M\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 700 })
  say(proj, 'm', 'talk', 'Which way?\n\n:::form[Which way?]{name=way}\n- :radio[Plain links]{name=cross}\n- :radio[Full URL]{name=cross}\n:::')
  proj.cli('settle', 'm', 'talk/way')
  await page.goto(proj.url('m'))
  const form = page.locator('form[name="talk/way"]')
  await page.waitForSelector('form[name="talk/way"][data-wp-folded] .wp-folded')
  await form.locator('.wp-folded-question').click()
  await until('unfolded', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
  await becomes(() => form.locator('input[value="Plain links"]').isVisible(), true)
  assert.deepEqual(errors, [])
})

test('folded: the message that settled a form shows whole as markdown after the ↳, and follows an edit', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { s: '# S\n\n:::form{name=logger}\n**Which logger?**\n\n:radio[pino]{name=x} :radio[console]{name=x}\n:::\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('s'))
  await until('open', () => page.locator('form[data-wp-open]').count().then(n => n === 1 || null))
  const long = Array.from({ length: 12 }, (_, i) => `- item ${i}`).join('\n')
  const out = proj.run(
    ['append', '--page', 's', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--settles', '--text-file', '-'],
    { input: `Use **pino** with \`child()\` loggers:\n\n${long}\n` },
  )
  assert.equal(out.status, 0, out.stderr)
  const box = page.locator('form[name=logger] .wp-folded')
  const message = box.locator('.wp-folded-message')
  await until('rendered', () => message.locator('strong').count().then(n => n === 1 || null))
  await becomes(message.locator('strong'), 'pino')
  await becomes(message.locator('code'), 'child()')
  await becomes(() => message.locator('li').count(), 12)
  await becomes(box.locator('.wp-folded-arrow'), '↳')
  await becomes(() => box.locator('.wp-folded-choice').isHidden(), true)
  // no clamp: every line shows, and the box is as tall as its content
  const clamp = await message.evaluate(el => ({
    lines: getComputedStyle(el).webkitLineClamp,
    overflow: getComputedStyle(el).overflow,
    cut: el.scrollHeight > el.clientHeight,
  }))
  assert.deepEqual(clamp, { lines: 'none', overflow: 'visible', cut: false })
  await becomes(() => message.locator('li').last().isVisible(), true)
  await becomes(() => box.locator('.wp-folded-more').count(), 0)
  await becomes(box.locator('.wp-folded-how'), '')
  await becomes(
    async () => /1 message/.test(await box.locator('.wp-folded-chat .wp-window-title').textContent() ?? ''),
    true,
  )

  // the agent edits it: the box shows the new text
  const sent = proj.events().find(e => e.type === 'chat:message')!
  proj.cli('edit', sent.id, '--data', JSON.stringify({ text: 'Actually *console*, with `jq`.' }))
  await until('edited', () => message.locator('em').count().then(n => n === 1 || null))
  await becomes(message.locator('em'), 'console')
  await becomes(() => message.locator('li').count(), 0)
  await becomes(() => message.locator('strong').count(), 0)
  assert.deepEqual(errors, [])
})
