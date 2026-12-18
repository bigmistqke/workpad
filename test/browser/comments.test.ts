// The comments plugin in the browser: a comment on a selection, the agent's reply from the command
// line, the passage found again after an edit, and closing the thread.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { becomes, browser, project, scrollList, still, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`

const PAGE = `# Test

Intro paragraph with some words to select here.

:::form{name=pick}
- :radio[Apples]{name=fruit}
:::
`

test('comments: comment, reply, a live edit, close', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })

  // the page's timers on a clock that runs as ever, but that the test can move on: the 7 s a toast
  // lasts, and the unread toast's 1 s delay, are skipped rather than waited out
  await page.clock.install()
  await page.goto(proj.url('q'))
  await page.waitForSelector('main p')
  // the plugin hears a selection only once it has mounted (its button is in the page then): one made
  // before would go unnoticed
  await page.waitForSelector('.wp-comment-start', { state: 'attached' })
  // select "some words" in the intro paragraph
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('main p')].find(x => x.textContent!.includes('some words'))!
      .firstChild as Text
    const i = t.data.indexOf('some words')
    const r = document.createRange()
    r.setStart(t, i)
    r.setEnd(t, i + 10)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(r)
  })
  await page.waitForSelector('.wp-comment-start', { state: 'visible' })
  await page.click('.wp-comment-start')
  // as in a chat: Shift+Enter is a new line, Enter sends
  await page.fill('.wp-comment-new textarea', 'why these')
  await page.press('.wp-comment-new textarea', 'Shift+Enter')
  await page.type('.wp-comment-new textarea', 'words?')
  await page.press('.wp-comment-new textarea', 'Enter')

  const comment = await until('the comment is in the log', () => proj.events().find(e => e.type === 'comments:new'))
  assert.equal(comment.data.quote, 'some words')
  assert.equal(comment.data.text, 'why these\nwords?')
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'visible' })
  await becomes(() => page.$$eval('.wp-comment-badge', b => b.length), 1, 'one badge')
  // its thread is a chat born about it, which opens with the comment, as the reader's message
  await until('the thread\'s chat is born', () =>
    proj.events().find(e => e.type === 'chat:new' && e.data.chat === `comment-${comment.id}` && e.data.about === comment.id),
  )
  await becomes(
    () => page.$$eval('.wp-thread:not([hidden]) .wp-chat-message[data-from=you] .wp-chat-bubble', m => m.map(x => x.textContent!.trim())),
    ['why these\nwords?'],
  )

  // the agent replies from the command line
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: `comment-${comment.id}`, text: 'because' }),
  )
  await until('the badge shows the agent replied', () =>
    page.$eval('.wp-comment-badge', b => b.hasAttribute('data-agent') && b.textContent === '2'),
  )
  // past the unread toast's 1 s delay (src/client/page/waiting.ts), on the page's clock
  await page.clock.fastForward(1100)
  await still()
  await becomes(
    () => page.locator('[data-pill=unread]').isHidden(),
    true,
    'no toast: the reply shows in the open thread',
  )

  // with the thread closed, the agent's replies are unread: counted in a toast that stays, and a dot
  // on the badge; a click opens the thread, and once the replies are in view there, they are read
  // (in the log, so for every browser), and the toast goes
  await page.keyboard.press('Escape')
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'hidden' })
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: `comment-${comment.id}`, text: 'and also\nthis' }),
  )
  const toast = page.locator('[data-pill=unread]')
  const count = () => toast.getAttribute('aria-label')
  await toast.waitFor({ state: 'visible' })
  await becomes(count, 'unread: 1')
  await becomes(() => page.$eval('.wp-comment-badge', b => b.hasAttribute('data-unread')), true, 'a dot on the badge')
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: `comment-${comment.id}`, text: 'one **more**\n\n```sh\ncd /a/path/that/goes/on/' + 'and-on-'.repeat(30) + '\n```' }),
  )
  await until('the count goes up', async () => (await count()) === 'unread: 2' || null)
  await page.clock.fastForward(7500)
  await becomes(() => toast.isVisible(), true, 'it stays')
  // its ✕ puts it away, the replies still unread; it comes back with the next one
  await toast.locator('.wp-bar-pill-dismiss').click()
  await toast.waitFor({ state: 'hidden' })
  // past the unread toast's 1 s delay
  await page.clock.fastForward(1100)
  await still()
  await becomes(() => toast.isHidden(), true, 'it stays away')
  await becomes(() => page.$eval('.wp-comment-badge', b => b.hasAttribute('data-unread')), true, 'still unread')
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: `comment-${comment.id}`, text: 'last one' }),
  )
  await toast.waitFor({ state: 'visible' })
  await becomes(count, 'unread: 3')
  await toast.click()
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'visible' })
  // a message is markdown, shown as such once the server rendered it
  await page.waitForSelector('.wp-thread .wp-chat-bubble strong')
  await becomes(async () => /one more/.test((await page.textContent('.wp-thread:not(.wp-comment-new)'))!), true)
  // a line too long to wrap scrolls in its code block; the thread keeps its width
  await becomes(
    () => page.$eval('.wp-thread:not(.wp-comment-new)', t => {
      const pre = t.querySelector('pre')!
      return [t.scrollWidth <= t.clientWidth, pre.getBoundingClientRect().right <= t.getBoundingClientRect().right]
    }),
    [true, true],
  )
  await toast.waitFor({ state: 'hidden' })
  await until(
    'the read is in the log',
    () =>
      proj
        .events()
        .filter(e => e.type === 'workpad:flag')
        .flatMap(e => e.data.ids as string[])
        // the replies, not the page's blocks seen (their versions: anchor@hash)
        .filter(id => !id.includes('@')).length === 4 || null,
  )
  await becomes(() => page.$eval('.wp-comment-badge', b => !b.hasAttribute('data-unread')), true, 'no dot once read')
  // read stays read across a reload
  await page.reload()
  await page.waitForSelector('.wp-comment-badge')
  await still()
  await becomes(() => page.locator('[data-pill=unread]').isHidden(), true, 'no toast for replies read before')
  // the pill went to the message by its anchor, in the thread's chat, which stays in the address:
  // the reload opens the thread again
  assert.match(page.url(), /#message:/)
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'visible' })

  // a double-click outside the open thread closes it
  await page.dblclick('h1')
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'hidden' })
  await page.click('.wp-comment-badge')
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'visible' })

  // a live edit elsewhere keeps the passage
  const file = `${proj.dir}/.workpad/pages/q.md`
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('# Test\n', '# Test\n\nA new first paragraph.\n'))
  await until('the edit arrived', () =>
    page.evaluate(() => document.body.textContent!.includes('A new first paragraph')),
  )
  await until('the passage is still highlighted', () =>
    page.evaluate(
      () =>
        (CSS as any).highlights?.get('wp-comment-active')?.size === 1 ||
        (CSS as any).highlights?.get('wp-comment')?.size === 1,
    ),
  )
  await becomes(
    () => page.$eval('.wp-comment-badge', b => !b.hasAttribute('data-detached')),
    true,
    'the badge is still attached',
  )

  // forms work next to it
  await becomes(() => page.$eval('form[name=pick]', f => f.hasAttribute('data-wp-open')), true)

  // a reply goes on Enter too
  await page.fill('.wp-thread .wp-chat-input textarea', 'thanks')
  await page.press('.wp-thread .wp-chat-input textarea', 'Enter')
  await until(
    'the reply is in the log, a message in the thread\'s chat',
    () =>
      proj.events().some(e => e.type === 'chat:message' && e.from !== 'cli' && e.data.chat === `comment-${comment.id}` && e.data.text === 'thanks') ||
      null,
  )

  await page.click('.wp-thread [data-close]')
  await until(
    'closing the thread removes it',
    async () => (await page.$$eval('.wp-comment-badge', b => b.length)) === 0,
  )

  assert.deepEqual(errors, [], 'no console errors')
})

test("comments: a form in the agent's reply is a form of the thread's chat, answered there", { timeout: 60000 }, async t => {
  const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, ...e }) + '\n'
  const proj = await project({
    config: CONFIG,
    pages: { q: PAGE },
    // the reader's comment and its thread's birth, as the page writes them
    files: {
      '.workpad/events.ndjson':
      line({ id: 'c1', ts: '2026-01-01T00:00:00.000Z', page: 'q', type: 'comments:new', data: { quote: 'some words', before: 'Intro paragraph with ', after: ' to select here.', block: 1, text: 'which fruit?' } }) +
      line({ id: 'b1', ts: '2026-01-01T00:00:00.000Z', page: 'q', type: 'chat:new', data: { chat: 'comment-c1', source: 'comments', about: 'c1' } }),
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the agent asks in the thread, as a form in its reply
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'comment-c1', text: 'Which one?\n\n:::form{name=kind}\n- :radio[Pears]{name=fruit}\n- :radio[Plums]{name=fruit}\n:::\n' }),
  )
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-badge')
  await page.click('.wp-comment-badge')
  // a form, not its markdown as text: named in the thread's chat
  const form = page.locator('.wp-thread:not([hidden]) form[name="comment-c1/kind"]')
  await form.waitFor({ state: 'visible' })
  await becomes(() => page.locator('.wp-thread:not([hidden])').textContent().then(t => t!.includes(':::form')), false)
  // a question of the page, waiting for the reader as one in any chat
  await until('marked open', () => form.evaluate(f => f.hasAttribute('data-wp-open') || null))
  await form.locator('label', { hasText: 'Plums' }).click()
  await form.locator('button').click()
  const answer = await until('the answer is in the log', () => proj.events().find(e => e.type === 'comment-c1/kind'))
  assert.equal(answer.data.fruit, 'Plums')
  await becomes(() => form.evaluate(f => !f.hasAttribute('data-wp-open')), true, 'answered: no longer open')
  assert.deepEqual(errors, [], 'no console errors')
})

const DIFF_PAGE = `# Review

\`\`\`\`diff
diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1
-const b = 2
+const b = 3
+const c = 4
 export { a }
\`\`\`\`
`

test('comments on lines of a diff: tinted lines, a drag over two, and where they are', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: DIFF_PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })

  await page.goto(proj.url('q'))
  await page.waitForSelector('pre .line[data-diff]')
  await becomes(() => page.$$eval('pre .line', ls => ls.map(l => (l as HTMLElement).dataset.diff)), [
    'file',
    'hunk',
    'context',
    'del',
    'add',
    'add',
    'context',
  ])
  // the headers read as the file's name and where the hunk starts
  await becomes(
    () => page.$$eval('pre .line[data-diff=file], pre .line[data-diff=hunk]', ls => ls.map(l => l.textContent)),
    ['src/a.ts', ''],
  )

  // hover "const b = 3", press its "+", drag down to "const c = 4"
  const line = (text: string) => page.locator('pre .line', { hasText: text })
  await line('const b = 3').hover()
  const plus = page.locator('.wp-line-comment')
  await plus.waitFor({ state: 'visible' })
  const from = (await plus.boundingBox())!
  const to = (await line('const c = 4').boundingBox())!
  // the way a hand goes: from the line, left through the block's padding, onto the "+"
  const start = (await line('const b = 3').boundingBox())!
  await page.mouse.move(start.x + 40, start.y + start.height / 2)
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 12 })
  await becomes(() => plus.isVisible(), true, 'the "+" stays on the way to it')
  // or diagonally, from further down the block across other lines: the "+" follows the pointer's
  // height and is there when the pointer arrives
  const below = (await line('export { a }').boundingBox())!
  await page.mouse.move(below.x + 30, below.y + below.height / 2)
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 30 })
  await becomes(() => plus.isVisible(), true, 'the "+" stays when the pointer comes diagonally')
  await becomes(
    async () => Math.round((await plus.boundingBox())!.y),
    Math.round(from.y),
    'the "+" is for the line at the pointer\'s height',
  )
  // the pointer leaves the page: the "+" goes, and comes back on the next hover
  // (from the "+" itself, which can sit at the window's edge: no move off it reaches the page, only
  // the leave a window gives, which Playwright's mouse doesn't)
  await page.mouse.move(from.x + 10, from.y + 10)
  await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent('mouseleave')))
  await plus.waitFor({ state: 'hidden', timeout: 3000 })
  await line('const b = 3').hover()
  await plus.waitFor({ state: 'visible' })
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 12 })
  await page.mouse.down()
  await page.mouse.move(from.x + 10, to.y + to.height / 2, { steps: 4 })
  await page.mouse.up()

  await page.waitForSelector('.wp-comment-new', { state: 'visible' })
  await page.fill('.wp-comment-new textarea', 'why 3?')
  await page.click('.wp-comment-new button[type=submit]')
  const comment = await until('the comment is in the log', () => proj.events().find(e => e.type === 'comments:new'))
  assert.equal(comment.data.quote, '+const b = 3\n+const c = 4')
  assert.equal(comment.data.at, 'src/a.ts:2 – src/a.ts:3')
  await until(
    'its badge',
    async () => (await page.$$eval('.wp-comment-badge:not([data-detached])', b => b.length)) === 1,
  )
  await becomes(
    async () => /src\/a\.ts:2 – src\/a\.ts:3/.test((await page.textContent('.wp-thread:not(.wp-comment-new)')) ?? ''),
    true,
  )
  assert.deepEqual(errors, [], 'no console errors')
})

test('a comment whose passage is gone is not drawn on the page: no badge, listed under Dangling', { timeout: 60000 }, async t => {
  const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
  const before = 'This is the paragraph right before it.'
  const page1 = `# Gone\n\n${filler(30, 'Top')}\n\n${before}\n\nThe passage that will go.\n\n${filler(20, 'End')}\n`
  const proj = await project({ config: CONFIG, pages: { g: page1 } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--page',
    'g',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({
      quote: 'passage that will go',
      before: `${before}\nThe `,
      after: '.\nEnd 0.',
      block: 32,
      text: 'hm',
    }),
  )
  await page.goto(proj.url('g'))
  await until('the attached badge', () => page.$('.wp-comment-badge:not([data-detached])'))
  proj.page('g', page1.replace('The passage that will go.\n\n', ''))
  await until('listed after the content', () => page.$('.wp-orphan-comments:not([hidden]) [data-row]'))
  // nowhere on the page: no badge where the passage was, nor at the top; the place after the content hidden
  await becomes(() => page.locator('.wp-comment-badge').count(), 0, 'no badge on the page')
  await becomes(() => page.locator('[data-wp-frame="gone"]').isVisible(), false)
  await page.click('#wp-bar .wp-bar-menu')
  await page.locator('#wp-outline .wp-outline-filter [data-filter=dangling]').click()
  await becomes(
    () => page.locator('#wp-outline .wp-outline-line[data-comment][data-dangling] .wp-outline-title').textContent(),
    '“passage that will go”',
  )
  assert.deepEqual(errors, [])
})

test(
  'a comment whose passage is gone opens from ☰ in the place after the page, its badge beside its quote',
  { timeout: 60000 },
  async t => {
    const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
    const proj = await project({
      config: CONFIG,
      pages: { r: `# Rewritten\n\n${filler(10, 'Old')}\n\nThe passage, with all of its section.\n` },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    proj.cli(
      'append',
      '--page',
      'r',
      '--type',
      'comments:new',
      '--data',
      JSON.stringify({
        quote: 'with all of its section',
        before: 'Old 9.\nThe passage, ',
        after: '.',
        block: 11,
        text: 'hm',
      }),
    )
    await page.goto(proj.url('r'))
    await until('the attached badge', () => page.$('.wp-comment-badge:not([data-detached])'))
    // the page written anew: the passage, what was around it and its block all gone
    proj.page('r', '# Rewritten\n\nAll new.\n')
    await until('the list', () => page.$('.wp-orphan-comments:not([hidden]) [data-row]'))
    const place = page.locator('[data-wp-frame="gone"]')
    await becomes(() => place.getAttribute('hidden'), 'until-found', 'hidden until gone to')
    await becomes(() => page.locator('.wp-comment-badge').count(), 0, 'no badge on the page')
    // its one heading named in the summary
    const summary = await page.evaluate(() => {
      const details = document.querySelector<HTMLDetailsElement>('[data-wp-frame="gone"]')!
      return {
        summary: details.querySelector(':scope > summary')!.textContent!.trim(),
        headings: [...details.querySelectorAll('h2, h3')].map(h => h.textContent!.trim()),
      }
    })
    assert.deepEqual(summary.headings, ['1 comment thread'], 'one heading: no chat is gone')
    assert.match(summary.summary, /^No longer on this page\s*1 comment thread$/)

    // ☰'s line goes to it: the place shows, unfolded, the thread open, the badge beside its quote
    await page.click('#wp-bar .wp-bar-menu')
    await page.locator('#wp-outline .wp-outline-filter [data-filter=dangling]').click()
    await page.locator('#wp-outline .wp-outline-line[data-comment][data-dangling] .wp-outline-title').click()
    await page.waitForSelector('.wp-thread:not(.wp-comment-new):not([hidden])')
    await becomes(() => place.isVisible(), true, 'the place shows')
    await becomes(() => place.evaluate(d => (d as HTMLDetailsElement).open), true, 'unfolded')
    await until('the badge beside its quote', () =>
      page.evaluate(() => {
        const row = document.querySelector<HTMLElement>('.wp-orphan-comments [data-row]')!
        const badge = document.querySelector<HTMLElement>('.wp-comment-badge')
        return (!!badge && Math.abs(parseFloat(badge.style.top) - (row.getBoundingClientRect().top + scrollY)) < 2) || null
      }),
    )
    const got = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('.wp-orphan-comments [data-row]')!
      return {
        note: document.querySelector('.wp-orphan-comments-note')!.textContent!.trim(),
        quote: row.textContent!.trim(),
        afterContent:
          row.getBoundingClientRect().top > document.querySelector('#wp-main')!.getBoundingClientRect().bottom - 1,
      }
    })
    assert.equal(got.note, 'The text it was on is no longer on this page.')
    assert.equal(got.quote, 'with all of its section')
    assert.ok(got.afterContent, 'after the page’s content')
    // its quote closes the thread and opens it again, as its badge does
    await page.click('.wp-orphan-comments [data-row]')
    await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'hidden' })
    await page.click('.wp-orphan-comments [data-row]')
    await page.waitForSelector('.wp-thread:not(.wp-comment-new):not([hidden])')
    // folded by the reader: off the page again, and its badge with it
    await page.keyboard.press('Escape')
    await place.locator(':scope > summary').click()
    await becomes(() => place.isVisible(), false, 'folded: hidden again')
    await becomes(() => page.locator('.wp-comment-badge').count(), 0, 'no badge once hidden')
    assert.deepEqual(errors, [])
  },
)

test('a long thread opens at its newest message and keeps to it, unless the reader scrolled back', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1100, height: 700 })
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-start', { state: 'attached' })
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('main p')].find(x => x.textContent!.includes('some words'))!
      .firstChild as Text
    const i = t.data.indexOf('some words')
    const r = document.createRange()
    r.setStart(t, i)
    r.setEnd(t, i + 10)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(r)
  })
  await page.waitForSelector('.wp-comment-start', { state: 'visible' })
  await page.click('.wp-comment-start')
  await page.fill('.wp-comment-new textarea', 'why these words?')
  await page.press('.wp-comment-new textarea', 'Enter')
  const comment = await until('the comment is in the log', () => proj.events().find(e => e.type === 'comments:new'))
  const reply = (text: string) =>
    proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: `comment-${comment.id}`, text }))
  for (let i = 1; i <= 16; i++) reply(`reply ${i}: ${'a sentence that takes some room. '.repeat(3)}`)
  const thread = page.locator('.wp-thread:not(.wp-comment-new)')
  // its messages are its chat's, which scroll in the thread
  const list = thread.locator('.wp-thread-part:not([hidden]) .wp-chat-messages')
  await until('the replies are in', () => thread.locator('.wp-chat-message').count().then(n => n >= 17 || null))
  const gap = () => list.evaluate(s => s.scrollHeight - s.scrollTop - s.clientHeight)
  // opened anew (closed, then its badge): at the newest, not in the middle
  await page.keyboard.press('Escape')
  await page.mouse.dblclick(5, 400)
  await thread.waitFor({ state: 'hidden' }).catch(() => {})
  await page.click('.wp-comment-badge')
  await thread.waitFor({ state: 'visible' })
  await until('opened at the newest', async () => ((await gap()) < 2 ? true : null))
  // a reply comes in while the reader is at the bottom: they stay there
  reply('the newest one')
  await until('the new one', () => thread.locator('.wp-chat-message', { hasText: 'the newest one' }).count())
  await until('still at the newest', async () => ((await gap()) < 2 ? true : null))
  // scrolled back to read: a reply leaves them where they are
  await scrollList(list, 0)
  reply('one more')
  await until('one more', () => thread.locator('.wp-chat-message', { hasText: 'one more' }).count())
  await still()
  await becomes(() => list.evaluate(s => s.scrollTop), 0, 'reading back: not moved')
  assert.deepEqual(errors, [])
})

test("a form's prose takes a comment; its text box doesn't", { timeout: 60000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { q: `# Test\n\n:::form[Ship it?]{name=card}\nA card body with words to select.\n\n:text{name=why}\n\n:button[Start it]\n:::\n` },
  })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-start', { state: 'attached' })
  const select = (sel: string, word: string) =>
    page.evaluate(
      ([sel, word]) => {
        const el = [...document.querySelectorAll(sel)].find(x => x.textContent!.includes(word))!
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let n: Text | null
        while ((n = walker.nextNode() as Text | null) && !n.data.includes(word));
        const i = n!.data.indexOf(word)
        const r = document.createRange()
        r.setStart(n!, i)
        r.setEnd(n!, i + word.length)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(r)
      },
      [sel, word],
    )
  await select('form[name=card] p', 'words to select')
  await page.waitForSelector('.wp-comment-start', { state: 'visible' })
  await page.click('.wp-comment-start')
  await page.fill('.wp-comment-new textarea', 'and this?')
  await page.press('.wp-comment-new textarea', 'Enter')
  const comment = await until('the comment is in the log', () => proj.events().find(e => e.type === 'comments:new'))
  assert.equal(comment.data.quote, 'words to select')
  await page.waitForSelector('.wp-comment-badge')

  // a selection inside the form's text box is editing, not a passage
  await page.fill('form[name=card] input[name=why], form[name=card] textarea[name=why]', 'typed text')
  await page.evaluate(() => {
    const box = document.querySelector<HTMLInputElement>('form[name=card] [name=why]')!
    box.focus()
    box.select()
  })
  await still()
  await becomes(
    () => page.$eval('.wp-comment-start', b => (b as HTMLElement).hidden),
    true,
    'no Comment button for a text box',
  )
})
