// The shifts plugin records a scroll move the reader did not make, with its cause, and none for
// the reader's own scrolling; `workpad shifts` shows it; and the log stays untouched.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import shifts from '@bigmistqke/workpad/shifts'
export default defineConfig({ plugins: [shifts()] })
`
const filler = Array.from({ length: 30 }, (_, i) => `Text ${i}.`).join('\n\n')

test('shifts: a scroll move without input is recorded with its cause, the reader\'s own is not', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: `# P\n\n${filler}\n\n:::chat{name=talk}\n:::\n\n${filler}\n` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 40; i++)
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: `Message ${i}.\n\nSecond ${i}.` }))
  const eventsBefore = proj.events().length
  // the reader's browser has the project's token, from the link the command line opened
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  await page.context().addCookies([{ name: 'wp-token', value: token, url: proj.url('p') }])
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const list = win.locator('.wp-chat-messages').first()
  await until('its messages', async () => (await win.locator('.wp-chat-message').count()) === 40 || null)
  await list.scrollIntoViewIfNeeded()
  await page.waitForTimeout(2500)
  const file = path.join(proj.dir, '.workpad', 'shifts', 'shifts.ndjson')
  const records = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
  const settled = records().length

  // the reader's wheel over the list: not a record (the list is turned on by focus, so focus it)
  await win.locator('[data-wp-chat-focus]').click()
  await page.waitForTimeout(800)
  const box = (await list.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(1200)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(500)
  assert.equal(records().length, settled, 'the reader scrolling is not recorded')

  // a script moves the list: recorded
  await page.waitForTimeout(600)
  await list.evaluate(l => (l.scrollTop = 120))
  await until('the record', () => records().length > settled || null, 8000)
  const mine = records().slice(settled)
  const r = mine.find(m => m.kind === 'scroller')
  assert.ok(r, JSON.stringify(mine))
  assert.equal(r.page, 'p')
  assert.equal(r.chat, 'talk')
  assert.equal(r.to, 120)
  assert.equal(r.focused, true)
  assert.ok(Math.abs(r.delta) > 4 && r.delta === r.to - r.from)
  assert.ok(r.viewport.w === 1000 && r.viewport.h === 800)

  // the command shows it, and --clear empties it
  const out = proj.cli('shifts')
  assert.match(out, /scroller: .*wp-chat-messages/)
  assert.match(out, /chat talk/)
  assert.match(proj.cli('shifts', '--clear'), /cleared/)
  assert.match(proj.cli('shifts'), /no shifts recorded/)

  // the page says what a patch did to its blocks: a paragraph added above the chat is a new block
  await page.evaluate(() => {
    ;(window as any).patched = []
    document.addEventListener('wp-patched', e => (window as any).patched.push((e as CustomEvent).detail))
  })
  proj.page('p', `# P\n\nAdded above.\n\n${filler}\n\n:::chat{name=talk}\n:::\n\n${filler}\n`)
  const detail = await until('wp-patched', () => page.evaluate(() => (window as any).patched[0] ?? null))
  assert.ok(detail.added.length >= 1, JSON.stringify(detail))
  assert.ok(Array.isArray(detail.moved) && Array.isArray(detail.removed))

  // never in the log
  assert.equal(JSON.stringify(proj.events().slice(eventsBefore)).includes('shift'), false)
})
