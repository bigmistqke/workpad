// The live channel tells a page's own tabs that it changed, and the others only that something
// changed elsewhere: a message on page a makes a's tab load its events, a tab on b reloads its inbox
// (what waits elsewhere) without loading its page or its events again, and the overview, which lists
// every page, updates. An edit of a's markdown reaches a's tab alone. A tab that was cut off catches
// up once it is back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page, WebSocketRoute } from 'playwright'
import { becomes, browser, project, still, until } from './project.ts'

const PAGE = (name: string, line = 'The first line.') => `# ${name}\n\n${line}\n\n::chat{name=talk}\n`
// a question in a message: open until it is answered, read or not
const QUESTION = (text: string) => `${text}\n\n:::form[Which one?]{name=pick}\n- :radio[this]{name=pick}\n- :radio[that]{name=pick}\n:::\n`

/** What a tab asks the server for and hears on its live channel, from now on. */
function record(page: Page) {
  const requests: string[] = []
  const heard: string[] = []
  page.on('request', r => {
    const url = new URL(r.url())
    if (url.pathname.startsWith('/api/')) requests.push(url.pathname)
  })
  page.on('websocket', ws =>
    ws.on('framereceived', f => {
      try {
        heard.push(JSON.parse(String(f.payload)).event)
      } catch {}
    }),
  )
  return {
    requests,
    heard,
    clear() {
      requests.length = 0
      heard.length = 0
    },
    count: (path: string) => requests.filter(p => p === path).length,
  }
}

const isLive = (page: Page) => page.evaluate(() => 'wpLive' in document.documentElement.dataset)
const messages = (page: Page) => page.locator('.wp-chat-window[data-chat=talk] .wp-chat-message')
/** How many things the tab's inbox says wait on other pages (0 while it is hidden). */
const inbox = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector<HTMLElement>('.wp-elsewhere')
    return box && !box.hidden ? Number(box.querySelector('.wp-elsewhere-count')?.textContent) : 0
  })

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const proj = await project({ pages: { a: PAGE('A'), b: PAGE('B') } })
  const { browser: b, page: tabA, newPage, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const tabB = await newPage()
  const say = (page: string, text: string) =>
    proj.logged(proj.cli('append', '--page', page, '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text })))
  /** Open `id` in `page`, live. */
  const open = async (page: Page, id: string) => {
    await page.goto(proj.url(id))
    await until(`${id || 'the overview'} live`, async () => (await isLive(page)) || null)
  }
  return { proj, tabA, tabB, newPage, errors, say, open }
}

test(
  'a message on page a: a’s tab loads it, a tab on b reloads only its inbox, the overview updates',
  { timeout: 60000 },
  async t => {
    const { tabA, tabB, newPage, say, open, errors } = await setup(t)
    const overview = await newPage()
    const a = record(tabA)
    const b = record(tabB)
    const o = record(overview)
    await open(tabA, 'a')
    await open(tabB, 'b')
    await open(overview, '')
    // settle what loading set off
    await tabB.waitForTimeout(500)
    a.clear()
    b.clear()
    o.clear()
    await becomes(() => inbox(tabB), 0, 'nothing waits elsewhere yet')

    say('a', QUESTION('A question for you, from the agent.'))
    await until('a shows the message', async () => (await messages(tabA).count()) === 1 || null)
    await until('b’s inbox shows a’s message', async () => (await inbox(tabB)) === 1 || null)
    await until('the overview shows it', async () =>
      (await overview.locator('.wp-convo-last', { hasText: 'A question for you' }).count()) > 0 || null,
    )
    await tabB.waitForTimeout(500)

    await becomes(() => a.heard.includes('events'), true, 'a hears its events')
    // (a status for the message, and one for a's tab reading it)
    await becomes(() => b.heard.includes('status'), true, 'b hears that something changed elsewhere')
    assert.deepEqual(
      b.heard.filter(k => k !== 'status' && k !== 'listeners'),
      [],
      'b hears nothing else of it',
    )
    assert.equal(b.count('/api/wp/render'), 0, 'b does not load its render again')
    assert.equal(b.count('/api/wp/events'), 0, 'b does not load its events again')
    await becomes(() => b.count('/api/wp/status') >= 1, true, 'b loads what waits elsewhere')
    await becomes(() => o.heard.includes('events'), true, "the overview hears every page's events")
    assert.deepEqual(errors, [])
  },
)

test('an edit of page a’s markdown reaches a’s tab, not b’s', { timeout: 60000 }, async t => {
  const { proj, tabA, tabB, open, errors } = await setup(t)
  const a = record(tabA)
  const b = record(tabB)
  await open(tabA, 'a')
  await open(tabB, 'b')
  await tabB.waitForTimeout(500)
  a.clear()
  b.clear()
  proj.page('a', PAGE('A', 'The first line, edited.'))
  await tabA.getByText('The first line, edited.').waitFor()
  await tabB.waitForTimeout(800)
  await becomes(() => a.heard.includes('change'), true, 'a hears its change')
  await becomes(() => a.count('/api/wp/render') >= 1, true, 'a loads its render again')
  assert.deepEqual(b.heard, [], 'b hears nothing of it')
  assert.equal(b.count('/api/wp/render'), 0, 'b does not load its render')
  assert.deepEqual(errors, [])
})

test('tabs cut off catch up once back: their own page’s messages, and what waits elsewhere', { timeout: 60000 }, async t => {
  const { tabA, tabB, say, open } = await setup(t)
  // each tab's live channel, cut and restored at will. Closing a route's socket is not enough to cut a
  // tab off: the browser reports the socket open before the route closes it, so the tab reconnects
  // and catches up each time, as if it were back. The tab goes offline instead: no new connection
  // (and no request) reaches the server until it is restored.
  const cuttable = async (page: Page) => {
    let current: WebSocketRoute | null = null
    const network = await page.context().newCDPSession(page)
    const offline = (value: boolean) =>
      network.send('Network.emulateNetworkConditions', { offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await page.routeWebSocket(/\/api\/wp\/live/, ws => {
      current = ws
      ws.connectToServer()
    })
    return {
      async cut() {
        await offline(true)
        await current?.close()
        await until('cut off', async () => !(await isLive(page)) || null)
      },
      async restore() {
        await offline(false)
        await until('live again', async () => (await isLive(page)) || null, 15000)
      },
    }
  }
  const channelA = await cuttable(tabA)
  const channelB = await cuttable(tabB)
  await open(tabA, 'a')
  await open(tabB, 'b')
  await channelA.cut()
  await channelB.cut()
  say('a', QUESTION('Asked while both were away.'))
  await still()
  await becomes(() => messages(tabA).count(), 0, 'not while cut off')
  await becomes(() => inbox(tabB), 0, 'not while cut off')
  await channelA.restore()
  await channelB.restore()
  await until('a has the message', async () => (await messages(tabA).count()) === 1 || null)
  await until('b’s inbox has it', async () => (await inbox(tabB)) === 1 || null)
})
