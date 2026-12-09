// The overview's conversations: a row per chat with messages across the pages, newest first, with
// its last line, its unread messages as a pill, a click to the chat
// in place, and kept up to date as messages come.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

/** Events written into the project's log as they are, `minutesAgo` setting each one's time. */
function seed(proj: Project, events: (Record<string, unknown> & { minutesAgo: number })[]) {
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    events
      .map(({ minutesAgo, ...e }, i) =>
        JSON.stringify({ id: `s${i}`, ts: new Date(Date.now() - minutesAgo * 60000).toISOString(), ...e }),
      )
      .join('\n') + '\n',
  )
}

/** An agent's message in a chat, as the command line appends it. */
const say = (proj: Project, page: string, chat: string, text: string) =>
  proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))

/** The rows as the reader sees them (in the board's state view by default): page, chat label, last line, unread. */
const rows = (page: Page, where = '[data-board=state] ') =>
  page.$$eval(`${where}.wp-convos .wp-convo`, lis =>
    lis.map(li => ({
      page: li.querySelector('.wp-board-title')!.textContent!.trim(),
      chat: li.querySelector('.wp-convo-chat')?.textContent?.trim() ?? '',
      last: li.querySelector('.wp-convo-last')!.textContent!.trim(),
      unread: li.querySelector('.wp-count-pill')?.textContent?.trim() ?? '',
    })),
  )

test(
  'conversations: a chat with messages shows on the overview with its last line, newest first, the unread as a pill',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: {
        a: '# Page A\n\nSome text.\n',
        b: '# Page B\n\n:::form{name=pick}\n**Which way do we go?**\n\n:radio[left]{name=way}\n:::\n',
        c: '# Page C\n\nNo chat here yet.\n',
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // on B the reader asked in the form's chat a while ago; an agent hears B
    seed(proj, [
      { page: 'b', type: 'workpad:subscribe', by: 'ab57', from: 'cli', data: {}, minutesAgo: 30 },
      { page: 'b', type: 'chat:message', data: { chat: 'pick', text: 'why left?\nmore below' }, minutesAgo: 20 },
    ])
    // on A the agent said something just now, not read yet
    say(proj, 'a', 'page', 'Done: **one line** per tool call.\n\nAnd more after it.')

    await page.goto(proj.url(''))
    await page.waitForSelector('[data-board=state] .wp-convos')
    await becomes(() => rows(page), [
      { page: 'Page A', chat: '', last: 'Done: one line per tool call.', unread: '1' },
      { page: 'Page B', chat: 'Which way do we go?', last: 'why left?', unread: '' },
    ])
    // a column of the board, after the pages' columns
    const columns = await page.$$eval('.wp-board[data-board=state] > .wp-board-column', els =>
      els.map(e => e.querySelector('.wp-window-title')!.textContent!.trim()),
    )
    assert.deepEqual(columns.slice(0, 4), ['Waiting for you', 'Active', 'Quiet', 'Chats'])
    await becomes(async () => /just now|s ago/.test((await page.textContent('.wp-convo .wp-convo-side time'))!), true)
    // a long project label (the shared server's overview) in a narrow column: the label gives way, the
    // title keeps a few words' room and the pill stays inside the row
    await page.setViewportSize({ width: 700, height: 800 })
    const fit = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('.wp-convos .wp-convo')!
      const side = row.querySelector('.wp-convo-side')!
      const label = document.createElement('span')
      label.className = 'wp-board-project'
      label.textContent = 'jobs › 2026-12-07-check-speed-and-a-very-long-folder-name'
      side.prepend(label)
      ;(row.closest('.wp-convos') as HTMLElement).style.width = '300px'
      const title = row.querySelector('.wp-convo-where')!.getBoundingClientRect()
      const pill = row.querySelector('.wp-count-pill')!.getBoundingClientRect()
      return { title: title.width, pillRight: pill.right, rowRight: row.getBoundingClientRect().right }
    })
    assert.ok(fit.title >= 60, `the title keeps room (${fit.title}px)`)
    assert.ok(fit.pillRight <= fit.rowRight + 0.5, `the pill stays in the row (${fit.pillRight} > ${fit.rowRight})`)
    assert.deepEqual(errors, [])
  },
)

test('conversations: a click lands on the chat on its page, and once read the pill goes', { timeout: 60000 }, async t => {
  const filler = 'A paragraph before the chat.\n\n'.repeat(60)
  const proj = await project({ pages: { a: `# Page A\n\n${filler}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'a', 'page', 'Read me.')
  await page.setViewportSize({ width: 1100, height: 700 })
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-convo .wp-count-pill')
  await becomes(() => page.getAttribute('.wp-convo .wp-board-title', 'href'), '/a#chat:page')
  // a click anywhere on the row goes there: on its last line, which the title's link covers
  await page.click('.wp-convo .wp-convo-last', { force: true })
  await page.waitForURL(/\/a#chat:page$/)
  const inView = await until('the chat in view', () =>
    page.$eval('[id="chat:page"]', el => {
      const r = el.getBoundingClientRect()
      return r.top < innerHeight && r.bottom > 0 ? true : null
    }),
  )
  assert.ok(inView)
  // seen there: read, so the overview has no pill for it any more
  await until(
    'read',
    () =>
      proj.events().some(e => e.type === 'workpad:flag' && (e.data.ids as string[]).some(id => !id.includes('@'))) || null,
  )
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-convo')
  await becomes(() => page.$('.wp-convo .wp-count-pill'), null)
  assert.deepEqual(errors, [])
})

test('conversations: a message that comes while the overview is open shows at once, at the top', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { a: '# Page A\n', b: '# Page B\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  seed(proj, [{ page: 'a', type: 'chat:message', data: { chat: 'page', text: 'earlier on A' }, minutesAgo: 5 }])
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-convo')
  await becomes(
    async () => (await rows(page)).map(r => r.page),
    ['Page A'],
  )
  say(proj, 'b', 'page', 'new on B')
  await until('B at the top', async () => {
    const r = await rows(page)
    return r[0]?.page === 'Page B' && r[0].last === 'new on B' && r[0].unread === '1' ? true : null
  })
  await becomes(
    async () => (await rows(page)).map(r => r.page),
    ['Page B', 'Page A'],
  )
  say(proj, 'a', 'page', 'and A again')
  await until('A back at the top', async () => {
    const r = await rows(page)
    return r[0]?.page === 'Page A' && r[0].last === 'and A again' ? true : null
  })
  assert.deepEqual(errors, [])
})

test("conversations: every chat is listed, the column scrolling; an archived page's chats are not", { timeout: 60000 }, async t => {
  const pages = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, `# Page ${i}\n`]))
  const proj = await project({ pages })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  seed(
    proj,
    Array.from({ length: 10 }, (_, i) => ({
      page: `p${i}`,
      type: 'chat:message',
      data: { chat: 'page', text: `line ${i}` },
      minutesAgo: i + 1,
    })),
  )
  await page.goto(proj.url(''))
  await page.waitForSelector('[data-board=state] .wp-convos')
  await becomes(async () => (await rows(page)).length, 10)
  await becomes(() => page.locator('[data-board=state] .wp-convos details').count(), 0, 'nothing folded away')
  proj.cli('archive', 'p0')
  await until('p0 gone', async () => ((await rows(page)).some(r => r.page === 'Page 0') ? null : true))
  await becomes(async () => (await rows(page)).length, 9)
  assert.deepEqual(errors, [])
})

test("conversations: a folder's overview lists its own folder's chats", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { 'f/x': '# In f\n', top: '# On top\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  say(proj, 'f/x', 'page', 'in the folder')
  say(proj, 'top', 'page', 'outside it')
  await page.goto(proj.url('f/'))
  await page.waitForSelector('.wp-convos')
  await becomes(
    async () => // a folder's list has no board: the chats are a window of their own above it
    (await rows(page, '')).map(r => [r.page, r.last]),
    [['In f', 'in the folder']],
  )
  await becomes(() => page.getAttribute('.wp-convo .wp-board-title', 'href'), '/f/x#chat:page')
  assert.deepEqual(errors, [])
})
