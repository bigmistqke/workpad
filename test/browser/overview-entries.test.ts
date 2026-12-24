// Servers ▾ on the overview, once a remote is listed: a row for the root and one a remote (its name as a label's chip,
// its count of pages, "only", an ssh remote's state dot at the end), placed under its button by CSS anchor
// positioning. Picking narrows every view, the chats too; the button says what is picked; the
// choice is the address's `?servers=` and kept in the browser for the next visit, an address that
// names servers winning. Another machine's card has `mini:`, in its remote's colour,
// before its project, and `in:mini:<path>` narrows to that machine's path, never a local one. A
// root's server in-process over a throwaway machine folder: two of the root's folders and an ssh remote
// through a stand-in ssh (test/ssh-stand-in.ts) to a stand-in for the other machine's server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub } from '../../src/hub.ts'
import { OLDEST_REMOTE } from '../../src/remote-relay.ts'
import type { IndexProject } from '../../src/define.ts'
import { freePort, sshStandIn } from '../ssh-stand-in.ts'
import { becomes, browser } from './project.ts'
import { upToDate } from '../fixture.ts'

/** The other machine's project, as its server's index gives it: a page, and a chat on it. */
const remoteProject = (): IndexProject => ({
  server: 'rg',
  group: 'develop',
  name: '',
  label: 'develop',
  dir: '/Users/puck/rg/develop',
  base: '/rg/develop',
  pads: [
    {
      pad: 'plan',
      title: 'Remote plan',
      badges: '',
      labels: [],
      url: '/rg/develop/plan',
      mtime: Date.now(),
      updated: Date.now(),
      open: [],
      unread: 0,
      notReceived: 0,
      first: { question: null, notReceived: null, unread: null, any: null },
      tasks: [],
    },
  ],
  active: Date.now(),
  chats: [
    { pad: 'plan', title: 'Remote plan', chat: 'pad', label: '', url: '/rg/develop/plan#chat:pad', last: 'hello from mini', ts: Date.now(), unread: 0, hears: [] },
  ],
})

test('overview servers: Servers ▾ picks the root and remotes, in the address and kept; a remote card and in:host:path', { timeout: 90000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-entries-')))
  const ssh = sshStandIn()
  const page = (rel: string, name: string, text: string) => {
    const file = path.join(root, rel, '.workpad', 'pads', `${name}.md`)
    upToDate(path.join(root, rel))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  // a label, so the bar has Labels ▾ as well: its three controls one gap apart
  page('box/notes', 'todo', '---\nlabels: [todo]\n---\n# Box todo\n')
  // a local folder called `mini`, in the root, named apart from the remote: `in:mini-2` is it, `in:mini:…` never is
  page('gh/mini', 'local', '# Local mini\n')

  const streams = new Set<http.ServerResponse>()
  const remote = http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (p === '/api/wp/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': streaming\n\n')
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }
    const body = p === '/api/wp/health' ? { ok: true, hub: true, version: OLDEST_REMOTE } : p === '/api/wp/index' ? [remoteProject()] : null
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })
  await new Promise<void>(r => remote.listen(0, '127.0.0.1', r))
  ssh.record({ port: (remote.address() as AddressInfo).port, pid: 1, version: '0.28.0' })

  const machine = path.join(root, 'machine')
  fs.mkdirSync(machine)
  const port = await freePort()
  fs.writeFileSync(
    path.join(machine, 'config.json'),
    JSON.stringify({ root: { include: ['~/box/*', '~/gh/*'] }, remotes: { mini: { type: 'ssh', host: 'mini', localPort: port } } }),
  )
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000, env: { ...ssh.env, WORKPAD_TIMERS: 'tunnelRetry=50' } })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { browser: b, page: tab, errors } = await browser()
  t.after(async () => {
    await b.close()
    hub.close()
    server.closeAllConnections()
    server.close()
    for (const s of streams) s.end()
    remote.closeAllConnections()
    remote.close()
    ssh.remove()
    fs.rmSync(root, { recursive: true, force: true })
  })
  await tab.setViewportSize({ width: 1600, height: 800 })

  const visible = (selector: string) =>
    tab.$$eval(selector, els => els.filter(e => (e as HTMLElement).offsetParent !== null).map(e => e.textContent!.trim()).sort())
  const shown = () => visible('.wp-board[data-board=state] .wp-board-card .wp-board-title')
  const chats = () => visible('.wp-board[data-board=state] .wp-convo .wp-convo-last')
  const said = () => tab.locator('.wp-filter-button[data-wp-filter=servers]').textContent()
  const query = () => new URL(tab.url()).searchParams.get('servers')
  const boxes = () => tab.$$eval('.wp-filter-menu[data-wp-filter=servers] input[type=checkbox]', bs => bs.map(x => `${(x as HTMLInputElement).value}:${(x as HTMLInputElement).checked}`))
  const kept = () => tab.evaluate(() => localStorage.getItem('wp-overview-servers'))
  const ALL = ['Box todo', 'Local mini', 'Remote plan']

  // the board up, the other machine's project on it
  await tab.goto(`${base}/`)
  await becomes(shown, ALL, undefined, 15000)
  await becomes(chats, ['hello from mini'])
  await becomes(said, 'Servers: all ▾')

  // the bar: the search, Labels ▾, Servers ▾ and the layout's select on one row, the same gap between each
  const bar = await tab.$$eval('.wp-board-search-box, .wp-filter-button[data-wp-filter=labels], .wp-filter-button[data-wp-filter=servers], .wp-board-view-box', els =>
    els.map(el => el.getBoundingClientRect()).map(r => ({ top: Math.round(r.top), left: r.left, right: r.right })),
  )
  assert.equal(bar.length, 4)
  assert.equal(new Set(bar.map(r => r.top)).size, 1, `one row: ${JSON.stringify(bar)}`)
  const gaps = bar.slice(1).map((r, i) => Math.round(r.left - bar[i]!.right))
  assert.equal(new Set(gaps).size, 1, `one gap: ${gaps}`)

  // the menu: a row for the root and one a remote, the ssh remote's dot at the end, the root's empty slot as wide
  await tab.click('.wp-filter-button[data-wp-filter=servers]')
  await becomes(() => tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row .wp-label').allTextContents(), ['root', 'mini'])
  await becomes(() => tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-count').allTextContents(), ['2 pads', '1 pad'])
  await becomes(() => tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row').nth(1).getAttribute('data-state'), 'up')
  const ends = await tab.$$eval('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row > :last-child', els => els.map(e => Math.round(e.getBoundingClientRect().right)))
  assert.equal(new Set(ends).size, 1, `the dots line up: ${ends}`)
  // under its button, by anchor positioning
  const [button, menu] = await Promise.all([
    tab.locator('.wp-filter-button[data-wp-filter=servers]').boundingBox(),
    tab.locator('.wp-filter-menu[data-wp-filter=servers]').boundingBox(),
  ])
  assert.ok(menu!.y >= button!.y + button!.height && menu!.y < button!.y + button!.height + 12, `under the button: ${JSON.stringify({ button, menu })}`)
  assert.ok(Math.abs(menu!.x - button!.x) < 1, `its left edge at the button's: ${JSON.stringify({ button, menu })}`)

  // a box unticked: that server's pages and chats go, the address and the button say what's left
  await tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row', { hasText: 'mini' }).locator('input').click()
  await becomes(shown, ['Box todo', 'Local mini'])
  await becomes(chats, [])
  await becomes(said, 'Servers: root ▾')
  assert.equal(query(), 'root')
  await becomes(kept, '["root"]')
  // the view by project as well
  await tab.keyboard.press('Escape')
  await tab.selectOption('select.wp-board-view', 'project')
  await becomes(() => visible('.wp-board[data-board=project] .wp-board-card .wp-board-title'), ['Box todo', 'Local mini'])
  await tab.selectOption('select.wp-board-view', 'state')

  // "only": that server alone
  await tab.click('.wp-filter-button[data-wp-filter=servers]')
  await tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row', { hasText: 'mini' }).hover()
  await tab.locator('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row', { hasText: 'mini' }).locator('.wp-filter-only').click()
  await becomes(shown, ['Remote plan'])
  await becomes(boxes, ['root:false', 'mini:true'])
  await becomes(said, 'Servers: mini ▾')
  assert.equal(query(), 'mini')

  // None: nothing, said so; All: everything, the address bare again
  await tab.click('.wp-filter-menu[data-wp-filter=servers] button[data-wp-pick=none]')
  await becomes(shown, [])
  await becomes(said, 'Servers: none ▾')
  assert.equal(query(), '')
  await becomes(() => tab.locator('.wp-board-column[data-wp-none]:not([hidden])').first().isVisible(), true)
  await tab.click('.wp-filter-menu[data-wp-filter=servers] button[data-wp-pick=all]')
  await becomes(shown, ALL)
  await becomes(said, 'Servers: all ▾')
  assert.equal(query(), null)
  await becomes(kept, null)

  // kept for the next visit: the bare address opens as it was left, and says it
  await tab.click('.wp-filter-menu[data-wp-filter=servers] .wp-filter-row:has-text("mini") .wp-filter-only', { force: true })
  await becomes(shown, ['Remote plan'])
  await tab.goto(`${base}/`)
  await becomes(shown, ['Remote plan'], undefined, 15000)
  await becomes(query, 'mini')
  await becomes(said, 'Servers: mini ▾')
  // an address that names servers wins over what was kept, and doesn't replace it
  await tab.goto(`${base}/?servers=root`)
  await becomes(shown, ['Box todo', 'Local mini'], undefined, 15000)
  await becomes(kept, '["mini"]')
  await tab.goto(`${base}/?servers=root,mini`)
  await becomes(shown, ALL, undefined, 15000)
  await becomes(said, 'Servers: all ▾')
  assert.equal(query(), null)
  // All, picked: nothing kept any more
  await tab.click('.wp-filter-button[data-wp-filter=servers]')
  await tab.click('.wp-filter-menu[data-wp-filter=servers] button[data-wp-pick=all]')
  await becomes(kept, null)
  await tab.keyboard.press('Escape')

  // another machine's card: `mini:` before its project, in its entry's colour; a local card plain
  const card = (title: string) => tab.locator('.wp-board[data-board=state] .wp-board-card', { hasText: title })
  await becomes(() => card('Remote plan').locator('.wp-board-project').textContent(), 'mini:develop')
  await becomes(() => card('Local mini').locator('.wp-board-project').textContent(), 'mini-2')
  // no bar on the card's edge: only its `mini:` takes the entry's colour
  await becomes(() => card('Remote plan').evaluate(el => getComputedStyle(el).boxShadow), 'none')
  const host = card('Remote plan').locator('.wp-board-host')
  await becomes(() => host.textContent(), 'mini:')
  const colour = (el: Element) => getComputedStyle(el).color
  await becomes(async () => (await host.evaluate(colour)) !== (await card('Remote plan').locator('.wp-board-project').evaluate(colour)), true, 'mini: in its own colour')
  await becomes(() => card('Local mini').locator('.wp-board-host').count(), 0)
  // the path a column beside `mini:`: where it folds, it folds under itself
  const [hostBox, pathBox] = await Promise.all([host.boundingBox(), card('Remote plan').locator('.wp-board-path').boundingBox()])
  assert.ok(pathBox!.x > hostBox!.x + hostBox!.width, `the path right of mini: ${JSON.stringify({ hostBox, pathBox })}`)
  // by project, the column's bar only names it, its `mini:` in the same colour
  await tab.selectOption('select.wp-board-view', 'project')
  const head = tab.locator('.wp-board[data-board=project] .wp-board-head:has(.wp-board-host)')
  await becomes(() => head.locator('.wp-board-host').evaluate(colour), await host.evaluate(colour))
  await becomes(() => head.locator('.wp-count-pill, .wp-window-state').count(), 0)
  await tab.selectOption('select.wp-board-view', 'state')

  // in: another machine's path has its host and a colon first; a local path is never it
  await tab.goto(`${base}/?in=mini:rg/develop`)
  await becomes(shown, ['Remote plan'], undefined, 15000)
  await becomes(() => tab.locator('.wp-board-token[data-wp-token=in]').textContent(), 'in:mini:rg/develop×')
  await tab.goto(`${base}/?in=mini:`)
  await becomes(shown, ['Remote plan'], undefined, 15000)
  await tab.goto(`${base}/?in=mini`)
  await becomes(shown, [], undefined, 15000)
  await tab.goto(`${base}/?in=mini-2`)
  await becomes(shown, ['Local mini'], undefined, 15000)
  // typed in the search
  await tab.goto(`${base}/`)
  await becomes(shown, ALL, undefined, 15000)
  await tab.click('.wp-board-search')
  await tab.keyboard.type('in:mini:rg')
  await tab.keyboard.press('Enter')
  await becomes(shown, ['Remote plan'])
  assert.equal(new URL(tab.url()).searchParams.get('in'), 'mini:rg')
  assert.deepEqual(errors, [])
})
