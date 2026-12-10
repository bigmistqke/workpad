// The docked chat is its own window, lifted into the top layer (plugins/dock): the top
// layer draws it whatever its place does, but not under an ancestor that hides what it holds. Each
// place that hides a chat keeps it drawn in the dock, and looks as it did: a folded <details>, a tab
// not showing (hidden until found, or `same-height`, hidden by visibility), a finished question, and
// the folded place for what is no longer on the page. A page drawn again keeps the same window open
// in the dock. ☰ opens above it; a link to one of its messages lands in it; a chat of any
// height scrolls in it; the toasts stand above it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

const DOCKED = '.wp-chat-window[data-wp-docked]:popover-open'

/**
 * Whether the docked window is drawn: at the bottom right, its size, and what is under a point in
 * its messages is in it (so it is painted there, above the page).
 */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const win = document.querySelector<HTMLElement>('[data-wp-docked]:popover-open')
    if (!win) return { ok: false, why: 'none open' }
    const r = win.getBoundingClientRect()
    const all = win.querySelectorAll('.wp-chat-message')
    const message = all[all.length - 1]?.getBoundingClientRect()
    if (r.width < 200 || r.height < 80) return { ok: false, why: `${r.width}x${r.height}` }
    if (innerWidth - r.right > 40) return { ok: false, why: `not at the right: ${r.right}` }
    if (!message || !message.height) return { ok: false, why: 'no message drawn' }
    const hit = document.elementFromPoint(message.left + 10, message.top + message.height / 2)
    return { ok: !!hit && win.contains(hit), why: `hit ${hit?.className}` }
  })

/** Page `name` opened with chat `chat` in the dock, as its address says (`?dock=chat:<chat>`). */
const open = async (proj: Project, page: Page, name: string, chat: string) => {
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(`${proj.url(name)}?dock=chat:${chat}`)
  await page.locator(DOCKED).waitFor({ state: 'attached' })
}

test('a chat in a folded details docks: drawn in the dock, the details still folded', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      p: '# P\n\nBefore.\n\n:::details[More]\nHidden text in the details.\n\n::chat{name=inside}\n:::\n\nAfter.\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'p', 'inside', 'A message in the folded details.')
  await open(proj, page, 'p', 'inside')
  const result = await until('drawn', async () => ((await drawn(page)).ok ? true : null))
  assert.ok(result)
  await becomes(() => page.locator('details:has(.wp-chat-window)').evaluate(d => (d as HTMLDetailsElement).open), false)
  await becomes(() => page.getByText('Hidden text in the details.').isHidden(), true, 'the rest of it still hidden')
  await becomes(() => page.locator('.wp-dock-place').isHidden(), true, 'its slim bar hidden with its place')
  // ✕: back in its folded place, hidden again
  await page.locator(`${DOCKED} .wp-dock-close`).click()
  await until('back', async () => (await page.locator('.wp-chat-window[data-chat=inside]').isHidden()) || null)
  await becomes(() => page.locator('[data-wp-dock-path]').count(), 0, 'its way unmarked')
  assert.deepEqual(errors, [])
})

for (const attr of ['', '{same-height}'])
  test(
    `a chat in a tab not showing docks${attr ? ' (same-height, hidden by visibility)' : ' (hidden until found)'}`,
    { timeout: 60000 },
    async t => {
      const proj = await project({
        pages: {
          p: `# P\n\n::::tabs[Two]${attr}\n:::item[First]\nThe first tab.\n:::\n\n:::item[Second]\nThe second tab's text.\n\n::chat{name=tabbed}\n:::\n::::\n\nAfter.\n`,
        },
      })
      const { browser: b, page, errors } = await browser()
      t.after(async () => {
        await b.close()
        await proj.close()
      })
      say(proj, 'p', 'tabbed', 'A message in the second tab.')
      await open(proj, page, 'p', 'tabbed')
      await until('drawn', async () => ((await drawn(page)).ok ? true : null))
      await becomes(() => page.getByText('The first tab.').isVisible(), true, 'the first tab still showing')
      await becomes(() => page.getByText("The second tab's text.").isHidden(), true, 'the second still hidden')
      // a link to its message: in the dock, the tabs left as they are
      const id = await page.locator(`${DOCKED} .wp-chat-message`).first().getAttribute('data-wp-id')
      await page.evaluate(id => (location.hash = `#message:${id}`), id)
      await page.waitForTimeout(300)
      await becomes(() => page.getByText('The first tab.').isVisible(), true, 'no tab switched')
      await becomes(async () => (await drawn(page)).ok, true)
      assert.deepEqual(errors, [])
    },
  )

test("a finished question's chat docks: drawn while its form shows only its card", { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      q: '# Q\n\n:::form{name=pick}\nWhich logger?\n\n:radio[pino]{name=x}\n:radio[console]{name=x}\n:::\n\nAfter.\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'pick', 'About the logger.')
  // the agent settles it with its reply
  const out = proj.run(
    ['append', '--page', 'q', '--type', 'chat:message', '--data', '{"chat":"pick"}', '--settles', '--text-file', '-'],
    {
      input: 'Pino it is.\n',
    },
  )
  assert.equal(out.status, 0, out.stderr)
  await open(proj, page, 'q', 'pick')
  await page.locator('form[name=pick][data-wp-folded]').waitFor({ state: 'attached' })
  await until('drawn', async () => ((await drawn(page)).ok ? true : null))
  await becomes(
    () => page.locator('form[name=pick] input[type=radio]').first().isHidden(),
    true,
    'the question still folded',
  )
  await becomes(() => page.locator('form[name=pick] .wp-folded').isVisible(), true, 'its card shows')
  await becomes(
    async () =>
      (await page
        .locator('form[name=pick] .wp-folded-chat [data-wp-docked], form[name=pick] .wp-folded-chat[data-wp-docked]')
        .count()) > 0,
    true,
  )
  assert.deepEqual(errors, [])
})

test('a chat whose block is gone docks from its folded place after the page', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\nRewritten: no chat block here.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'q', 'old', 'From a chat no longer on the page.')
  await open(proj, page, 'q', 'old')
  await until('drawn', async () => ((await drawn(page)).ok ? true : null))
  const place = page.locator('[data-wp-frame="gone"]')
  await becomes(() => place.evaluate(d => (d as HTMLDetailsElement).open), false, 'still folded')
  await becomes(() => page.locator('.wp-chat-gone-remove').isHidden(), true, 'the rest of it still hidden')
  assert.deepEqual(errors, [])
})

test(
  'the page drawn again keeps the same window in the dock, its slim bar in its place',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\nFirst.\n\n:::chat{name=talk}\n:::\n\nLast.\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    say(proj, 'p', 'talk', 'Hello.')
    await open(proj, page, 'p', 'talk')
    await until('drawn', async () => ((await drawn(page)).ok ? true : null))
    await page.locator(`${DOCKED} textarea`).fill('a draft')
    await page.locator(`${DOCKED} textarea`).focus()
    await page.evaluate(() => ((document.querySelector('[data-wp-docked]') as any).__mark = 'same'))
    // a block above it, and one changed: the page is patched in place
    proj.page('p', '# P\n\nA new paragraph above.\n\nFirst, changed.\n\n:::chat{name=talk}\n:::\n\nLast.\n')
    await until('patched', async () => (await page.getByText('A new paragraph above.').count()) || null)
    await page.waitForTimeout(300)
    await becomes(
      () => page.evaluate(() => (document.querySelector('[data-wp-docked]') as any)?.__mark),
      'same',
      'the same element',
    )
    await becomes(async () => (await drawn(page)).ok, true, 'still in the dock')
    await becomes(() => page.locator('.wp-dock-place').count(), 1, 'one slim bar')
    await becomes(
      () => page.locator('.wp-dock-place').evaluate(el => el.nextElementSibling?.matches('[data-wp-docked]')),
      true,
      'right before the window',
    )
    await becomes(() => page.locator(`${DOCKED} textarea`).inputValue(), 'a draft')
    await becomes(
      () => page.locator(`${DOCKED} textarea`).evaluate(el => el === document.activeElement),
      true,
      'still typing there',
    )
    // and taken off the page: nothing docked, until it is back
    proj.page('p', '# P\n\nNo chat now.\n')
    await until('gone from the page', async () => (await page.getByText('No chat now.').count()) || null)
    await page.waitForTimeout(300)
    // its messages are kept: the chat is listed as gone, and docked there
    await until('drawn from what is gone', async () => ((await drawn(page)).ok ? true : null))
    assert.deepEqual(errors, [])
  },
)

test('☰ opens above the docked window; its toasts stand above it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n## A section\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'p', 'talk', 'Hello.')
  await open(proj, page, 'p', 'talk')
  await until('drawn', async () => ((await drawn(page)).ok ? true : null))
  const top = await page.locator(DOCKED).evaluate(el => el.getBoundingClientRect().top)
  await until('the toasts lifted', async () => {
    const v = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wp-dock-top'))
    return parseFloat(v) >= 700 - top - 1 || null
  })
  await page.locator('#wp-bar .wp-bar-menu').click()
  const outline = page.locator('.wp-outline')
  await outline.waitFor({ state: 'visible' })
  const over = await page.evaluate(() => {
    const o = document.querySelector('.wp-outline')!.getBoundingClientRect()
    const d = document.querySelector('[data-wp-docked]')!.getBoundingClientRect()
    const x = Math.max(o.left, d.left) + 10
    const y = Math.max(o.top, d.top) + 10
    const overlap = x < Math.min(o.right, d.right) && y < Math.min(o.bottom, d.bottom)
    return { overlap, hit: !!document.elementFromPoint(x, y)?.closest('.wp-outline') }
  })
  assert.ok(over.overlap, 'they overlap')
  assert.ok(over.hit, '☰ drawn above the docked window')
  await page.keyboard.press('Escape')
  await outline.waitFor({ state: 'hidden' })
  await becomes(async () => (await drawn(page)).ok, true, 'Esc closed ☰, not the dock')
  assert.deepEqual(errors, [])
})

for (const height of ['auto', 'stretch', '300'])
  test(`a chat of height=${height} docked scrolls in the dock`, { timeout: 60000 }, async t => {
    const filler = Array.from({ length: 20 }, (_, i) => `Paragraph ${i}.`).join('\n\n')
    const proj = await project({ pages: { p: `# P\n\n${filler}\n\n:::chat{name=talk height=${height}}\n:::\n` } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    for (let i = 0; i < 30; i++) say(proj, 'p', 'talk', `Message ${i}: ${'some words of talk. '.repeat(4)}`)
    await open(proj, page, 'p', 'talk')
    await until('drawn', async () => ((await drawn(page)).ok ? true : null))
    const list = page.locator(`${DOCKED} .wp-chat-messages`)
    const s = await list.evaluate(el => ({
      overflowY: getComputedStyle(el).overflowY,
      scrolls: el.scrollHeight > el.clientHeight + 1,
      fits: el.closest('[data-wp-docked]')!.getBoundingClientRect().height <= innerHeight,
    }))
    assert.deepEqual(s, { overflowY: 'auto', scrolls: true, fits: true })
    await until('at the newest', () =>
      list.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2 || null),
    )
    const y = await page.evaluate(() => scrollY)
    await list.evaluate(el => (el.scrollTop = 0))
    await page.waitForTimeout(100)
    await becomes(() => page.evaluate(() => scrollY), y, 'the page not scrolled')
    assert.deepEqual(errors, [])
  })

test("a docked chat's messages have no fade at their top: what sticks there reads whole", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n::chat{name=long}\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 20; i++) say(proj, 'p', 'long', `Message ${i + 1}, long enough to fill a line of the docked chat.`)
  await open(proj, page, 'p', 'long')
  const messages = page.locator(`${DOCKED} .wp-chat-messages`)
  // scrolled to the newest: there is more above
  await becomes(() => messages.evaluate(m => m.hasAttribute('data-wp-more')), true, 'more above')
  await becomes(() => messages.evaluate(m => getComputedStyle(m).maskImage), 'none', 'no fade')
  assert.deepEqual(errors, [])
})
