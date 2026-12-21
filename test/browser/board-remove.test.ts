// The overview's ⋯ on a page's card: a dialog that archives the page (picked when it opens) or
// deletes it for good, its button following the choice. A shared server in-process (src/hub.ts)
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

test('overview: ⋯ opens the dialog, Archive picked, the button follows the choice, Cancel and Esc close, the card goes', { timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-board-remove-')))
  const pages = path.join(root, 'jobs/asks/.workpad/pages')
  fs.mkdirSync(pages, { recursive: true })
  fs.writeFileSync(path.join(pages, 'old.md'), '# Old plan\n')
  fs.writeFileSync(path.join(pages, 'spent.md'), '# Spent\n')
  fs.writeFileSync(path.join(pages, 'stays.md'), '# Stays\n')
  const machine = path.join(root, 'machine')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/jobs/*'] } } }))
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
  const open = async (title: string) => {
    await card(title).hover()
    await card(title).locator('button.wp-board-more').click()
    await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), true)
  }

  // shown on hover only
  await becomes(() => card('Old plan').locator('.wp-board-more').evaluate(el => getComputedStyle(el).opacity), '0')
  await open('Old plan')
  await becomes(() => dialog.locator('.wp-remove-title').textContent(), 'Remove “Old plan”?')
  await becomes(() => dialog.locator('input[value=archive]').isChecked(), true)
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
  await dialog.locator('label', { hasText: 'Delete for good' }).click()
  await becomes(() => go.textContent(), 'Delete')
  await becomes(() => go.evaluate(el => getComputedStyle(el).backgroundColor), bad)
  await dialog.locator('label', { hasText: 'Archive' }).click()
  await becomes(() => go.textContent(), 'Archive')

  // Cancel and Esc close it, nothing done; opened again, Archive is picked again
  await dialog.locator('button', { hasText: 'Cancel' }).click()
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)
  await open('Old plan')
  await dialog.locator('label', { hasText: 'Delete for good' }).click()
  await tab.keyboard.press('Escape')
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)
  await open('Old plan')
  await becomes(() => dialog.locator('input[value=archive]').isChecked(), true)
  assert.ok(fs.existsSync(path.join(pages, 'old.md')))

  // without the project's token: refused, said in the dialog, the page stays
  await go.click()
  await becomes(() => dialog.locator('.wp-remove-error').textContent(), 'This needs the project’s token: open its sign-in link first.')
  assert.ok(fs.existsSync(path.join(pages, 'old.md')))
  await tab.keyboard.press('Escape')

  // signed in: Archive keeps it in archive/, and the card leaves the overview
  const token = fs.readFileSync(path.join(root, 'jobs/asks/.workpad/token'), 'utf8').trim()
  await tab.goto(`${base}/box/jobs/asks/_/auth?token=${token}&to=/`)
  await tab.goto(`${base}/`)
  await open('Old plan')
  await go.click()
  await becomes(() => dialog.evaluate(d => (d as HTMLDialogElement).open), false)
  await becomes(() => card('Old plan').count(), 0)
  assert.ok(!fs.existsSync(path.join(pages, 'old.md')))
  await becomes(() => fs.readdirSync(path.join(root, 'jobs/asks/.workpad/archive')).filter(f => f.startsWith('old-')).length, 1)

  // Delete: gone, nothing kept
  await open('Spent')
  await dialog.locator('label', { hasText: 'Delete for good' }).click()
  await go.click()
  await becomes(() => card('Spent').count(), 0)
  assert.ok(!fs.existsSync(path.join(pages, 'spent.md')))
  assert.deepEqual(fs.readdirSync(path.join(root, 'jobs/asks/.workpad/archive')).filter(f => f.startsWith('spent')), [])
  await becomes(() => card('Stays').count(), 1)
  assert.deepEqual(errors.filter(e => !e.includes('403')), [])
})
