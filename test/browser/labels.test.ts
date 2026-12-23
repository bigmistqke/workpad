// Labels on the overview: a page's frontmatter `labels` as chips on its card, coloured by their
// names and readable in both themes; a column per label behind the layout's select (a page with two in both,
// those without one in their own column); the filter (Labels ▾ beside the search, the same menu as
// Entries ▾: any set of labels, All, None, "only") narrowing every view to the pages with a label
// picked, the button saying what is; the view and the labels in the address and kept in the
// browser, and live as a page's labels change.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project } from './project.ts'

const PAGES = {
  'chat-height': '---\nlabels: [design, chat]\n---\n# The chat’s height\n',
  wide: '---\nlabels: [design]\n---\n# Pages on a wide screen\n',
  flex: '---\nlabels: done\n---\n# Flex layout\n',
  plain: '# No labels here\n',
}

/** WCAG's contrast ratio of two colours as the browser resolves them, through a canvas to sRGB. */
const contrasts = (tab: Page) =>
  tab.$$eval('#wp-main .wp-label', chips => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const lum = (css: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map(v => v! / 255)
        .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    return chips.map(el => {
      const s = getComputedStyle(el)
      const [hi, lo] = [lum(s.color), lum(s.backgroundColor)].sort((a, b) => b - a)
      return { text: el.textContent, ratio: (hi! + 0.05) / (lo! + 0.05) }
    })
  })

test(
  'labels: chips coloured by name, a column per label, the filter; in the address and live',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: PAGES })
    const { browser: b, page: tab, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await tab.setViewportSize({ width: 1400, height: 800 })
    await tab.goto(proj.url(''))

    // a chip per label on each card, in the order written
    const chipsOf = (title: string) =>
      tab
        .locator('.wp-board[data-board=state] .wp-board-card', { hasText: title })
        .locator('.wp-label')
        .allTextContents()
    await becomes(() => chipsOf('The chat’s height'), ['design', 'chat'])
    await becomes(() => chipsOf('Flex layout'), ['done'])
    await becomes(() => chipsOf('No labels here'), [])

    // the same word the same colour on every card, another word another
    const fill = (title: string, label: string) =>
      tab
        .locator('.wp-board[data-board=state] .wp-board-card', { hasText: title })
        .locator(`.wp-label[data-wp-label="${label}"]`)
        .evaluate(el => getComputedStyle(el).backgroundColor)
    await becomes(
      () => fill('The chat’s height', 'design'),
      () => fill('Pages on a wide screen', 'design'),
    )
    await becomes(async () => (await fill('The chat’s height', 'design')) !== (await fill('The chat’s height', 'chat')), true)

    // one project: no view by project, but one by label, since labels are in use
    await becomes(() => tab.locator('select.wp-board-view option').allTextContents(), ['State', 'Label'])
    // Labels ▾ lists the labels in use, most pages first, each with its count of pages; the button says all
    const rows = () => tab.locator('.wp-filter-menu[data-wp-filter=labels] .wp-filter-row .wp-label').allTextContents()
    const counts = () => tab.locator('.wp-filter-menu[data-wp-filter=labels] .wp-filter-count').allTextContents()
    const said = () => tab.locator('.wp-filter-button[data-wp-filter=labels]').textContent()
    const boxes = () =>
      tab.$$eval('.wp-filter-menu[data-wp-filter=labels] input[type=checkbox]', bs => bs.map(x => `${(x as HTMLInputElement).value}:${(x as HTMLInputElement).checked}`))
    const kept = () => tab.evaluate(() => localStorage.getItem('wp-overview-labels'))
    const box = (l: string) => tab.locator('.wp-filter-menu[data-wp-filter=labels] .wp-filter-row', { hasText: l }).locator('input')
    await becomes(rows, ['design', 'chat', 'done'])
    await becomes(counts, ['2 pads', '1 pad', '1 pad', '1 pad'])
    await becomes(said, 'Labels: all ▾')
    // a label's chip in the menu its hue, as on the cards
    await becomes(
      () => tab.locator('.wp-filter-menu[data-wp-filter=labels] .wp-filter-row .wp-label', { hasText: 'design' }).evaluate(el => getComputedStyle(el).getPropertyValue('--wp-label-hue')),
      () => tab.locator('.wp-board[data-board=state] .wp-label[data-wp-label=design]').first().evaluate(el => getComputedStyle(el).getPropertyValue('--wp-label-hue')),
    )

    // by label: a column each, a page with two labels in both, those without one last
    const labelColumns = () =>
      tab.$$eval('.wp-board[data-board=label] > .wp-board-column', cols =>
        cols
          .filter(c => (c as HTMLElement).offsetParent !== null)
          .map(c => [
            c.querySelector('.wp-window-title')?.textContent?.trim(),
            [...c.querySelectorAll<HTMLElement>('.wp-board-card')]
              .filter(card => card.offsetParent !== null)
              .map(card => card.querySelector('.wp-board-title')!.textContent),
          ]),
      )
    await becomes(labelColumns, [])
    await tab.selectOption('select.wp-board-view', 'label')
    await becomes(() => tab.inputValue('select.wp-board-view'), 'label')
    await becomes(() => new URL(tab.url()).search, '?columns=label')
    await becomes(labelColumns, [
      ['design', ['Pages on a wide screen', 'The chat’s height']],
      ['chat', ['The chat’s height']],
      ['done', ['Flex layout']],
      ['No label', ['No labels here']],
    ])
    await becomes(() => tab.locator('.wp-board[data-board=state]').isVisible(), false)

    // the filter: "only" on chat, only its pages, in this view and the others; columns left empty go
    await tab.click('.wp-filter-button[data-wp-filter=labels]')
    await becomes(() => tab.locator('.wp-filter-menu[data-wp-filter=labels]').isVisible(), true)
    // under its button, by anchor positioning, as Entries ▾'s
    const [button, menu] = await Promise.all([
      tab.locator('.wp-filter-button[data-wp-filter=labels]').boundingBox(),
      tab.locator('.wp-filter-menu[data-wp-filter=labels]').boundingBox(),
    ])
    assert.ok(menu!.y >= button!.y + button!.height && menu!.y < button!.y + button!.height + 12, `under the button: ${JSON.stringify({ button, menu })}`)
    assert.ok(Math.abs(menu!.x - button!.x) < 1, `its left edge at the button's: ${JSON.stringify({ button, menu })}`)
    const row = (l: string) => tab.locator('.wp-filter-menu[data-wp-filter=labels] .wp-filter-row', { hasText: l })
    await row('chat').hover()
    await row('chat').locator('.wp-filter-only').click()
    await becomes(boxes, ['design:false', 'chat:true', 'done:false', '(none):false'])
    await becomes(said, 'Labels: chat ▾')
    await becomes(() => new URL(tab.url()).search, '?columns=label&labels=chat')
    await becomes(kept, '["chat"]')
    // no token in the search: the button says the filter
    await becomes(() => tab.locator('.wp-board-token').count(), 0)
    await becomes(labelColumns, [
      ['design', ['The chat’s height']],
      ['chat', ['The chat’s height']],
    ])
    // another label ticked as well: a page with any of them, those without a label still not
    await box('done').click()
    await becomes(said, 'Labels: chat, done ▾')
    await becomes(() => new URL(tab.url()).searchParams.get('labels'), 'chat,done')
    await becomes(labelColumns, [
      ['design', ['The chat’s height']],
      ['chat', ['The chat’s height']],
      ['done', ['Flex layout']],
    ])
    const stateCards = () =>
      tab.$$eval('.wp-board[data-board=state] .wp-board-card', cards =>
        cards.filter(c => (c as HTMLElement).offsetParent !== null).map(c => c.querySelector('.wp-board-title')!.textContent),
      )
    await tab.keyboard.press('Escape')
    await tab.selectOption('select.wp-board-view', 'state')
    await becomes(async () => (await stateCards()).toSorted(), ['Flex layout', 'The chat’s height'])
    // None: nothing; All: every page, those without a label too, the address bare, nothing kept
    await tab.click('.wp-filter-button[data-wp-filter=labels]')
    await tab.click('.wp-filter-menu[data-wp-filter=labels] button[data-wp-pick=none]')
    await becomes(said, 'Labels: none ▾')
    await becomes(stateCards, [])
    assert.equal(new URL(tab.url()).searchParams.get('labels'), '')
    await tab.click('.wp-filter-menu[data-wp-filter=labels] button[data-wp-pick=all]')
    await becomes(said, 'Labels: all ▾')
    await becomes(async () => (await stateCards()).length, 4)
    await becomes(() => new URL(tab.url()).search, '')
    await becomes(kept, null)
    await tab.keyboard.press('Escape')

    // a label on a card: that label alone, as its "only", and the card's page not opened
    await tab.locator('.wp-board[data-board=state] .wp-board-card', { hasText: 'The chat’s height' }).locator('.wp-label[data-wp-label=chat]').click()
    await becomes(said, 'Labels: chat ▾')
    await becomes(() => new URL(tab.url()).search, '?labels=chat')
    await becomes(stateCards, ['The chat’s height'])

    // kept for the next visit: the bare address opens as it was left; an address that names labels wins, and doesn't replace it
    await tab.goto(proj.url(''))
    await becomes(stateCards, ['The chat’s height'])
    await becomes(() => new URL(tab.url()).search, '?labels=chat')
    await tab.goto(proj.url('?columns=label&labels=done'))
    await becomes(labelColumns, [['done', ['Flex layout']]])
    await becomes(boxes, ['design:false', 'chat:false', 'done:true', '(none):false'])
    await becomes(said, 'Labels: done ▾')
    await becomes(kept, '["chat"]')

    // live: a page's labels changed in its file change its chips, its columns and the filter
    proj.page('plain', '---\nlabels: [review]\n---\n# No labels here\n')
    await becomes(rows, ['design', 'chat', 'done', 'review'])
    await becomes(boxes, ['design:false', 'chat:false', 'done:true', 'review:false', '(none):false'], 'the filter kept')
    await becomes(said, 'Labels: done ▾')
    await tab.click('.wp-filter-button[data-wp-filter=labels]')
    await tab.click('.wp-filter-menu[data-wp-filter=labels] button[data-wp-pick=all]')
    await becomes(labelColumns, [
      ['design', ['Pages on a wide screen', 'The chat’s height']],
      ['chat', ['The chat’s height']],
      ['done', ['Flex layout']],
      ['review', ['No labels here']],
    ])

    // every chip reads at 4.5:1 or more, in the light theme and the dark: those on the cards, and
    // those in Labels ▾
    for (const scheme of ['light', 'dark'] as const) {
      await tab.emulateMedia({ colorScheme: scheme })
      await becomes(async () => (await contrasts(tab)).length >= 6, true, `${scheme}: the chips measured`)
      await becomes(
        async () => (await contrasts(tab)).filter(r => r.ratio < 4.5).map(r => `${r.text}: ${r.ratio.toFixed(2)}:1`),
        [],
        `${scheme}: every chip at 4.5:1 or more`,
      )
    }
    assert.deepEqual(errors, [])
  },
)

test('labels: a board without any has no view by label and no Labels ▾', { timeout: 30000 }, async t => {
  const proj = await project({ pages: { plain: '# Plain\n', other: '# Other\n' } })
  const { browser: b, page: tab } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await tab.goto(proj.url(''))
  await becomes(() => tab.locator('.wp-board-card').count(), 2)
  await becomes(() => tab.locator('select.wp-board-view').count(), 0)
  await becomes(() => tab.locator('.wp-filter-button[data-wp-filter=labels], .wp-filter-menu[data-wp-filter=labels]').count(), 0)
  await becomes(() => tab.locator('.wp-board[data-board=label]').count(), 0)
})

test('labels: No label is a row of its own, so one label in use can be seen alone', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { tagged: '---\nlabels: [job]\n---\n# Tagged\n', bare: '# Bare\n', other: '# Other\n' } })
  const { browser: b, page: tab } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await tab.setViewportSize({ width: 1400, height: 800 })
  await tab.goto(proj.url(''))
  const menu = '.wp-filter-menu[data-wp-filter=labels]'
  const said = () => tab.locator('.wp-filter-button[data-wp-filter=labels]').textContent()
  const cards = () =>
    tab.$$eval('.wp-board[data-board=state] .wp-board-card', cs =>
      cs.filter(c => (c as HTMLElement).offsetParent !== null).map(c => c.querySelector('.wp-board-title')!.textContent).sort(),
    )
  const row = (l: string) => tab.locator(`${menu} .wp-filter-row`, { hasText: l })
  const open = async () => {
    await tab.click('.wp-filter-button[data-wp-filter=labels]')
    await becomes(() => tab.locator(menu).isVisible(), true)
  }
  const search = () => new URL(tab.url()).search

  // all: every pad; the row last, plain text with no chip, counting the pads without a label
  await becomes(cards, ['Bare', 'Other', 'Tagged'])
  await becomes(said, 'Labels: all ▾')
  await becomes(() => tab.locator(`${menu} .wp-filter-row`).last().locator('.wp-filter-plain, .wp-filter-count').allTextContents(), ['No label', '2 pads'])
  await becomes(() => tab.locator(`${menu} .wp-filter-row`).last().locator('.wp-label').count(), 0)

  // job alone: only the pad with it
  await open()
  await row('job').hover()
  await row('job').locator('.wp-filter-only').click()
  await becomes(said, 'Labels: job ▾')
  await becomes(cards, ['Tagged'])
  await becomes(search, '?labels=job')

  // No label alone: the pads without one, said and written with the reserved name
  await row('No label').hover()
  await row('No label').locator('.wp-filter-only').click()
  await becomes(said, 'Labels: no label ▾')
  await becomes(cards, ['Bare', 'Other'])
  await becomes(search, '?labels=(none)')

  // both: everything, and the button names both
  await row('job').locator('input').click()
  await becomes(said, 'Labels: all ▾')
  await becomes(cards, ['Bare', 'Other', 'Tagged'])
  await becomes(search, '')
  await row('job').locator('input').click()
  await becomes(said, 'Labels: no label ▾')
  await tab.click(`${menu} button[data-wp-pick=none]`)
  await becomes(cards, [])
  await tab.click(`${menu} button[data-wp-pick=all]`)
  await becomes(cards, ['Bare', 'Other', 'Tagged'])
  await becomes(search, '')

  // the address round-trips: the name read back ticks only that row; with job too, the button names both
  await tab.goto(proj.url('?labels=(none)'))
  await becomes(cards, ['Bare', 'Other'])
  await becomes(() => tab.$$eval(`${menu} input`, bs => bs.map(x => `${(x as HTMLInputElement).value}:${(x as HTMLInputElement).checked}`)), ['job:false', '(none):true'])
  await tab.goto(proj.url('?labels=job,(none)'))
  await becomes(cards, ['Bare', 'Other', 'Tagged'])
  await tab.goto(proj.url('?labels=job'))
  await becomes(cards, ['Tagged'])

  // by label: the column of pads without one is named the same
  await tab.goto(proj.url('?columns=label'))
  await becomes(
    () => tab.$$eval('.wp-board[data-board=label] > .wp-board-column .wp-window-title', ts => ts.map(x => x.textContent?.trim())),
    ['job', 'No label'],
  )
})
