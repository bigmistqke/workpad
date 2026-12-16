// The reader's place: what they read stays where it is on screen while the page changes around it.
// A chat message coming in above them (drawn by the chat's island, not a page update, and redrawn
// once its markdown is in), a page update that puts a block above them whose island draws itself
// after the update, and an update to the block they are reading, below where they read in it.
// In Chromium and in WebKit (which has no scroll anchoring of its own).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium, webkit, type Page } from 'playwright'
import { START, becomes, chromiumForTest, project, SKIP_WEBKIT, steady, until } from './project.ts'

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
const list = (n: number) => Array.from({ length: n }, (_, i) => `- Item ${i}.`).join('\n')
const LONG = ['A reply that takes', '', 'a few paragraphs,', '', '```ts', 'const and = "code"', '```', '', 'too.'].join(
  '\n',
)

/** Scroll so the paragraph that says `text` is `y` from the top of the view. */
async function scrollTo(page: Page, text: string, y: number) {
  // the page has its scroll event before anything changes
  await page.evaluate(
    ([text, y]) =>
      new Promise<void>(resolve => {
        const el = [...document.querySelectorAll('#wp-main p, #wp-main li')].find(p => p.textContent?.trim() === text)!
        const before = scrollY
        addEventListener('scroll', () => requestAnimationFrame(() => resolve()), { once: true })
        scrollBy(0, el.getBoundingClientRect().top - (y as number))
        if (scrollY === before) resolve()
      }),
    [text, y] as const,
  )
}

/** It stayed at `y`: within a pixel, as scrolling goes by whole pixels and layout by fractions. */
function stayed(top: number | null, y: number, what: string) {
  assert.ok(top != null && Math.abs(top - y) <= 1, `${what}: at ${top}, not ${y}`)
}

/** Where the paragraph that says `text` is on screen, once the page has stopped moving. */
async function settledTop(page: Page, text: string) {
  const top = () =>
    page.evaluate(text => {
      const el = [...document.querySelectorAll('#wp-main p, #wp-main li')].find(p => p.textContent?.trim() === text)
      return el ? Math.round(el.getBoundingClientRect().top) : null
    }, text)
  let last = await top()
  for (let still = 0; still < 6;) {
    await page.waitForTimeout(100)
    const now = await top()
    still = now === last ? still + 1 : 0
    last = now
  }
  return last
}

for (const [name, engine] of [
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const) {
  test(
    `${name}: what the reader reads stays where it is while the page changes above and around it`,
    { timeout: 90000, skip: name === 'WebKit' && SKIP_WEBKIT },
    async t => {
      const proj = await project({
        pages: {
          p: `# Place\n\n:::chat{name=talk}\n:::\n\n${filler(60, 'Para')}\n\n${list(40)}\n\n${filler(30, 'End')}\n`,
        },
      })
      const b = engine === chromium ? await chromiumForTest() : await engine.launch()
      t.after(async () => {
        await b.close()
        await proj.close()
      })
      const page = await b.newPage({ viewport: { width: 900, height: 700 } })
      const errors: string[] = []
      // WebKit reports a plugin's ResizeObserver that resizes what it observes, without this change too
      page.on('pageerror', e => {
        if (!/ResizeObserver loop/.test(String(e))) errors.push(String(e))
      })
      await page.goto(proj.url('p'))
      await page.waitForSelector('.wp-chat textarea')

      // a chat message above the reader, its markdown drawn after it shows
      await scrollTo(page, 'Para 30.', 300)
      for (let i = 0; i < 3; i++)
        proj.cli(
          'append',
          '--page',
          'p',
          '--type',
          'chat:message',
          '--data',
          JSON.stringify({ chat: 'talk', text: LONG }),
        )
      await until('the messages, as markdown', () =>
        page.evaluate(() => document.querySelectorAll('.wp-chat-bubble[data-md] pre').length === 3 || null),
      )
      stayed(await settledTop(page, 'Para 30.'), 300, 'messages in a chat above')

      // a block above the reader whose island draws itself after the update: a form, its chat with talk
      for (let i = 0; i < 3; i++)
        proj.cli(
          'append',
          '--page',
          'p',
          '--type',
          'chat:message',
          '--data',
          JSON.stringify({ chat: 'later', text: LONG }),
        )
      proj.page(
        'p',
        `# Place\n\n:::chat{name=talk}\n:::\n\n:::form{name=later}\n:text[Why]{name=why}\n:::\n\n${filler(60, 'Para')}\n\n${list(40)}\n\n${filler(30, 'End')}\n`,
      )
      await until('the form and its chat', () =>
        page.evaluate(
          () => document.querySelectorAll('form[name=later] .wp-chat-bubble[data-md] pre').length === 3 || null,
        ),
      )
      stayed(await settledTop(page, 'Para 30.'), 300, 'a form with a chat put in above')

      // reading inside one chat (the form's) when a message comes in in another above it: the
      // messages being read are not drawn again, so the place is not lost as the page moves
      for (const n of ['one', 'two', 'three'])
        proj.cli(
          'append',
          '--page',
          'p',
          '--type',
          'chat:message',
          '--data',
          JSON.stringify({ chat: 'later', text: `Message ${n}.\n\n- with\n- a list\n\nThe end of ${n}.` }),
        )
      await until('the three', () =>
        page.evaluate(
          () =>
            [...document.querySelectorAll('form[name=later] .wp-chat-bubble[data-md] p')].some(
              p => p.textContent?.trim() === 'The end of three.',
            ) || null,
        ),
      )
      await scrollTo(page, 'Message two.', 200)
      // where it is now: WebKit scrolls by whole pixels, so the paragraph is near 200, not on it
      const reading = await settledTop(page, 'Message two.')
      proj.cli(
        'append',
        '--page',
        'p',
        '--type',
        'chat:message',
        '--data',
        JSON.stringify({ chat: 'talk', text: LONG }),
      )
      await until('the message above, as markdown', () =>
        page.evaluate(
          () => document.querySelectorAll('[data-chat=talk] .wp-chat-bubble[data-md] pre').length === 4 || null,
        ),
      )
      stayed(await settledTop(page, 'Message two.'), reading!, 'a message in a chat above the one being read')

      // the block being read changes below where it is read: items at the end of the list
      await scrollTo(page, 'Item 10.', 300)
      proj.page(
        'p',
        `# Place\n\n:::chat{name=talk}\n:::\n\n:::form{name=later}\n:text[Why]{name=why}\n:::\n\n${filler(60, 'Para')}\n\n${list(55)}\n\n${filler(30, 'End')}\n`,
      )
      await until('the longer list', () =>
        page.evaluate(
          () => [...document.querySelectorAll('li')].some(li => li.textContent?.trim() === 'Item 54.') || null,
        ),
      )
      stayed(await settledTop(page, 'Item 10.'), 300, 'items put in below, in the block being read')
      assert.deepEqual(errors, [])
    },
  )
}

for (const [name, engine] of [
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const) {
  test(
    `${name}: the form the reader answers stays where it is while a form above it changes`,
    { timeout: 60000, skip: name === 'WebKit' && SKIP_WEBKIT },
    async t => {
      const proj = await project({
        pages: {
          p: `# Forms\n\n${filler(20, 'Intro')}\n\n:::form{name=a}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n\nBetween.\n\n:::form{name=b}\n:radio[Pears]{name=fruit} :radio[Apples]{name=fruit}\n:::\n\n${filler(60, 'End')}\n`,
        },
      })
      const b = engine === chromium ? await chromiumForTest() : await engine.launch()
      t.after(async () => {
        await b.close()
        await proj.close()
      })
      const page = await b.newPage({ viewport: { width: 1000, height: 700 } })
      await page.goto(proj.url('p'))
      await page.waitForSelector('form[name=b]')
      /** Where it is, once it stopped moving. */
      const settled = async (where: () => Promise<number>) => {
        let last = Math.round(await where())
        for (let still = 0; still < 6;) {
          await page.waitForTimeout(100)
          const now = Math.round(await where())
          still = now === last ? still + 1 : 0
          last = now
        }
        return last
      }
      const top = (form: string) =>
        page.evaluate(f => document.querySelector(`form[name=${f}]`)!.getBoundingClientRect().top, form)
      // form a's end near the top of the view, b below it; the reader picks in b
      await page.evaluate(
        () =>
          new Promise<void>(resolve => {
            const before = scrollY
            addEventListener('scroll', () => requestAnimationFrame(() => resolve()), { once: true })
            scrollBy(0, document.querySelector('form[name=a]')!.getBoundingClientRect().bottom - 120)
            if (scrollY === before) resolve()
          }),
      )
      await page.getByText('Pears').click()
      const before = Math.round(await steady('b in place', () => top('b')))

      // the agent replies in a's chat: a grows, above the reader
      for (let i = 0; i < 3; i++)
        proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'a', text: LONG }))
      await until('the replies, as markdown', () =>
        page.evaluate(
          () => document.querySelectorAll('form[name=a] .wp-chat-bubble[data-md] pre').length === 3 || null,
        ),
      )
      stayed(await settled(() => top('b')), before, 'the form answered, with replies in a form above')

      // a's answer, given before, is received and handled: a folds, above the reader
      fs.appendFileSync(
        path.join(proj.dir, '.workpad', 'events.ndjson'),
        JSON.stringify({
          id: 'a1',
          ts: new Date().toISOString(),
          page: 'p',
          type: 'a',
          action: 'Send',
          data: { x: 'Yes' },
        }) + '\n',
      )
      const watch = proj.spawn('listen', '--page', 'p')
      await until('the answer received', () => watch.output().includes('"a1"') || null, START)
      await proj.handle('a')
      await page.waitForSelector('form[name=a][data-wp-folded]')
      stayed(await settled(() => top('b')), before, 'the form answered, with a form above folding')
    },
  )
}

for (const [name, engine] of [
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const) {
  test(
    `${name}: what is in the middle of the view stays there when the page grows between it and the top of the view`,
    { timeout: 60000, skip: name === 'WebKit' && SKIP_WEBKIT },
    async t => {
      const source = (extra: string) => `# Middle\n\n${filler(30, 'Para')}\n\n${extra}${filler(30, 'More')}\n`
      const proj = await project({ pages: { p: source('') } })
      const b = engine === chromium ? await chromiumForTest() : await engine.launch()
      t.after(async () => {
        await b.close()
        await proj.close()
      })
      const page = await b.newPage({ viewport: { width: 1000, height: 800 } })
      await page.goto(proj.url('p'))
      await page.waitForSelector('#wp-main p')
      // "Para 29." just below the top of the view, "More 3." in its middle: the reader reads there
      await scrollTo(page, 'More 3.', 400)
      assert.ok((await settledTop(page, 'Para 29.'))! < 400, 'what changes is between the top of the view and the middle')
      // the agent adds a paragraph after "Para 29.": above the middle, below the top of the view
      proj.page('p', source(`${filler(1, 'An inserted paragraph, long enough to wrap: ' + 'words '.repeat(40))}\n\n`))
      await until('the update', () => page.evaluate(() => document.body.textContent?.includes('An inserted') || null))
      stayed(await settledTop(page, 'More 3.'), 400, 'the middle of the view, with the page grown above it')
    },
  )
}

test('Chromium: a chat box that keeps the focus, scrolled out of view, is not the place: the middle of the view is', { timeout: 60000 }, async t => {
  const source = (extra: string) => `# Focus\n\n:::chat{name=talk}\n:::\n\n${filler(30, 'Para')}\n\n${extra}${filler(30, 'More')}\n`
  const proj = await project({ pages: { p: source('') } })
  const b = await chromiumForTest()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const page = await b.newPage({ viewport: { width: 1000, height: 800 } })
  await page.goto(proj.url('p'))
  const box = page.locator('[data-chat=talk] textarea')
  await box.click()
  await box.type('half a thought')
  // the reader scrolls on to read, the box keeping the focus
  await scrollTo(page, 'More 3.', 400)
  await becomes(() => page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA')
  proj.page('p', source(`${filler(1, 'An inserted paragraph, long enough to wrap: ' + 'words '.repeat(40))}\n\n`))
  await until('the update', () => page.evaluate(() => document.body.textContent?.includes('An inserted') || null))
  stayed(await settledTop(page, 'More 3.'), 400, 'what the reader reads, the focus elsewhere and out of view')
})

test('Chromium: reading a finished question when the page updates, the view stays as the question is drawn again', { timeout: 60000 }, async t => {
  // finished questions are folded to their box by the page, once the server's render is in: for a
  // moment of each update they are unfolded, and the box the reader reads is hidden
  const question = (n: number) =>
    `:::form[Question ${n}?]{name=q${n}}\nWhat it asks, at some length.\n\n- :radio[Yes]{name=a}\n  What yes means.\n- :radio[No]{name=a}\n  What no means.\n:::\n`
  const source = (top: string) =>
    `# Finished\n\n${top}${filler(15, 'Para')}\n\n${[1, 2, 3, 4, 5, 6].map(question).join('\n')}\n${filler(20, 'End')}\n`
  const proj = await project({ pages: { p: source('') } })
  const b = await chromiumForTest()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const page = await b.newPage({ viewport: { width: 1000, height: 800 } })
  await page.goto(proj.url('p'))
  for (const n of [1, 2, 3, 4, 5, 6]) proj.cli('settle', 'p', `q${n}`)
  await until('all folded', () => page.evaluate(() => document.querySelectorAll('form[data-wp-folded]').length === 6 || null))
  // the reader on the fourth question's answer, in its box
  const answer = () =>
    page.evaluate(() => {
      const el = document.querySelector('form[name=q4] .wp-folded-answer')
      return el && el.getClientRects().length ? Math.round(el.getBoundingClientRect().top) : null
    })
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        addEventListener('scroll', () => requestAnimationFrame(() => resolve()), { once: true })
        scrollBy(0, document.querySelector('form[name=q4] .wp-folded-answer')!.getBoundingClientRect().top - 400)
      }),
  )
  await becomes(answer, 400)
  proj.page('p', source(`${filler(1, 'An inserted paragraph, long enough to wrap: ' + 'words '.repeat(40))}\n\n`))
  await until('the update', () => page.evaluate(() => document.body.textContent?.includes('An inserted') || null))
  await until('folded again', () => page.evaluate(() => document.querySelectorAll('form[data-wp-folded]').length === 6 || null))
  stayed(await steady('the answer', answer), 400, 'the finished question read')
})

test('Chromium: reading inside a long form when it settles, the folded form takes the place where the reader read', { timeout: 60000 }, async t => {
  // the form folds to its bar: what the reader read is gone, and the form's top was far above the view
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i} of the question's long body.`).join('\n\n')
  const source = `# Long\n\n${filler(5, 'Para')}\n\n:::form[A long question?]{name=q}\n${lines}\n\n- :radio[Yes]{name=a}\n- :radio[No]{name=a}\n:::\n\n${filler(60, 'End')}\n`
  const proj = await project({ pages: { p: source } })
  const b = await chromiumForTest()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const page = await b.newPage({ viewport: { width: 1000, height: 800 } })
  await page.goto(proj.url('p'))
  await page.waitForSelector('form[name=q]')
  await scrollTo(page, "Line 40 of the question's long body.", 400)
  stayed(await settledTop(page, "Line 40 of the question's long body."), 400, 'scrolled to the line')
  proj.cli('settle', 'p', 'q')
  await until('folded', () => page.evaluate(() => document.querySelector('form[name=q][data-wp-folded]') || null))
  const form = () => page.evaluate(() => Math.round(document.querySelector('form[name=q]')!.getBoundingClientRect().top))
  // at the place: the line at the middle of the view, which the reader read, near Line 40
  const top = await steady('the folded form', form)
  assert.ok(top != null && top > 350 && top < 500, `the folded form, where the reader read: at ${top}`)
})
