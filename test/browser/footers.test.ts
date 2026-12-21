// Footers are one line, and the parts of a line are laid out, not separated: the overview's footer
// (version, boxed, config path), a project's page list and its folder listing. At 900px wide and at
// 420px, every part of a footer sits on the one line, the path being what is cut; no mark between parts.
// A shared server in-process (src/hub.ts) over a throwaway machine folder with a long path.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright-core'
import { createHub } from '../../src/hub.ts'
import { becomes, browser, project as makeProject } from './project.ts'

test('footers: one line at 900px and narrower, the path shortened, no separator between parts', { timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-footers-')))
  const file = path.join(root, 'jobs', 'asks', '.workpad', 'pages', 'plan.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '# Plan\n')
  // a long path to the config, so that the footer has more than a line of words
  const machine = path.join(root, 'a-machine-folder-with-quite-a-long-name', 'and-another-one-below-it-to-be-sure')
  fs.mkdirSync(machine, { recursive: true })
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/jobs/*'] } } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  // a project served alone: its folder listing ends in a footer
  const proj = await makeProject({ pages: { p: '# P\n' } })
  const { browser: b, page: tab, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
    hub.close()
    server.closeAllConnections()
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  /** The footer's parts: where each sits, whether any is wider than the footer, and what it says. */
  const footer = (page: Page) =>
    page.evaluate(() => {
      const line = document.querySelector<HTMLElement>('.wp-meta > .wp-parts[data-line]')
      if (!line) return null
      const box = line.getBoundingClientRect()
      const parts = [...line.querySelectorAll<HTMLElement>(':scope > .wp-part')].map(p => p.getBoundingClientRect())
      return {
        tops: parts.map(p => Math.round(p.top)),
        spill: parts.some(p => p.right > box.right + 1),
        count: parts.length,
        text: line.textContent ?? '',
      }
    })
  const oneLine = async (page: Page, what: string, parts: number) => {
    await becomes(async () => (await footer(page))?.count, parts, `${what}: its parts`)
    const f = (await footer(page))!
    assert.equal(new Set(f.tops).size, 1, `${what}: all parts on one line (tops ${f.tops})`)
    assert.equal(f.spill, false, `${what}: nothing runs past the footer`)
    assert.doesNotMatch(f.text, /[·•|]/, `${what}: no separator drawn in the text`)
    const marks = await page.evaluate(() =>
      [...document.querySelectorAll('.wp-meta, .wp-meta *')].flatMap(el =>
        ['::before', '::after'].map(p => getComputedStyle(el, p).content).filter(c => /[·•|]/.test(c)),
      ),
    )
    assert.deepEqual(marks, [], `${what}: no separator drawn by CSS`)
  }

  for (const width of [900, 420]) {
    await tab.setViewportSize({ width, height: 700 })
    // the overview: workpad, boxed, config
    await tab.goto(`${base}/`)
    await oneLine(tab, `overview at ${width}`, 3)
    await becomes(() => tab.locator('.wp-meta > .wp-parts dt').allTextContents(), ['workpad', 'boxed', 'config'])
    // a project's folder listing: its file and page id. The listing needs the project's token: signed
    // in as the command line's link does
    const alone = new URL(proj.url('p')).origin
    const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
    await tab.goto(proj.url(`_/auth?token=${token}&to=/-/`))
    await tab.goto(`${alone}/-/`)
    await oneLine(tab, `folder at ${width}`, 2)
    await becomes(() => tab.locator('.wp-meta > .wp-parts dt').allTextContents(), ['file', 'id'])
  }
  assert.deepEqual(errors, [])
})
