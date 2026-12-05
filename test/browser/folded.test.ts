// A finished question folds, whether it was answered with the form or settled in its chat: its
// window shows its bar (✓, the question, how it was decided when that says more, ✎), the answer after a ↳, and a bar
// at its foot for its chat (its title, the unread badge, ↘), with none of its messages.
// The chat bar opens the chat under the question, the form still folded, and its ↘ docks it; a new
// message from the agent opens nothing, it is counted on the bar. "change" opens the form again with
// its chat window. With WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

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
const docked = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('#wp-dock:not([hidden])')?.dataset.chat ?? '')

/** What a bar reads, as shown. */
const reads = async (el: { innerText(): Promise<string> }) => (await el.innerText()).replace(/\s+/g, '')

const PAGE = `# Fold\n\n:::form{name=go}\n**Build the new header now?**\n\n:radio[Yes, build it]{name=pick} :radio[Not yet]{name=pick}\n\n:textarea[Why]{name=why}\n:::\n\n:::form{name=note chat=false}\n:textarea[Anything]{name=text}\n:::\n\nThe page goes on.\n`

test(
  'folded: an answered form is a box: the question, the answer, its chat bar; the bar opens the chat under it; change opens it again',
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
      async () => (await (await fetch(proj.url('api/listeners?page=f'))).json()).length === 1 || null,
    )

    const form = page.locator('form[name=go]')
    await page.check('input[value="Yes, build it"]')
    await page.fill('form[name=go] textarea[name=why]', 'because it ships together with the font and density fix in the same build')
    await page.click('form[name=go] button.wp-primary')
    await proj.handle('go')
    await page.waitForSelector('form[name=go][data-wp-folded] .wp-folded')
    const box = form.locator('.wp-folded')
    // the bar: ✓, the question, how it was decided when that says more, ✎
    assert.equal(await box.locator('.wp-folded-tick').textContent(), '✓')
    assert.equal(await box.locator('.wp-folded-question').textContent(), 'Build the new header now?')
    // handled: the ✓ says it is decided, nothing more; ✎ changes it, an icon as the bar's others
    await until('decided', async () => (await box.locator('.wp-folded-how').textContent()) === '' || null)
    const pencil = box.locator('.wp-folded-reopen')
    assert.equal(await pencil.textContent(), '✎')
    assert.equal(await pencil.getAttribute('title'), 'Change the answer')
    assert.equal(await pencil.getAttribute('aria-label'), 'change')
    assert.equal(await pencil.evaluate(b => getComputedStyle(b).backgroundColor), 'rgba(0, 0, 0, 0)')
    // the question in the windows' title face; the answer after a ↳
    assert.match(await box.locator('.wp-folded-question').evaluate(q => getComputedStyle(q).fontFamily), /serif/i)
    assert.equal(await box.locator('.wp-folded-arrow').textContent(), '↳')
    // the answer, large, what was written under it
    assert.equal(await box.locator('.wp-folded-choice').textContent(), 'Yes, build it')
    assert.equal(
      await box.locator('.wp-folded-text').textContent(),
      'because it ships together with the font and density fix in the same build',
    )
    const size = (sel: string) => box.locator(sel).evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    assert.ok((await size('.wp-folded-choice')) > (await size('.wp-folded-question')), 'the answer is the large part')
    // nothing else of the form: no options, no messages, the window hidden
    assert.ok(await form.locator('input[value="Yes, build it"]').isHidden())
    assert.ok(await form.locator('.wp-chat-window').isHidden(), 'no messages in the box')
    // the form's window is its frame
    const frame = await form.evaluate(el => {
      const s = getComputedStyle(el)
      return { border: s.borderTopWidth, radius: s.borderTopLeftRadius }
    })
    assert.notEqual(frame.border, '0px')
    assert.notEqual(frame.radius, '0px')
    // its chat's title bar: its title only (nothing unread: no badge), ↘ not lit
    const bar = box.locator('.wp-folded-chat')
    assert.ok(await bar.isVisible())
    // the form's own chat: the bubble and how much was said, not its name
    assert.equal(await bar.locator('.wp-window-title').textContent(), '2 messages')
    assert.ok(await bar.locator('.wp-unread-badge').isHidden(), 'nothing unread, no badge')
    assert.equal(await reads(bar), '2messages↘', 'how many messages, not its name nor its last message')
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
    assert.match((await page.textContent('form[name=note] .wp-folded-choice'))!, /^just a remark/)
    assert.ok(await page.locator('form[name=note] .wp-folded-text').isHidden(), 'only written: said once')
    assert.equal(await page.locator('form[name=note] .wp-folded-chat').count(), 0, 'no chat, no bar')
    await shoot(page, 'form-done-answered', 'form[name=go]')

    // the agent writes: nothing opens, the bar and the bar's pill count it, with the same look
    say(proj, 'f', 'go', 'building it now')
    const barBadge = bar.locator('.wp-unread-badge')
    await until('counted', async () => ((await barBadge.isVisible()) && (await barBadge.textContent()) === '1') || null)
    const pill = page.locator('#wp-bar [data-pill=unread]')
    await pill.waitFor({ state: 'visible' })
    const look = (el: Element) => {
      const s = getComputedStyle(el)
      return [s.backgroundColor, s.color, s.borderRadius].join()
    }
    assert.equal(await barBadge.evaluate(look), await pill.evaluate(look))
    // right-aligned, just left of the ↘
    const at = await bar.evaluate(el => {
      const r = (s: string) => el.querySelector(s)!.getBoundingClientRect()
      return { bar: el.getBoundingClientRect(), badge: r('.wp-unread-badge'), dock: r('.wp-folded-chat-dock') }
    })
    assert.ok(at.badge.right <= at.dock.left + 0.5 && at.dock.left - at.badge.right < 16, `left of the ↘: ${JSON.stringify(at)}`)
    assert.ok(at.badge.left > at.bar.left + at.bar.width / 2, 'on the right')
    assert.equal(await reads(bar), '3messages1↘', 'how many messages and the unread badge, not its last message')
    assert.ok(await form.locator('.wp-chat-window').isHidden(), 'nothing opens')
    assert.equal(await docked(page), '')

    // the bar: the chat under the question, every message and its box; the form stays decided
    await bar.locator('.wp-folded-chat-open').click()
    const win = form.locator('.wp-chat-window')
    await until('its messages under it', async () => (await win.locator('.wp-chat-message:visible').count()) === 3 || null)
    assert.ok(await win.locator('textarea').isVisible())
    assert.ok(await form.evaluate(f => f.hasAttribute('data-wp-folded')), 'the form stays decided')
    assert.equal(await docked(page), '', 'nothing docked')
    await until('read there', async () => (await win.locator('.wp-unread-badge').count()) === 0 || null)
    await shoot(page, 'form-done-chat-open')
    // its own bar folds it again
    await win.locator('.wp-window-bar').click({ position: { x: 20, y: 10 } })
    await until('folded again', async () => (await win.isHidden()) || null)
    // the ↘: into the dock, lit; the form stays decided
    await bar.locator('.wp-folded-chat-dock').click()
    await until('docked', async () => (await docked(page)) === 'go' || null)
    assert.equal(await page.locator('#wp-dock .wp-chat-message').count(), 3)
    assert.ok(await form.evaluate(f => f.hasAttribute('data-wp-folded')), 'the form stays decided')
    assert.notEqual(await lit(), unlit, 'lit while in the dock')
    assert.equal(await reads(bar), '3messagesinthedock↘', 'it says where the chat is')
    await page.locator('#wp-dock .wp-chat-panel-close').click()

    // change: the form again, with its chat window (its last messages and the box)
    await box.locator('.wp-folded-reopen').click()
    await until('reopened', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
    assert.equal(await form.locator('.wp-folded').count(), 0)
    assert.ok(await form.locator('input[value="Yes, build it"]').isVisible())
    assert.ok(await form.locator('.wp-chat-window').isVisible())
    assert.equal(await form.locator('.wp-chat-home .wp-chat-message:visible').count(), 3)
    assert.ok(await form.locator('.wp-chat-home textarea').isVisible())
    // and back: its ↩ folds it to the answer as it was, a choice changed meanwhile sent nowhere
    const sent = proj.events().length
    await form.locator('input[value="Not yet"]').check()
    const back = form.locator(':scope > .wp-form-bar > .wp-form-back')
    assert.equal(await back.getAttribute('aria-label'), 'back to the answer')
    await back.click()
    await until('folded again', async () => (await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
    assert.equal(await box.locator('.wp-folded-choice').textContent(), 'Yes, build it')
    assert.equal(await back.count(), 0)
    // Esc in it does the same
    await box.locator('.wp-folded-reopen').click()
    await until('reopened', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
    await page.keyboard.press('Escape')
    await until('folded by Esc', async () => (await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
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
  assert.equal(await box.locator('.wp-folded-question').textContent(), 'Which logger?')
  assert.equal(await box.locator('.wp-folded-how').textContent(), 'in the chat')
  assert.equal(await box.locator('.wp-folded-choice').textContent(), 'Pino, for its speed; console + jq stays for scripts.')
  assert.ok(await form.locator('input[value=pino]').isHidden(), 'no greyed options')
  assert.ok(await form.locator('.wp-chat-window').isHidden(), 'no chat open below')
  assert.equal(await box.locator('.wp-folded-chat .wp-window-title').textContent(), '2 messages')
  assert.equal(await box.locator('.wp-folded-chat .wp-window-last').count(), 0, 'no last message in the bar')
  // not dimmed as a settled form's parts are
  assert.equal(await box.evaluate(el => getComputedStyle(el).opacity), '1')
  await shoot(page, 'form-done-settled', 'form[name=logger]')

  // settled by the reader with nothing in the box: where it was settled
  await page.locator('form[name=cache] .wp-chat-settle').click()
  await page.waitForSelector('form[name=cache][data-wp-folded] .wp-folded')
  assert.equal(await page.textContent('form[name=cache] .wp-folded-choice'), 'settled in the chat')
  assert.equal(await reads(page.locator('form[name=cache] .wp-folded-chat')), '↘', 'the bubble alone: no title, no "0 messages"')

  // change: the form again, its options and its chat window, Reopen there
  await form.locator('.wp-folded-reopen').click()
  await until('opened again', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
  assert.ok(await form.locator('input[value=pino]').isVisible())
  assert.ok(await form.locator('.wp-chat-window').isVisible())
  assert.ok(await form.locator('.wp-chat-settle', { hasText: 'Reopen' }).isVisible())
  assert.ok(await form.evaluate(f => f.hasAttribute('data-wp-settled')), 'still settled: change only opens it on the page')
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
    async () => (await (await fetch(proj.url('api/listeners?page=m'))).json()).length === 1 || null,
  )
  await page.check('input[value="Option B"]')
  await page.check('input[value="Option C"]')
  await page.click('button:text("Decide")')
  await proj.handle('many')
  await page.waitForSelector('form[name=many][data-wp-folded] .wp-folded')
  assert.equal(await page.textContent('.wp-folded-choice'), 'Decide')
  assert.deepEqual(await page.$$eval('.wp-folded-choices li', ls => ls.map(l => l.textContent)), ['Option B', 'Option C'])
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
  await page.waitForTimeout(300)
  assert.ok(await box.isVisible(), 'the box is still there')
  assert.equal(await box.inputValue(), 'one more thing')
  assert.ok(await box.evaluate(b => document.activeElement === b), 'and still has the focus')
  // sent, and left: it folds, its chat's bar there (its title only: no last message)
  await page.keyboard.press('Enter')
  await until('sent', () => proj.events().find(e => e.data?.text === 'one more thing') ?? null)
  await page.locator('h1').click()
  await page.waitForSelector('form[name=ask][data-wp-folded] .wp-folded')
  assert.equal(await reads(page.locator('form[name=ask] .wp-folded-chat')), '1message↘')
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
  assert.notEqual(await dot(), open, `the dot no longer filled (${accent})`)
  assert.ok(await page.locator('form[name=pick] .wp-folded-chat').isVisible())
  await shoot(page, 'form-done-timeline', '.wp-timeline')
  wait.kill()
  assert.deepEqual(errors, [])
})

test('folded: a settled form in a chat message opens again on a click on its bar', { timeout: 60000 }, async t => {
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
  await until('opened again', async () => !(await form.evaluate(f => f.hasAttribute('data-wp-folded'))) || null)
  assert.ok(await form.locator('input[value="Plain links"]').isVisible())
  assert.deepEqual(errors, [])
})
