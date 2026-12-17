// The overview narrowed to a path (`?in=`): a path above projects on the shared server is sent to
// the overview with `?in=<path>` (src/hub.ts), which shows only what is in the projects at that path
// or under it, by whole folders, as an `in:` token in the search, together with the labels picked; its ×, and
// Backspace in the empty field, take it off, and the address with it. `in:<path>` typed and Enter
// makes it. A shared server in-process (src/hub.ts) over a throwaway machine folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub } from '../../src/hub.ts'
import { becomes, browser } from './project.ts'

test('overview in: a path above projects goes to the overview narrowed to it, shown as a token that × and Backspace take off', { timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-in-')))
  const page = (rel: string, name: string, text: string) => {
    const file = path.join(root, rel, '.workpad', 'pages', `${name}.md`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  // `ab` starts with `a` and is not under it; a label on two pages, to narrow by it and the path at once
  // (another in use, so `todo` picked is not all of them)
  page('a/x', 'page', '---\nlabels: [todo]\n---\n# In x\n')
  page('a/y', 'page', '---\nlabels: [later]\n---\n# In y\n')
  page('ab/z', 'page', '---\nlabels: [todo]\n---\n# In z\n')
  const machine = path.join(root, 'machine')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/a/*', '~/ab/*'] } } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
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
    fs.rmSync(root, { recursive: true, force: true })
  })
  await tab.setViewportSize({ width: 1600, height: 800 })
  const shown = () =>
    tab.$$eval('.wp-board[data-board=state] .wp-board-card', cards =>
      cards.filter(c => (c as HTMLElement).offsetParent !== null).map(c => c.querySelector('.wp-board-title')!.textContent!)
        .sort(),
    )
  const tokens = () => tab.locator('.wp-board-search-box .wp-board-token').allTextContents()
  const query = (name: string) => new URL(tab.url()).searchParams.get(name)

  // the whole board first, to read the projects' paths off its cards
  await tab.goto(`${base}/`)
  await becomes(async () => (await shown()).length, 3)
  const bases = await tab.$$eval('.wp-board[data-board=state] .wp-board-card', cards => cards.map(c => (c as HTMLElement).dataset.wpBase!))
  const under = bases.find(x => x.endsWith('/x'))!.replace(/\/x$/, '').slice(1)
  assert.ok(bases.some(x => x.startsWith(`/${under}/y`)), `y is under ${under}: ${bases}`)

  // the path above two projects: sent to the overview with ?in=, the other parameters kept
  await tab.goto(`${base}/${under}/?columns=state`)
  assert.equal(query('in'), under)
  assert.equal(query('columns'), 'state')
  await becomes(tokens, [`in:${under}×`])
  await becomes(shown, ['In x', 'In y'])

  // a label picked as well: both narrowing
  await tab.goto(`${base}/${under}?labels=todo`)
  assert.equal(query('in'), under)
  await becomes(tokens, [`in:${under}×`])
  await becomes(shown, ['In x'])
  // × on the path's token: the label stays, the path gone from the address
  await tab.click('.wp-board-token[data-wp-token=in] button')
  await becomes(tokens, [])
  await becomes(shown, ['In x', 'In z'])
  assert.equal(query('in'), null)
  assert.equal(query('labels'), 'todo')

  // typed: `in:<path>` and Enter is a token, the text gone from the field
  await tab.click('.wp-board-search')
  await tab.keyboard.type(`in:${under}`)
  await tab.keyboard.press('Enter')
  await becomes(tokens, [`in:${under}×`])
  await becomes(() => tab.inputValue('.wp-board-search'), '')
  await becomes(shown, ['In x'])
  assert.equal(query('in'), under)
  // Backspace in the empty field takes the path's token off; the label stays picked
  await tab.keyboard.press('Backspace')
  await becomes(tokens, [])
  assert.equal(query('in'), null)
  await becomes(shown, ['In x', 'In z'])
  await tab.click('.wp-filter-button[data-wp-filter=labels]')
  await tab.click('.wp-filter-menu[data-wp-filter=labels] button[data-wp-pick=all]')
  await tab.keyboard.press('Escape')
  await becomes(async () => (await shown()).length, 3)

  // by whole folders: `a` has a/x and a/y, not ab/z
  const top = under.split('/').slice(0, -1).join('/') + '/a'
  await tab.goto(`${base}/?in=${top}`)
  await becomes(shown, ['In x', 'In y'])
  // the by-project layout follows the path as well
  await tab.selectOption('select.wp-board-view', 'project')
  await becomes(
    () => tab.$$eval('.wp-board[data-board=project] .wp-board-card', cs => cs.filter(c => (c as HTMLElement).offsetParent !== null).length),
    2,
  )
  assert.deepEqual(errors, [])
})
