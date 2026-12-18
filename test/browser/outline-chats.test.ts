// ☰'s filter All · Forms · Chats · Needs You · Dangling: Forms keeps the questions, Chats the chats
// and the comments (a comment a line of its own, with its own icon), with two toggles above them
// that hide either kind; Dangling, there only while something is no longer on the page, lists a chat
// whose block is gone and a comment whose passage is gone, neither of which shows on the page. What
// waits for the reader has its icon in the accent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`

const filler = (n: number) => 'A paragraph of the page, as you read it.\n\n'.repeat(n)
const FORM = ':::form{name=pick}\n**Which one?**\n\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n'
const PAGE = (withOld: boolean) =>
  `# Contents\n\n## Plan\n\n${filler(1)}${FORM}${filler(1)}` +
  `## Talk\n\nThe passage to comment on.\n\n${withOld ? 'The passage that will go.\n\n' : ''}::chat{name=notes}\n\n` +
  `${withOld ? '::chat{name=old}\n\n' : ''}## End\n\n${filler(4)}`

const comment = (proj: Project, quote: string, before: string, after: string) =>
  proj.cli(
    'append',
    '--page',
    'c',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote, before, after, block: 4, text: `about ${quote}` }),
  )
const say = (proj: Project, chat: string, text: string) =>
  proj.cli('append', '--page', 'c', '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))

/** The lines of ☰ as they read: a heading by its number and text, a line by its kind, title and marks. */
const lines = (page: Page) =>
  page.$$eval('#wp-outline .wp-outline-line', els =>
    els.map(el => {
      const line = el as HTMLElement
      const title = el.querySelector('.wp-outline-title')!.textContent!.trim()
      if (line.dataset.kind === 'heading') return `${el.querySelector('.wp-outline-no')!.textContent} ${title}`
      const kind = line.dataset.kind === 'chat' && line.hasAttribute('data-comment') ? 'comment' : line.dataset.kind
      return `  ${kind} ${title}${line.hasAttribute('data-dangling') ? ' (gone)' : ''}`
    }),
  )
const options = (page: Page) =>
  page.$$eval('#wp-outline .wp-outline-filter button', els =>
    els.filter(b => (b as HTMLElement).checkVisibility()).map(b => b.textContent!.trim()),
  )
const open = async (page: Page) => {
  await page.click('#wp-bar .wp-bar-menu')
  await page.locator('#wp-outline:popover-open').waitFor()
}
const show = (page: Page, which: string) =>
  page.locator(`#wp-outline .wp-outline-filter [data-filter=${which}]`).click()

async function setUp(t: { after(fn: () => Promise<void>): void }) {
  const proj = await project({ config: CONFIG, pages: { c: PAGE(true) } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
  await page.setViewportSize({ width: 1000, height: 800 })
  say(proj, 'notes', 'A note.')
  say(proj, 'old', 'Said in the chat that goes.')
  comment(proj, 'passage to comment', 'Talk\nThe ', ' on.')
  comment(proj, 'passage that will go', 'comment on.\nThe ', '.')
  await page.goto(proj.url('c'))
  await until('two badges', async () => (await page.locator('.wp-comment-badge').count()) === 2 || null)
  return { proj, page, errors }
}

test(
  'five options in order; Forms and Chats split, a comment in Chats; its toggles hide a kind',
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    await open(page)
    // nothing dangles yet: four options
    await becomes(() => options(page), ['All', 'Forms', 'Chats', 'Needs You'])
    await show(page, 'all')
    await becomes(
      () => lines(page),
      [
        '1 Plan',
        '  form Which one?',
        '2 Talk',
        '  comment “passage to comment”',
        '  comment “passage that will go”',
        '  chat notes',
        '  chat old',
        '3 End',
        '  chat Questions or remarks about this page',
      ],
    )
    await show(page, 'forms')
    await becomes(() => lines(page), ['1 Plan', '  form Which one?'])
    await becomes(() => page.locator('#wp-outline .wp-outline-kinds').isVisible(), false, 'no toggles but under Chats')

    await show(page, 'chats')
    await becomes(
      () => lines(page),
      [
        '2 Talk',
        '  comment “passage to comment”',
        '  comment “passage that will go”',
        '  chat notes',
        '  chat old',
        '  chat Questions or remarks about this page',
      ],
    )
    // the toggles, centred above the lines, both on
    const toggles = page.locator('#wp-outline .wp-outline-kinds')
    await becomes(() => toggles.isVisible(), true)
    await becomes(() => toggles.locator('[aria-pressed=true]').count(), 2)
    const centred = await page.evaluate(() => {
      const p = document.getElementById('wp-outline')!.getBoundingClientRect()
      const g = document.querySelector('.wp-outline-kinds [data-kind=chats]')!.getBoundingClientRect()
      const h = document.querySelector('.wp-outline-kinds [data-kind=comments]')!.getBoundingClientRect()
      return Math.abs((g.left + h.right) / 2 - (p.left + p.right) / 2)
    })
    assert.ok(centred < 2, `centred (${centred}px off)`)
    await toggles.locator('[data-kind=comments]').click()
    await becomes(
      () => lines(page),
      ['2 Talk', '  chat notes', '  chat old', '  chat Questions or remarks about this page'],
    )
    await becomes(() => toggles.locator('[data-kind=comments]').getAttribute('aria-pressed'), 'false')
    await toggles.locator('[data-kind=chats]').click()
    await becomes(() => lines(page), [])
    await toggles.locator('[data-kind=comments]').click()
    await becomes(() => lines(page), ['2 Talk', '  comment “passage to comment”', '  comment “passage that will go”'])
    // remembered, as the filter is
    await page.keyboard.press('Escape')
    await page.reload()
    await until('two badges', async () => (await page.locator('.wp-comment-badge').count()) === 2 || null)
    await open(page)
    await becomes(page.locator('#wp-outline .wp-outline-filter [aria-pressed=true]'), 'Chats')
    await becomes(() => toggles.locator('[data-kind=chats]').getAttribute('aria-pressed'), 'false')
    void proj
    assert.deepEqual(errors, [])
  },
)

test(
  'Dangling: a chat whose block is gone and a comment whose passage is gone, listed only there',
  { timeout: 60000 },
  async t => {
    const { proj, page, errors } = await setUp(t)
    // the chat's block and the passage leave the page
    proj.page('c', PAGE(false))
    await until('one badge left', async () => (await page.locator('.wp-comment-badge').count()) === 1 || null)
    // neither shows on the page: the place after the content hidden, no badge for the gone passage
    await becomes(() => page.locator('[data-wp-frame="gone"]').isVisible(), false, 'the place after the content hidden')
    await becomes(
      () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('.wp-comment-badge')].map(b => b.dataset.detached ?? 'on'),
        ),
      ['on'],
      'the gone passage has no badge on the page',
    )
    await open(page)
    await becomes(() => options(page), ['All', 'Forms', 'Chats', 'Needs You', 'Dangling'])
    await show(page, 'all')
    await becomes(
      () => lines(page),
      [
        '1 Plan',
        '  form Which one?',
        '2 Talk',
        '  comment “passage to comment”',
        '  chat notes',
        '3 End',
        '  chat Questions or remarks about this page',
      ],
    )
    await show(page, 'dangling')
    await becomes(() => lines(page), ['  chat old (gone)', '  comment “passage that will go” (gone)'])
    // its icon the ordinary one, not dashed
    await becomes(
      () =>
        page.evaluate(
          () =>
            [...document.querySelectorAll('#wp-outline .wp-outline-line[data-dangling] .wp-outline-icon path')].map(
              p => getComputedStyle(p).strokeDasharray,
            )[0],
        ),
      'none',
    )
    // not under Needs You, and what is unread in the gone chat or the gone comment counts nowhere: the bar's pill has the one on the page
    await show(page, 'needs')
    await becomes(() => lines(page), ['1 Plan', '  form Which one?', '2 Talk', '  chat notes'])
    await becomes(() => page.locator('#wp-bar [data-pill=unread]').getAttribute('aria-label'), 'unread: 1')
    await show(page, 'dangling')

    // the comment's line goes to it: its thread open, its quote shown in the place after the content
    await page.locator('#wp-outline .wp-outline-line[data-comment][data-dangling] .wp-outline-title').click()
    await page.locator('.wp-thread:not(.wp-comment-new):not([hidden])').waitFor()
    await becomes(() => page.locator('[data-wp-frame="gone"]').isVisible(), true, 'its place shows')
    await becomes(
      () =>
        page.locator('.wp-thread:not(.wp-comment-new) .wp-thread-part:not([hidden]) .wp-thread-quote').textContent(),
      'passage that will go',
    )
    // folded by the reader: hidden again
    await page.keyboard.press('Escape')
    await page.locator('[data-wp-frame="gone"] > summary').click()
    await becomes(() => page.locator('[data-wp-frame="gone"]').isVisible(), false, 'folded: hidden again')

    // the chat's line: the chat, in its place
    await open(page)
    await becomes(page.locator('#wp-outline .wp-outline-filter [aria-pressed=true]'), 'Dangling')
    await page.locator('#wp-outline .wp-outline-line[data-chat=old] .wp-outline-title').click()
    await becomes(() => page.locator('.wp-chat-gone[data-chat-gone=old] .wp-chat-window').isVisible(), true)

    // nothing dangles any more: Dangling goes, and a kept Dangling shows Needs You
    proj.page('c', PAGE(true))
    await until('the passage back', () =>
      page.evaluate(
        () => document.querySelector('#wp-main')!.textContent!.includes('The passage that will go') || null,
      ),
    )
    await open(page)
    await becomes(() => options(page), ['All', 'Forms', 'Chats', 'Needs You'])
    await becomes(page.locator('#wp-outline .wp-outline-filter [aria-pressed=true]'), 'Needs You')
    assert.deepEqual(errors, [])
  },
)

test('what waits has its icon in the accent, the rest muted; Needs You has a dot', { timeout: 60000 }, async t => {
  const { page, errors } = await setUp(t)
  await open(page)
  await show(page, 'all')
  const colours = () =>
    page.evaluate(() => {
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
      const probe = document.createElement('span')
      probe.style.color = accent
      document.body.append(probe)
      const blue = getComputedStyle(probe).color
      probe.remove()
      const of = (sel: string) => getComputedStyle(document.querySelector(`#wp-outline ${sel}`)!).color === blue
      return {
        form: of('.wp-outline-line[data-form=pick] > .wp-outline-open'),
        notes: of('.wp-outline-line[data-chat=notes] > .wp-outline-icon'),
        page: of('.wp-outline-line[data-chat=page] > .wp-outline-icon'),
        comment: of('.wp-outline-line[data-comment] > .wp-outline-icon'),
      }
    })
  // an open question waits; the notes' message is unread; a comment the reader wrote waits for none
  await becomes(colours, { form: true, notes: true, page: false, comment: false })
  await becomes(() => page.locator('#wp-outline .wp-count-pill').count(), 0, 'no count')
  await becomes(() => page.locator('#wp-outline [data-filter=needs] .wp-outline-dot').isVisible(), true)
  // a comment's own icon: the bubble with two lines
  await becomes(
    () => page.locator('#wp-outline .wp-outline-line[data-comment]').first().locator('.wp-outline-icon path').count(),
    2,
  )
  await becomes(() => page.locator('#wp-outline .wp-outline-line[data-chat=notes] .wp-outline-icon path').count(), 1)
  assert.deepEqual(errors, [])
})
