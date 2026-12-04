// The pills sit in the page's bar at the bottom right, one per kind: a click goes to the next of its
// kind, a shift-click to the one before, round at either end. Each is an icon and how many; once the
// reader went to one, the number says where they are among them ("2/3").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const filler = (n: number) => 'A paragraph between the questions.\n\n'.repeat(n)
const chat = (name: string) => `:::chat{name=${name}}\n:::\n\n`

test(
  'the pills: in the bar at the bottom right, one per kind, click for the next and shift-click for the one before',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: {
        p: `# P\n\n${filler(30)}${chat('one')}${filler(30)}${chat('two')}${filler(30)}${chat('three')}${filler(30)}`,
      },
    })
    // an agent's message in each; the tab counts as hidden, so landing on one doesn't read it
    for (const name of ['one', 'two', 'three'])
      proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: name, text: `About ${name}.` }))
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    const pill = page.locator('#wp-bar [data-pill=unread]')
    await pill.waitFor({ state: 'visible' })
    // a speech bubble and the number, as the overview's rows say it; the kind in its name
    assert.equal(await pill.locator('svg').count(), 2, 'its icon, and its ✕')
    assert.equal((await pill.locator('.wp-bar-pill-count').textContent())!.trim(), '3', 'not at any yet')
    assert.equal(await pill.getAttribute('aria-label'), 'unread: 3')
    assert.equal(await pill.getAttribute('title'), 'unread: 3 · click: next · shift-click: previous')
    assert.equal(await page.locator('#wp-bar [data-pill]:not([hidden])').count(), 1, 'one pill for the kind')
    assert.equal(await page.locator('#wp-corner [data-pill]').count(), 0, 'none in the top corner')

    // at the bottom right, before ☰
    const at = await page.evaluate(() => {
      const r = document.querySelector('#wp-bar [data-pill=unread]')!.getBoundingClientRect()
      return {
        bottom: innerHeight - r.bottom,
        right: innerWidth - r.right,
        menu: document.querySelector('#wp-bar .wp-bar-menu')!.getBoundingClientRect().left,
        r: r.right,
      }
    })
    assert.ok(at.bottom < 40, `at the bottom (${at.bottom}px from it)`)
    assert.ok(at.right < 80 && at.r < at.menu, `at the right, before ☰ (${at.right}px from it)`)

    const meta = async () => (await pill.locator('.wp-bar-pill-count').textContent())!.trim()
    const landed = async (name: string) => {
      await until(`at ${name}`, () =>
        page.evaluate(n => {
          const top = document.querySelector(`[data-chat=${n}] .wp-chat-message`)!.getBoundingClientRect().top
          return top > 0 && top < innerHeight / 2
        }, name),
      )
    }
    await pill.click()
    await landed('one')
    assert.equal(await meta(), '1/3')
    assert.equal(await pill.getAttribute('aria-label'), 'unread: 3, at 1')
    await pill.click()
    await landed('two')
    assert.equal(await meta(), '2/3')
    await pill.click({ modifiers: ['Shift'] })
    await landed('one')
    assert.equal(await meta(), '1/3', 'shift-click: the one before')
    await pill.click({ modifiers: ['Shift'] })
    await landed('three')
    assert.equal(await meta(), '3/3', 'round from the first to the last')
    await pill.click()
    await landed('one')
    assert.equal(await meta(), '1/3', 'and from the last to the first')

    // scrolled away: it no longer says where the reader is
    await page.mouse.wheel(0, 1500)
    await until('not at one any more', async () => (await meta()) === '3' || null)
    assert.deepEqual(errors, [])
  },
)
