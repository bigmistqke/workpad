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
  // the moves only: the page's updates (a read of its messages, say) are records of their own
  const shifts = () => records().filter(r => r.kind === 'shift')
  const settled = shifts().length

  // the reader's wheel over the list: not a record (the list is turned on by focus, so focus it)
  await win.locator('[data-wp-chat-focus]').click()
  await page.waitForTimeout(800)
  const box = (await list.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(1200)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(500)
  assert.equal(shifts().length, settled, 'the reader scrolling is not recorded')

  // a script moves the list: recorded
  await page.waitForTimeout(600)
  await list.evaluate(l => (l.scrollTop = 120))
  await until('the record', () => shifts().length > settled || null, 8000)
  const mine = shifts().slice(settled)
  const r = mine.find(m => m.kind === 'shift' && m.move === 'scroller')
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
  assert.match(proj.cli('shifts'), /no records/)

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

test('shifts: what a page update rewrote for nothing is a churn record; a plain update is none', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: `# P\n\nOne.\n\n:::chat{name=talk}\n:::\n\nTwo.\n` } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  await page.context().addCookies([{ name: 'wp-token', value: token, url: proj.url('p') }])
  await page.goto(proj.url('p'))
  await page.waitForSelector('.wp-chat-window[data-chat=talk]')
  await page.evaluate(() => {
    ;(window as any).patched = 0
    document.addEventListener('wp-patched', () => (window as any).patched++)
  })
  const file = path.join(proj.dir, '.workpad', 'shifts', 'shifts.ndjson')
  const records = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
  const patch = async (text: string) => {
    const before = await page.evaluate(() => (window as any).patched)
    proj.page('p', text)
    await until('patched', async () => ((await page.evaluate(() => (window as any).patched)) > before ? true : null))
    await page.waitForTimeout(700)
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await page.waitForTimeout(300)
  }

  // plain edits: nothing rewritten for nothing
  await patch(`# P\n\nOne, edited.\n\n:::chat{name=talk}\n:::\n\nTwo.\n`)
  await patch(`# P\n\nOne, edited.\n\n:::chat{name=talk}\n:::\n\nTwo, edited.\n`)
  assert.deepEqual(
    records().filter(r => r.kind === 'churn'),
    [],
  )

  // a script that sets an attribute to the value it has, after the update: churn
  await page.evaluate(() => {
    document.addEventListener('wp-patched', () => {
      const el = document.querySelector('#wp-main .wp-chat-window')!
      el.setAttribute('data-test-mark', '1')
      setTimeout(() => el.setAttribute('data-test-mark', '1'), 50)
    })
  })
  await patch(`# P\n\nOne, edited again.\n\n:::chat{name=talk}\n:::\n\nTwo, edited.\n`)
  const churn = records().filter(r => r.kind === 'churn')
  assert.equal(churn.length, 1, JSON.stringify(records()))
  assert.equal(churn[0].page, 'p')
  assert.ok(Array.isArray(churn[0].cause.moved) && Array.isArray(churn[0].cause.added))
  const item = churn[0].items.find((i: any) => i.what === 'attr:data-test-mark')
  assert.ok(item && item.count === 1 && /chat=talk/.test(item.where), JSON.stringify(churn[0].items))

  const out = proj.cli('shifts', '--kind', 'churn')
  assert.match(out, /1x attr:data-test-mark/)
  assert.doesNotMatch(proj.cli('shifts', '--kind', 'shift'), /churn/)
})

test('shifts: a page update while the reader types is an update record, with the calls that scrolled around it', { timeout: 90000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { p: `# P\n\n${filler}\n\n:::form{name=q}\nWhich?\n\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n${filler}\n` },
  })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  await page.context().addCookies([{ name: 'wp-token', value: token, url: proj.url('p') }])
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const box = page.locator('.wp-chat-window[data-chat=q] textarea')
  await box.waitFor()
  await box.evaluate(el => scrollBy(0, el.getBoundingClientRect().top - innerHeight / 2))
  await page.waitForTimeout(2000)
  await box.click()
  await page.keyboard.type('half a mess')
  const file = path.join(proj.dir, '.workpad', 'shifts', 'shifts.ndjson')
  const records = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])

  // a script that scrolls the page as the update lands: its call shows in the record, with its stack
  await page.evaluate(() => {
    document.addEventListener('wp-patched', function jump() {
      document.removeEventListener('wp-patched', jump)
      setTimeout(function scrollsOnUpdate() {
        scrollTo(0, 0)
      }, 50)
    })
  })
  proj.page('p', `# P\n\n${filler}\n\n:::form{name=q}\nWhich one?\n\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n${filler}\n`)
  await page.keyboard.type('age')
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const update = await until('the update record', () => records().find(r => r.kind === 'update' && r.trigger === 'patch') ?? null, 8000)
  assert.equal(update.page, 'p')
  assert.ok(update.before.scrollY > 100, JSON.stringify(update.before))
  assert.equal(update.before.focus?.tag, 'textarea', JSON.stringify(update.before))
  assert.equal(update.before.focus.form, 'q')
  assert.equal(update.before.focus.chat, 'q')
  assert.equal(update.after.focus?.tag, 'textarea', 'the focus is on the box after the patch')
  assert.equal(typeof update.before.top, 'number', "the top of the box's window")
  assert.equal(update.at500.scrollY, 0, 'the page moved to its top by then')
  assert.equal(typeof update.input, 'number', 'while typing')
  const call = update.calls.find((c: any) => c.what === 'window.scrollTo')
  assert.ok(call, JSON.stringify(update.calls))
  assert.equal(call.delta, -update.before.scrollY)
  assert.ok(call.stack.some((f: string) => f.includes('scrollsOnUpdate')), JSON.stringify(call.stack))
  const scroll = update.scrolls.find((s: any) => s.to === 0)
  assert.ok(scroll && scroll.explained, JSON.stringify(update.scrolls))

  // an agent's message in the form's chat: an update of its own
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'q', text: 'A reply.' }))
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const message = await until('the message record', () => records().find(r => r.kind === 'update' && r.trigger === 'chat:message') ?? null, 8000)
  assert.equal(message.detail.chat, 'q')

  const out = proj.cli('shifts', '--kind', 'update')
  assert.match(out, /update: patch/)
  assert.match(out, /PAGE MOVED -\d+/)
  assert.match(out, /call \+\d+ms window\.scrollTo/)
  assert.match(out, /scrollsOnUpdate/)
  assert.match(out, /update: chat:message \(chat q\)/)
  assert.doesNotMatch(out, /churn after/)
})
