// Code in a chat message keeps its lines whole and scrolls sideways, as on a page; a fence that says
// {wrap} wraps them. A block that scrolls stays inside the chat and its form, and the text after it
// starts below it (WebKit drew the scrollbar of such a block over the next line).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'
import type { Page } from 'playwright'

const PAGE = `# Code in a chat\n\n:::form{name=q}\n:button[Go]\n:::\n`
const long =
  'return { body: drawer(state, await term.screens(state.sessions), client, and, a, good, deal, more, than, fits) }'
const message = (fence: string) =>
  [
    'Before:',
    '',
    fence,
    '   setup(ctx) {',
    `-    ${long}`,
    `+    ${long.replace('client, ', '')}`,
    '````',
    '',
    'After the block.',
  ].join('\n')

/** The first code block in a chat message: whether it scrolls, how far the chat reaches past its form, and over the text after it. */
async function chatBlock(page: Page) {
  await until('the message', () =>
    page
      .locator('.wp-chat-bubble pre')
      .count()
      .then(n => n > 0 || null),
  )
  return page.evaluate(() => {
    const pre = document.querySelector<HTMLElement>('.wp-chat-bubble pre')!
    // the code inside the block scrolls (code/style.css), never the block itself
    const code = pre.querySelector('code')!
    return {
      scrolls: code.scrollWidth > code.clientWidth,
      blockOverflows: pre.scrollWidth > pre.clientWidth || pre.scrollHeight > pre.clientHeight,
      verticalBar: code.offsetWidth - code.clientWidth,
      chatPastForm: Math.round(
        pre.closest('.wp-chat')!.getBoundingClientRect().right - pre.closest('form')!.getBoundingClientRect().right,
      ),
      overlap: Math.round(pre.getBoundingClientRect().bottom - pre.nextElementSibling!.getBoundingClientRect().top),
    }
  })
}

test(
  'a code block in a chat message keeps its lines whole and scrolls, inside its form, above the text after it',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { c: PAGE } })
    const { browser: b, page } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 900 })
    proj.cli(
      'append',
      '--pad',
      'c',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'q', text: message('````diff') }),
    )
    await page.goto(proj.url('c'))
    // read until laid out: the message is drawn before its code's stylesheet has it scroll
    await becomes(
      async () => {
        const got = await chatBlock(page)
        return {
          scrolls: got.scrolls,
          blockOverflows: got.blockOverflows,
          verticalBar: got.verticalBar,
          insideForm: got.chatPastForm <= 0,
          below: got.overlap <= 0,
        }
      },
      { scrolls: true, blockOverflows: false, verticalBar: 0, insideForm: true, below: true },
      'its lines whole: the code scrolls, not the block, with no vertical bar, inside its form, the text after it below',
    )
  },
)

test(
  'a fence that says {wrap} wraps its long lines, a diff too, in a chat message and on a page',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: { c: PAGE, p: `# Page\n\n\`\`\`ts {wrap}\nconst x = ${JSON.stringify(long)}\n\`\`\`\n\nAfter.\n` },
    })
    const { browser: b, page } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 900 })
    proj.cli(
      'append',
      '--pad',
      'c',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'q', text: message('````diff {wrap}') }),
    )
    await page.goto(proj.url('c'))
    await becomes(
      async () => {
        const got = await chatBlock(page)
        return { scrolls: got.scrolls, insideForm: got.chatPastForm <= 0 }
      },
      { scrolls: false, insideForm: true },
      'in a chat: wrapped, inside its form',
    )
    await page.goto(proj.url('p'))
    await becomes(
      () => page.evaluate(() => {
        const code = document.querySelector<HTMLElement>('#wp-main pre code')!
        return code.scrollWidth > code.clientWidth
      }),
      false,
      'on a page: wrapped',
    )
  },
)

test('a table in a chat message keeps its words whole and its spacing', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { c: PAGE } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 700, height: 900 })
  const table = [
    'Today plugins place things by hand:',
    '',
    '| plugin | where | how |',
    '| --- | --- | --- |',
    '| terminal | a drawer at the bottom | its own `<aside id=wp-terminal>`, found again with `getElementById` |',
    '| comments | buttons and a layer over the page | appended to `<body>` |',
  ].join('\n')
  proj.cli('append', '--pad', 'c', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'q', text: table }))
  await page.goto(proj.url('c'))
  await until('the table', () =>
    page
      .locator('.wp-chat-bubble table')
      .count()
      .then(n => n > 0 || null),
  )
  const layout = () => page.evaluate(() => {
    const t = document.querySelector('.wp-chat-bubble table') as HTMLTableElement
    // how many lines each first-column word takes: one, unless it was broken inside
    const lines = [...t.rows].map(r => {
      const range = document.createRange()
      range.selectNodeContents(r.cells[0]!)
      return new Set([...range.getClientRects()].map(x => Math.round(x.top))).size
    })
    return {
      lines,
      gap: Math.round(t.getBoundingClientRect().top - t.previousElementSibling!.getBoundingClientRect().bottom),
    }
  })
  // read until laid out: the table is drawn before the chat's stylesheet spaces it
  await becomes(
    async () => {
      const got = await layout()
      return { lines: got.lines, likeAParagraph: got.gap < 20 }
    },
    { lines: [1, 1, 1], likeAParagraph: true },
    'plugin, terminal, comments: each on one line; the table sits as a paragraph would',
  )
})

test(
  'a code block in a chat of its own (no form) scrolls inside the chat, its scrollbar inside the block',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { c: '# A chat\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 700, height: 900 })
    proj.cli(
      'append',
      '--pad',
      'c',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: message('````ts') }),
    )
    await page.goto(proj.url('c'))
    await until('the message', () =>
      page
        .locator('.wp-chat-bubble pre')
        .count()
        .then(n => n > 0 || null),
    )
    const layout = () => page.evaluate(() => {
      const pre = document.querySelector<HTMLElement>('.wp-chat-bubble pre')!
      const code = pre.querySelector('code')!
      return {
        scrolls: code.scrollWidth > code.clientWidth,
        pastChat: Math.round(
          pre.closest('.wp-chat-bubble')!.getBoundingClientRect().right -
            pre.closest('.wp-chat-block')!.getBoundingClientRect().right,
        ),
        // the scroller ends inside the block's background, above its bottom padding
        barInside: Math.round(pre.getBoundingClientRect().bottom - code.getBoundingClientRect().bottom),
      }
    })
    // read until laid out, as above
    await becomes(
      async () => {
        const got = await layout()
        return { scrolls: got.scrolls, insideChat: got.pastChat <= 0, barInside: got.barInside >= 0 }
      },
      { scrolls: true, insideChat: true, barInside: true },
      'the code scrolls, the message inside its chat, the scrollbar inside the block',
    )
  },
)

test(
  'in a chat message a code block is measured: one that scrolls is marked so, one that fits not, both their full height',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { c: '# A chat\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 700, height: 900 })
    const text = [
      'Short:',
      '',
      '```ts',
      'const x = 1',
      '```',
      '',
      'Long:',
      '',
      '```ts',
      `const x = ${JSON.stringify(long)}`,
      '```',
      '',
      'After.',
    ].join('\n')
    proj.cli('append', '--pad', 'c', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text }))
    await page.goto(proj.url('c'))
    await until('the message', () =>
      page
        .locator('.wp-chat-bubble pre')
        .count()
        .then(n => n === 2 || null),
    )
    // measured by a ResizeObserver once the bubble is laid out: read once both blocks are measured
    await until('both blocks measured', () =>
      page
        .locator('.wp-chat-bubble pre code[data-overflow="true"]')
        .count()
        .then(n => n === 1 || null),
    )
    const blocks = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.wp-chat-bubble pre')].map(p => {
        const code = p.querySelector('code')!
        const cs = getComputedStyle(p)
        return {
          // measured (plugins/code/client.ts); whether its scrollbar takes space is
          // webkit-scrollbar.test.ts's to check: headless Chromium draws none for overflow-x: scroll
          overflow: code.dataset.overflow,
          scrolls: code.scrollWidth > code.clientWidth,
          // the block's height has its code's in it, scrollbar and all
          short: Math.round(
            code.offsetHeight +
              parseFloat(cs.paddingTop) +
              parseFloat(cs.paddingBottom) -
              p.getBoundingClientRect().height,
          ),
        }
      }),
    )
    assert.deepEqual(blocks, [
      { overflow: 'false', scrolls: false, short: 0 },
      { overflow: 'true', scrolls: true, short: 0 },
    ])
  },
)
