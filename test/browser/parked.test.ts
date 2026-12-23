// A parked form (`:::form{name=… parked}`): an idea set aside. Its window is folded to its bar, which
// says "● parked" and not "● open"; a click on the bar unfolds it, and that stays across an
// update of the page. It counts nowhere as waiting (the tab title, `workpad status`); answered, it is
// a form like any other.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, folded, project, until } from './project.ts'

const PAGE = `# Follow-ups

:::form[Time travel through a page]{name=start-history chat=false parked}
Keep each version of a page.

:button[Start it]
:::

:::form[Which logger?]{name=logger chat=false}
:radio[pino]{name=x} :radio[console]{name=x}
:::
`

test('parked: folded to its bar with only "parked", unfolds, not counted as open; answered, a form again', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const parked = page.locator('form[name=start-history]')
  await until('parked', () => page.locator('form[name=start-history][data-wp-parked]').count().then(n => n === 1 || null))
  await becomes(() => parked.getAttribute('data-wp-open'), null, 'not open')
  // its state, the only word in its bar: "parked", in the muted colour
  const state = () =>
    parked.locator('.wp-form-state').evaluate(el => {
      const before = getComputedStyle(el, '::before')
      return { text: before.content, color: before.color, muted: getComputedStyle(document.body).getPropertyValue('--muted') }
    })
  const s = await state()
  assert.equal(s.text, '"● parked"')
  await becomes(() => parked.locator('.wp-form-bar').innerText().then(t => t.includes('unanswered')), false)
  await becomes(() => parked.locator('.wp-badge').count(), 0, 'no badge in its title')
  // folded: the bar shows, the body and its button don't
  await becomes(() => parked.locator('.wp-form-bar').isVisible(), true)
  await becomes(() => parked.locator('.wp-form-body').isVisible(), false)
  await becomes(() => parked.locator('button[name=action]').isVisible(), false)
  await becomes(() => folded(parked), true)

  // only the other form counts: the tab title, status
  await until('one counted', async () => (await page.title()).startsWith('(!1) ') || null)
  const status = proj.cli('status', '--pad', 'p')
  assert.match(status, /logger/)
  assert.ok(!status.includes('start-history'), status)
  // the API says where it stands: parked
  const forms = (await page.evaluate(() => fetch('/api/wp/forms?pad=p').then(r => r.json()))) as { name: string; state: string }[]
  assert.deepEqual(
    forms.map(f => [f.name, f.state]),
    [
      ['start-history', 'parked'],
      ['logger', 'open'],
    ],
  )

  // a click on its bar unfolds it: its body and button show, the chevron turned
  await parked.locator('.wp-window-title').click()
  await becomes(() => parked.locator('.wp-form-body').isVisible(), true)
  await becomes(() => parked.locator('button[name=action]').isVisible(), true)
  await becomes(() => folded(parked), false)
  await becomes(async () => (await state()).text, '"● parked"', 'still parked, unfolded')
  // unfolded against how it starts: in the page's address after a `-`
  await becomes(() => page.evaluate(() => location.search), '?fold=-form:start-history')
  // unfolded across an update of the page
  proj.page('p', PAGE.replace('Keep each version', 'Keep every version'))
  await page.waitForSelector('text=Keep every version')
  await becomes(() => parked.locator('.wp-form-body').isVisible(), true, 'still unfolded after an update')
  // the chevron folds it again, and unfolds it
  await parked.locator('[data-wp-unfold]').click()
  await becomes(() => parked.locator('.wp-form-body').isVisible(), false)
  await parked.locator('[data-wp-unfold]').click()
  await becomes(() => parked.locator('.wp-form-body').isVisible(), true)

  // pressed: an answer like any form's, no longer parked, its body shown
  await parked.locator('button[name=action]').click()
  await until('not received', () => parked.getAttribute('data-wp-not-received').then(v => v != null || null))
  await becomes(() => parked.getAttribute('data-wp-parked'), null)
  await becomes(() => folded(parked), false, 'unfolded, as the reader left it')
  await becomes(() => parked.locator('.wp-form-body').isVisible(), true)
  assert.ok(proj.events().some(e => e.type === 'start-history' && e.action === 'Start it'))
  assert.deepEqual(errors, [])
})
