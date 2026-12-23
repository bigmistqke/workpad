// A hidden overview tab renders again only once it is shown: the root's server's overview costs
// seconds to render with many projects, and a tab nobody looks at needn't ask for it at each change.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub } from '../../src/hub.ts'
import { becomes, browser } from './project.ts'
import { padsFolder } from '../fixture.ts'

test('a hidden overview tab asks for no render at a change; shown, it renders with the change', { timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-board-hidden-')))
  const pads = padsFolder(path.join(root, 'jobs', 'one'))
  fs.writeFileSync(path.join(pads, 'plan.md'), '# Plan\n')
  const machine = path.join(root, 'machine')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/jobs/*'] } }))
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
  // hidden until the test shows it
  await tab.addInitScript(() =>
    Object.defineProperty(document, 'visibilityState', { get: () => (window as { shown?: boolean }).shown ? 'visible' : 'hidden' }),
  )
  let renders = 0
  tab.on('request', r => {
    if (r.url().includes('/api/wp/render')) renders++
  })
  await tab.goto(`${base}/`)
  const board = () => tab.textContent('.wp-board[data-board=state]')
  await becomes(async () => (await board())?.includes('Plan'), true)
  // live: its channel is open
  await becomes(() => tab.evaluate(() => document.documentElement.dataset.wpLive !== undefined), true)

  // what a tab asks once its channel opens (whether it missed a change while loading) is asked
  await new Promise(r => setTimeout(r, 1000))
  renders = 0
  fs.writeFileSync(path.join(pads, 'later.md'), '# Later\n')
  // told within a second or so; hidden, it doesn't ask
  await new Promise(r => setTimeout(r, 2500))
  assert.equal(renders, 0)
  await becomes(async () => (await board())?.includes('Later'), false)

  await tab.evaluate(() => {
    ;(window as { shown?: boolean }).shown = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await becomes(async () => (await board())?.includes('Later'), true)
  assert.equal(renders, 1)
  assert.deepEqual(errors, [])
})
