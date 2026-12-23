// The overview's context menu on a page's card: Archive or Delete… open a dialog that confirms
// that one, listing what still waits on the page, and archives it or deletes it for good. A server of the root in-process (src/hub.ts)
// over a throwaway machine folder with one project.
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

test('overview: the card\'s context menu opens a confirmation for Archive or Delete, listing what still waits, Cancel and Esc close, the card goes', { timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-board-remove-')))
  const pages = padsFolder(path.join(root, 'jobs/asks'))
  fs.writeFileSync(path.join(pages, 'old.md'), '# Old plan\n')
  fs.writeFileSync(path.join(pages, 'spent.md'), '# Spent\n')
  fs.writeFileSync(path.join(pages, 'stays.md'), '# Stays\n')
  fs.writeFileSync(path.join(pages, 'asks.md'), '# Asks\n\n:::form{name=pick}\nWhich?\n\n:radio[A]{name=x value=a}\n:::\n')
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
  await tab.setViewportSize({ width: 1200, height: 800 })
  await tab.goto(`${base}/`)

  const card = (title: string) => tab.locator('.wp-board[data-board=state] .wp-board-card', { hasText: title })
  const dialog = tab.locator('dialog.wp-remove')
  const go = dialog.locator('.wp-remove-go')
  const menu = tab.locator('.wp-board-menu')
  const open = async (title: string, item = 'Archive') => {
    await card(title).click({ button: 'right' })
    await becomes(() => menu.evaluate(m => m.matches(':popover-open')), true)
    await menu.locator('button', { hasText: item }).click()
    await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), true)
  }

  // the menu: Esc closes it, nothing opened
  await card('Old plan').click({ button: 'right' })
  await becomes(() => menu.evaluate(m => m.matches(':popover-open')), true)
  await tab.keyboard.press('Escape')
  await becomes(() => menu.evaluate(m => m.matches(':popover-open')), false)
  await becomes(() => dialog.count(), 0)

  // Archive: a confirmation, nothing to choose; the page waits on nothing, so no list
  await open('Old plan')
  await becomes(() => dialog.locator('.wp-remove-title').textContent(), 'Archive “Old plan”?')
  await becomes(() => dialog.locator('input').count(), 0)
  await becomes(() => dialog.locator('.wp-remove-pending').isVisible(), false)
  await becomes(() => go.textContent(), 'Archive')
  const colour = (prop: string) => tab.evaluate(p => {
    const probe = document.createElement('span')
    probe.style.color = `var(${p})`
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  }, prop)
  const accent = await colour('--accent')
  const bad = await colour('--bad')
  await becomes(() => go.evaluate(el => getComputedStyle(el).backgroundColor), accent)
  await dialog.locator('button', { hasText: 'Cancel' }).click()
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)

  // Delete…: its own confirmation, the button red; it lists the question still open on the page
  await open('Asks', 'Delete')
  await becomes(() => dialog.locator('.wp-remove-title').textContent(), 'Delete “Asks” for good?')
  await becomes(() => go.textContent(), 'Delete')
  await becomes(() => go.evaluate(el => getComputedStyle(el).backgroundColor), bad)
  await becomes(() => dialog.locator('.wp-remove-pending li').allTextContents(), ['1 question waiting for you'])
  await tab.keyboard.press('Escape')
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)
  await open('Old plan')
  assert.ok(fs.existsSync(path.join(pages, 'old.md')))

  // without the project's token: refused, said in the dialog, the page stays
  await go.click()
  await becomes(() => dialog.locator('.wp-remove-error').textContent(), 'This needs the project’s token: open its sign-in link first.')
  assert.ok(fs.existsSync(path.join(pages, 'old.md')))
  await tab.keyboard.press('Escape')

  // signed in: Archive keeps it in archive/, and the card leaves the overview
  const token = fs.readFileSync(path.join(root, 'jobs/asks/.workpad/token'), 'utf8').trim()
  await tab.goto(`${base}/asks/_/auth?token=${token}&to=/`)
  await tab.goto(`${base}/`)
  await open('Old plan')
  await go.click()
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)
  await becomes(() => card('Old plan').count(), 0)
  assert.ok(!fs.existsSync(path.join(pages, 'old.md')))
  await becomes(() => fs.readdirSync(path.join(root, 'jobs/asks/.workpad/archive')).filter(f => f.startsWith('old-')).length, 1)

  // Delete: gone, nothing kept
  await open('Spent', 'Delete')
  await go.click()
  await becomes(() => card('Spent').count(), 0)
  assert.ok(!fs.existsSync(path.join(pages, 'spent.md')))
  assert.deepEqual(fs.readdirSync(path.join(root, 'jobs/asks/.workpad/archive')).filter(f => f.startsWith('spent')), [])
  await becomes(() => card('Stays').count(), 1)
  assert.deepEqual(errors.filter(e => !e.includes('403')), [])
})
