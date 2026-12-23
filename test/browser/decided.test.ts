// A decided question has one way in: its card is the question folded, and the chevron (or a click
// on the card) unfolds it, the question again with its answer picked and still decided. The bar keeps
// the decision, the answer is marked "✓ your answer", the options not picked step back. Another pick
// is a change: the bar says it, Change sends it as a new answer, Keep puts the answer back; the
// chevron folds it again, the change dropped. Decided in the chat, the deciding message is quoted, with
// nothing picked. Unfolded, it counts nowhere as waiting. The reader's unfold is kept across a reload;
// going to the question (a link, ☰) unfolds it. With WORKPAD_SHOTS set, screenshots, light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright'
import { START, becomes, browser, folded, project, still, until } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

const shoot = async (page: Page, name: string, clip: string) => {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.locator(clip).screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const PAGE =
  '# Logs\n\n[to the question](#form:logger)\n\n:::form{name=logger}\n**Which logger?**\n\n' +
  '- :radio[pino]{name=x}\n- :radio[winston]{name=x}\n- :radio[console]{name=x}\n:::\n\nThe page goes on.\n'

const flag = (el: Locator, name: string) => el.evaluate((e, n) => e.hasAttribute(n), name)
const opacity = (el: Locator) => el.evaluate(e => Number(getComputedStyle(e).opacity))
/** The bar's decision, as it reads. */
const decision = (form: Locator) => form.locator(':scope > .wp-fold > .wp-form-bar .wp-form-decision').textContent().then(t => t ?? '')
/** What the bar's one word stands for, in its tooltip: the answer, who, when; or the change. */
const tip = (form: Locator) => form.locator(':scope > .wp-fold > .wp-form-bar .wp-form-decision').getAttribute('title').then(t => t ?? '')
const option = (form: Locator, value: string) => form.locator(`label.wp-form-option:has(input[value="${value}"])`)
const given = (label: Locator) => label.evaluate(l => [l.hasAttribute('data-wp-given'), getComputedStyle(l, '::after').content])

test('decided: unfolded, the answer picked and marked, the rest stepped back; Change and Keep; the chevron folds it', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { d: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 800 })
  await page.goto(proj.url('d'))
  const wait = proj.spawn('listen', '--pad', 'd')
  await until('a watch listens', async () => (await (await fetch(proj.url('api/wp/listeners?pad=d'))).json()).length === 1 || null, START)
  const form = page.locator('form[name=logger]')
  await page.check('input[value=pino]')
  await page.click('form[name=logger] button.wp-primary')
  await proj.handle('logger')
  await page.waitForSelector('form[name=logger][data-wp-folded] .wp-folded')
  const card = form.locator('.wp-folded')
  // the card: its chevron, no ✎
  const chevron = card.locator('.wp-folded-bar > [data-wp-unfold]')
  await becomes(() => chevron.getAttribute('aria-expanded'), 'false')
  await becomes(() => card.locator('.wp-folded-reopen').count(), 0, 'no ✎')
  await shoot(page, 'decided-folded', 'form[name=logger]')

  // the chevron unfolds it: the question again, pino picked, still decided
  const events = proj.events().length
  await chevron.click()
  await until('unfolded', async () => !(await flag(form, 'data-wp-folded')) || null)
  await becomes(() => form.getAttribute('data-wp-decided'), 'answer')
  // both flags in one read: the form goes from received to handled while it is unfolded, and two reads
  // could land either side of that, seeing neither
  await becomes(
    () => form.evaluate(f => f.hasAttribute('data-wp-handled') || f.hasAttribute('data-wp-received')),
    true,
    'still decided',
  )
  await becomes(() => folded(form), false)
  await becomes(() => decision(form), '✓ handled', 'one word')
  await becomes(async () => /^pino, by you, (just now|\d+s ago) \(/.test(await tip(form)), true)
  await becomes(() => form.locator('input[value=pino]').isChecked(), true)
  await becomes(() => given(option(form, 'pino')), [true, '"✓ your answer"'])
  await becomes(() => given(option(form, 'winston')), [false, 'none'])
  // the options not picked step back, the answer doesn't; hovered, one comes up
  const back = await page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--wp-step-back')))
  assert.ok(back > 0 && back < 1, `a step back: ${back}`)
  await becomes(() => opacity(option(form, 'pino')), 1)
  await page.mouse.move(0, 0)
  await until('winston back', async () => (await opacity(option(form, 'winston'))) === back || null)
  await option(form, 'console').hover()
  await until('console up while hovered', async () => (await opacity(option(form, 'console'))) === 1 || null)
  // no Send: nothing to send yet
  await becomes(() => form.locator('button:visible', { hasText: /Send|Change|Keep/ }).count(), 0, 'no buttons')
  // counted nowhere as waiting: not open, no title badge, no questions pill
  await becomes(() => flag(form, 'data-wp-open'), false)
  await becomes(async () => (await page.title()).startsWith('(!'), false, 'no badge in the title')
  await becomes(() => page.locator('#wp-bar [data-pill=questions]:visible').count(), 0)
  await shoot(page, 'decided-unfolded', 'form[name=logger]')

  // another pick: a change, said in the bar, with Change and Keep
  await page.mouse.move(0, 0)
  await option(form, 'winston').click()
  await until('changing', async () => (await decision(form)) === '● changing' || null)
  await becomes(async () => /^changing: pino → winston/.test(await tip(form)), true)
  await becomes(() => flag(form, 'data-wp-changing'), true)
  const change = form.locator('button.wp-decided-change:visible[title="Change to winston"]')
  const keep = form.locator('button.wp-decided-keep:visible[title="Keep pino"]')
  await becomes(() => change.count(), 1)
  await becomes(() => keep.count(), 1)
  // the given answer is still marked, now stepped back with the others not picked
  await becomes(async () => (await given(option(form, 'pino')))[0], true)
  await page.mouse.move(0, 0)
  await until('the new pick at full strength, the given one back', async () =>
    (await opacity(option(form, 'winston'))) === 1 && (await opacity(option(form, 'pino'))) === back ? true : null,
  )
  await shoot(page, 'decided-changing', 'form[name=logger]')
  // Keep: the answer back, nothing to send
  await keep.click()
  await until('kept', async () => (await form.locator('input[value=pino]').isChecked()) || null)
  await becomes(() => decision(form), '✓ handled')
  await becomes(async () => /^pino/.test(await tip(form)), true)
  await becomes(() => change.count(), 0)
  await becomes(() => flag(form, 'data-wp-changing'), false)

  // kept unfolded across a reload: in the page's address, by the decision unfolded
  await becomes(
    async () => /^\?fold=decided:logger@[0-9a-z]+-[0-9a-f]+$/.test(await page.evaluate(() => location.search)),
    true,
  )
  await page.reload()
  await page.waitForSelector('form[name=logger][data-wp-decided]')
  await still()
  await becomes(() => flag(form, 'data-wp-folded'), false, 'still unfolded after a reload')
  await becomes(() => form.locator('input[value=pino]').isChecked(), true)

  // the chevron folds it back: a change not sent is dropped
  await option(form, 'console').click()
  await until('changing', async () => (await tip(form)).startsWith('changing: pino → console') || null)
  await form.locator(':scope > .wp-fold > .wp-form-bar [data-wp-unfold]').click()
  await until('folded', async () => (await flag(form, 'data-wp-folded')) || null)
  await becomes(card.locator('.wp-folded-choice'), 'pino')
  // a click on the card unfolds it again, the answer as it was
  await card.locator('.wp-folded-question').click()
  await until('unfolded', async () => !(await flag(form, 'data-wp-folded')) || null)
  await becomes(() => form.locator('input[value=pino]').isChecked(), true, 'the change was dropped')
  await becomes(() => flag(form, 'data-wp-changing'), false)
  // nothing but what the page and the listen write on their own time: the reader's seen flags (sent
  // in batches, a moment later) and the listen's received marks
  assert.deepEqual(
    proj
      .events()
      .slice(events)
      .map(e => e.type)
      .filter(type => type !== 'workpad:flag' && type !== 'workpad:received'),
    [],
    'the agent heard nothing',
  )

  // going to it unfolds it: a link, ☰
  await form.locator(':scope > .wp-fold > .wp-form-bar').click({ position: { x: 200, y: 10 } })
  await until('folded by its bar', async () => (await flag(form, 'data-wp-folded')) || null)
  await page.locator('a[href="#form:logger"]').click()
  await until('unfolded by a link', async () => !(await flag(form, 'data-wp-folded')) || null)
  await form.locator(':scope > .wp-fold > .wp-form-bar [data-wp-unfold]').click()
  await until('folded', async () => (await flag(form, 'data-wp-folded')) || null)
  await page.locator('#wp-bar .wp-bar-menu').click()
  await page.locator('#wp-outline').waitFor({ state: 'visible' })
  // decided, it needs nothing: among the forms
  await page.locator('#wp-outline .wp-outline-filter button[data-filter=forms]').click()
  await page.locator('#wp-outline .wp-outline-line[data-form=logger] .wp-outline-title').first().click()
  await until('unfolded by ☰', async () => !(await flag(form, 'data-wp-folded')) || null)

  // Change sends a new answer, as any: the log has it, and handled it folds to it
  await option(form, 'winston').click()
  await form.locator('button.wp-decided-change:visible[title="Change to winston"]').click()
  const answer = await until('a new answer', () => proj.events().find(e => e.type === 'logger' && e.data.x === 'winston') ?? null)
  assert.equal(answer.action, 'Send')
  await proj.handle('logger')
  await until('folded to the new answer', async () => (await flag(form, 'data-wp-folded')) || null)
  await until('winston', async () => (await card.locator('.wp-folded-choice').textContent()) === 'winston' || null)
  wait.kill()
  assert.deepEqual(errors, [])
})

test('decided: in the chat, the deciding message quoted with a way to it, nothing picked; picking answers it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { c: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 800 })
  await page.goto(proj.url('c'))
  await page.waitForSelector('form[name=logger][data-wp-open]')
  const out = proj.run(
    ['append', '--pad', 'c', '--type', 'chat:message', '--data', '{"chat":"logger"}', '--agent', 'claude', '--settles', '--text-file', '-'],
    { input: 'Neither for now: keep **console** until the service has a log sink.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  const form = page.locator('form[name=logger]')
  await page.waitForSelector('form[name=logger][data-wp-folded] .wp-folded')
  await form.locator('.wp-folded-bar > [data-wp-unfold]').click()
  await until('unfolded', async () => !(await flag(form, 'data-wp-folded')) || null)
  await becomes(() => form.getAttribute('data-wp-decided'), 'chat')
  await becomes(() => decision(form), '✓ handled')
  await becomes(async () => /^settled in the chat, by clau, (just now|\d+s ago) \(/.test(await tip(form)), true)
  // the message quoted as the answer, ↗ to it in the chat
  const quote = form.locator('.wp-form-decided-quote')
  // as the chat draws it: markdown, not flattened
  await quote.locator('.wp-form-decided-text strong').waitFor()
  await becomes(
    async () => (await quote.locator('.wp-form-decided-text').textContent())?.trim(),
    'Neither for now: keep console until the service has a log sink.',
  )
  await becomes(quote.locator('.wp-form-decided-text strong'), 'console')
  const message = proj.events().find(e => e.type === 'chat:message' && String(e.data.text).startsWith('Neither'))!
  await becomes(() => quote.locator('a').getAttribute('href'), `#message:${message.id}`)
  // no option picked, none marked, none stepped back
  await becomes(() => form.locator('input[name=x]:checked').count(), 0)
  await becomes(() => form.locator('label[data-wp-given]').count(), 0)
  for (const v of ['pino', 'winston', 'console']) await becomes(() => opacity(option(form, v)), 1, `${v} at full strength`)
  await becomes(() => form.locator('button:visible', { hasText: /Send|Answer|Keep/ }).count(), 0, 'no buttons')
  await shoot(page, 'decided-chat', 'form[name=logger]')

  // a pick: answering it after all, or keeping the chat's decision
  await option(form, 'winston').click()
  await until('changing', async () => (await tip(form)).startsWith('changing: settled in the chat → winston') || null)
  await becomes(() => decision(form), '● changing')
  await becomes(() => form.locator('button.wp-decided-change:visible[title="Answer winston"]').count(), 1)
  await shoot(page, 'decided-chat-changing', 'form[name=logger]')
  await form.locator('button.wp-decided-keep:visible[title="Keep the chat\'s decision"]').click()
  await until('kept', async () => (await form.locator('input[name=x]:checked').count()) === 0 || null)
  await becomes(() => decision(form), '✓ handled')
  await becomes(async () => /^settled in the chat/.test(await tip(form)), true)
  // the ↗ goes to the message in the chat at the form's foot
  await quote.locator('a').click()
  await until('the message in view', () =>
    page.evaluate(id => {
      const m = document.querySelector(`[data-wp-message="${id}"]`)
      const r = m?.getBoundingClientRect()
      return !!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight ? true : null
    }, message.id),
  )
  assert.deepEqual(errors, [])
})

test('decided: checkboxes and an other option, every picked answer marked and the written one in its box', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      k: '# K\n\n:::form{name=tools}\n**Which tools?**\n\n- :checkbox[eslint]{name=t}\n- :checkbox[prettier]{name=t}\n- :checkbox[biome]{name=t}\n- :checkbox[Other]{name=t other}\n:::\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('k'))
  const wait = proj.spawn('listen', '--pad', 'k')
  await until('a watch listens', async () => (await (await fetch(proj.url('api/wp/listeners?pad=k'))).json()).length === 1 || null, START)
  const form = page.locator('form[name=tools]')
  await page.check('input[value=eslint]')
  await page.check('input[value=biome]')
  await form.locator('[data-wp-other-text]').fill('oxlint')
  await page.click('form[name=tools] button.wp-primary')
  await proj.handle('tools')
  await page.waitForSelector('form[name=tools][data-wp-folded] .wp-folded')
  await form.locator('.wp-folded').click()
  await until('unfolded', async () => !(await flag(form, 'data-wp-folded')) || null)
  const marked = await form.locator('label[data-wp-given]').evaluateAll(ls => ls.map(l => l.querySelector('input')!.value || 'other'))
  assert.deepEqual(marked, ['eslint', 'biome', 'other'])
  await becomes(() => form.locator('[data-wp-other-text]').inputValue(), 'oxlint')
  await becomes(async () => /^eslint, biome, oxlint, by you/.test(await tip(form)), true)
  await becomes(
    () => opacity(option(form, 'prettier')),
    async () => Number(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wp-step-back'))),
  )
  // one more checked: a change; unchecked again, the answer as given
  await option(form, 'prettier').click()
  await until('changing', async () => (await tip(form)).startsWith('changing: eslint, biome, oxlint → eslint, prettier, biome, oxlint') || null)
  await option(form, 'prettier').click()
  await until('as given', async () => /^✓ handled/.test(await decision(form)) || null)
  wait.kill()
  assert.deepEqual(errors, [])
})

test('decided: the bar says one word, a long answer stays out of it, the question keeps its room', { timeout: 60000 }, async t => {
  const long = 'The server owns the messages, the browser only the controls'
  const proj = await project({
    pages: {
      c:
        `# Chats\n\n:::form[Who owns a chat's messages once the page is loaded?]{name=owner}\n` +
        `- :radio[${long}]{name=x}\n- :radio[Render on the server, then the browser replaces it]{name=x}\n:::\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 600, height: 800 })
  await page.goto(proj.url('c'))
  await page.waitForSelector('form[name=owner][data-wp-open]')
  const out = proj.run(
    ['append', '--pad', 'c', '--type', 'chat:message', '--data', '{"chat":"owner"}', '--agent', 'claude', '--settles', '--text-file', '-'],
    { input: 'Decided: the server owns the messages.\n' },
  )
  assert.equal(out.status, 0, out.stderr)
  const form = page.locator('form[name=owner]')
  await page.waitForSelector('form[name=owner][data-wp-folded] .wp-folded')
  await form.locator('.wp-folded-bar > [data-wp-unfold]').click()
  await until('unfolded', async () => !(await flag(form, 'data-wp-folded')) || null)
  await option(form, long).click()
  await until('changing', async () => (await decision(form)) === '● changing' || null)
  const bar = form.locator(':scope > .wp-fold > .wp-form-bar')
  const sizes = await bar.evaluate(b => {
    const title = b.querySelector('.wp-window-title')!.getBoundingClientRect()
    const text = b.querySelector<HTMLElement>('.wp-form-decision-text')!
    return { bar: b.getBoundingClientRect(), title: title.width, cut: text.scrollWidth > text.clientWidth, inside: text.getBoundingClientRect().right <= b.getBoundingClientRect().right + 1 }
  })
  assert.ok(sizes.bar.height < 90, `the bar stays low (${sizes.bar.height})`)
  assert.ok(sizes.title > sizes.bar.width / 3, `the question keeps its room (${sizes.title} of ${sizes.bar.width})`)
  assert.ok(sizes.inside, 'inside the bar')
  await shoot(page, 'decided-long', 'form[name=owner]')
  assert.deepEqual(errors, [])
})

test('decided: an answer an agent received says ✓ received, and ✓ handled once handled', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { d: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('d'))
  proj.spawn('listen', '--pad', 'd')
  await until('a watch listens', async () => (await (await fetch(proj.url('api/wp/listeners?pad=d'))).json()).length === 1 || null, START)
  const form = page.locator('form[name=logger]')
  await page.check('input[value=pino]')
  await page.click('form[name=logger] button.wp-primary')
  await until('received', () => flag(form, 'data-wp-received').then(f => f || null))
  // folded or not, the bar says it once unfolded
  if (await flag(form, 'data-wp-folded')) await form.locator('.wp-folded .wp-folded-bar > [data-wp-unfold]').click()
  await becomes(() => decision(form), '✓ received', 'received, not handled yet')
  await proj.handle('logger')
  await becomes(() => decision(form), '✓ handled', 'handled')
  assert.deepEqual(errors, [])
})
