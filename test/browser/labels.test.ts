// Labels on the overview: a page's frontmatter `labels` as chips on its card, coloured by their
// names and readable in both themes; a column per label behind the switch (a page with two in both,
// those without one in their own column); the filter (Labels ▾ beside the search, the label on a
// token in the search) narrowing every view to one label; the view and the label in the address, and
// live as a page's labels change.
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
    await becomes(() => tab.locator('.wp-board-switch button').allTextContents(), ['State', 'Label'])
    // Labels ▾ lists the labels in use, most pages first
    await becomes(() => tab.locator('.wp-label-menu button').allTextContents(), ['design', 'chat', 'done'])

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
    await tab.click('button[data-wp-board=label]')
    await becomes(() => tab.getAttribute('button[data-wp-board=label]', 'aria-pressed'), 'true')
    await becomes(() => new URL(tab.url()).search, '?columns=label')
    await becomes(labelColumns, [
      ['design', ['Pages on a wide screen', 'The chat’s height']],
      ['chat', ['The chat’s height']],
      ['done', ['Flex layout']],
      ['Without a label', ['No labels here']],
    ])
    await becomes(() => tab.locator('.wp-board[data-board=state]').isVisible(), false)

    // the filter: one label pressed, only its pages, in this view and the others; columns left empty go
    await tab.click('.wp-label-menu-button')
    await tab.click('button[data-wp-filter=chat]')
    await becomes(() => tab.getAttribute('button[data-wp-filter=chat]', 'aria-pressed'), 'true')
    await becomes(() => tab.locator('.wp-board-token').allTextContents(), ['label:chat×'])
    await becomes(() => new URL(tab.url()).search, '?columns=label&label=chat')
    await becomes(labelColumns, [
      ['design', ['The chat’s height']],
      ['chat', ['The chat’s height']],
    ])
    const stateCards = () =>
      tab.$$eval('.wp-board[data-board=state] .wp-board-card', cards =>
        cards.filter(c => (c as HTMLElement).offsetParent !== null).map(c => c.querySelector('.wp-board-title')!.textContent),
      )
    await tab.click('button[data-wp-board=state]')
    await becomes(stateCards, ['The chat’s height'])
    // pressed again: all of them
    await tab.click('.wp-label-menu-button')
    await tab.click('button[data-wp-filter=chat]')
    await becomes(() => tab.getAttribute('button[data-wp-filter=chat]', 'aria-pressed'), 'false')
    await becomes(() => new URL(tab.url()).search, '')
    await becomes(async () => (await stateCards()).length, 4)

    // a label on a card: only its pages, and the card's page not opened
    await tab.locator('.wp-board[data-board=state] .wp-board-card', { hasText: 'The chat’s height' }).locator('.wp-label[data-wp-label=chat]').click()
    await becomes(() => tab.locator('.wp-board-token').allTextContents(), ['label:chat×'])
    await becomes(() => new URL(tab.url()).search, '?label=chat')
    await becomes(stateCards, ['The chat’s height'])
    await tab.click('button[data-wp-unfilter]')
    await becomes(async () => (await stateCards()).length, 4)

    // a link or a reload shows what the address says
    await tab.goto(proj.url('?columns=label&label=done'))
    await becomes(labelColumns, [['done', ['Flex layout']]])
    await becomes(() => tab.getAttribute('button[data-wp-filter=done]', 'aria-pressed'), 'true')

    // live: a page's labels changed in its file change its chips, its columns and the filter
    proj.page('plain', '---\nlabels: [review]\n---\n# No labels here\n')
    await becomes(() => tab.locator('.wp-label-menu button').allTextContents(), ['design', 'chat', 'done', 'review'])
    await becomes(() => tab.getAttribute('button[data-wp-filter=done]', 'aria-pressed'), 'true', 'the filter kept')
    await becomes(() => tab.locator('.wp-board-token').allTextContents(), ['label:done×'], 'its token kept')
    await tab.click('.wp-label-menu-button')
    await tab.click('button[data-wp-filter=done]')
    await becomes(labelColumns, [
      ['design', ['Pages on a wide screen', 'The chat’s height']],
      ['chat', ['The chat’s height']],
      ['done', ['Flex layout']],
      ['review', ['No labels here']],
    ])

    // every chip reads at 4.5:1 or more, in the light theme and the dark: those on the cards, and a
    // label's token in the search
    await tab.click('button[data-wp-filter=review]')
    await becomes(() => tab.locator('.wp-board-token').allTextContents(), ['label:review×'])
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
  await becomes(() => tab.locator('.wp-board-switch').count(), 0)
  await becomes(() => tab.locator('.wp-label-menu-button, .wp-label-menu').count(), 0)
  await becomes(() => tab.locator('.wp-board[data-board=label]').count(), 0)
})
