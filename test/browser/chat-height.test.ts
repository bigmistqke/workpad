// A long chat doesn't take over the page: its messages grow to a greatest height (the chat plugin's
// `maxHeight`, or the block's `max-height`), then scroll in their own box, opening at the newest.
// Links, the unread and new toasts reach a message scrolled out of that box; the chats no longer on
// the page have the same height.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

const SHOTS = process.env.WORKPAD_SHOTS

/** Messages in the log at once, as the agent's (`from: 'cli'`) or the reader's, alternating. */
function seed(proj: Project, page: string, chat: string, n: number) {
  const lines = Array.from({ length: n }, (_, i) =>
    JSON.stringify({
      id: `m${i}`,
      ts: new Date(Date.now() - (n - i) * 1000).toISOString(),
      page,
      type: 'chat:message',
      data: {
        chat,
        text: `Message ${i}: a line of talk, long enough to wrap once or twice in the chat's column on a page.`,
      },
      ...(i % 2 ? {} : { from: 'cli' }),
    }),
  )
  fs.appendFileSync(path.join(proj.dir, '.workpad', 'events.ndjson'), lines.join('\n') + '\n')
}

/** The box a chat's messages scroll in: how tall, how far scrolled, and how far from its end. */
const box = (page: Page, chat: string) =>
  page.$eval(`[data-chat=${chat}] .wp-chat-messages`, el => ({
    height: el.clientHeight,
    content: el.scrollHeight,
    top: el.scrollTop,
    fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight,
    maxHeight: getComputedStyle(el).maxHeight,
  }))

/** Whether a message shows in its chat's box: inside its edges, not scrolled out. */
const showsInBox = (page: Page, id: string) =>
  page.$eval(`[id="message:${id}"]`, el => {
    const r = el.getBoundingClientRect()
    const b = el.closest('.wp-chat-messages')!.getBoundingClientRect()
    return r.bottom > b.top + 1 && r.top < b.bottom - 1
  })

test(
  'a long chat scrolls in its own box at its newest message, and follows new ones only from the end',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\nAbove.\n\n:::chat{name=talk}\nTalk here:\n:::\n\nBelow.\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    seed(proj, 'p', 'talk', 24)
    await page.setViewportSize({ width: 1000, height: 900 })
    await page.goto(proj.url('p'))
    await until('the messages', () =>
      page
        .locator('[data-chat=talk] .wp-chat-message')
        .count()
        .then(n => n === 24 || null),
    )
    // the default: 28rem, the window being tall enough for it
    const first = await box(page, 'talk')
    assert.equal(first.maxHeight, '448px')
    assert.ok(first.content > first.height + 200, 'more than fits: it scrolls')
    await until('at its newest', async () => (await box(page, 'talk')).fromEnd < 4 || null)
    assert.ok(await showsInBox(page, 'm23'), 'the newest shows')
    assert.equal(await showsInBox(page, 'm0'), false, 'the oldest is scrolled out')
    // the box to write in stays below the messages, outside their box
    assert.equal(await page.locator('[data-chat=talk] .wp-chat-messages textarea').count(), 0)
    // WORKPAD_SHOTS=<folder>: a picture of it there, with its scrollbar beside the column
    if (SHOTS) {
      const r = (await page.locator('[data-chat=talk]').boundingBox())!
      await page.screenshot({
        path: path.join(SHOTS, 'long-chat.png'),
        clip: { x: r.x - 32, y: r.y - 60, width: r.width + 64, height: r.height + 100 },
      })
    }

    // at the end, a new message keeps it there
    proj.cli(
      'append',
      '--page',
      'p',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: 'one more' }),
    )
    await page.locator('[data-chat=talk] .wp-chat-message', { hasText: 'one more' }).waitFor()
    await until('still at its end', async () => (await box(page, 'talk')).fromEnd < 4 || null)
    const last = proj.events().at(-1)!.id as string
    assert.ok(await showsInBox(page, last))

    // scrolled up to read, a new message leaves the reader where they are
    await page.$eval('[data-chat=talk] .wp-chat-messages', el => (el.scrollTop = 100))
    await page.waitForTimeout(200)
    proj.cli(
      'append',
      '--page',
      'p',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: 'and another' }),
    )
    await page.locator('[data-chat=talk] .wp-chat-message', { hasText: 'and another' }).waitFor()
    await page.waitForTimeout(500)
    assert.equal((await box(page, 'talk')).top, 100, 'not moved')

    // the reader's own message goes to the end, wherever they were
    await page.fill('[data-chat=talk] textarea', 'mine')
    await page.press('[data-chat=talk] textarea', 'Enter')
    await page.locator('[data-chat=talk] .wp-chat-message[data-from=you]', { hasText: 'mine' }).waitFor()
    await until('at the end again', async () => (await box(page, 'talk')).fromEnd < 4 || null)
    assert.deepEqual(errors, [])
  },
)

test(
  'a link to a message, the unread and the new toasts reach one scrolled out of its chat’s box',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n\n' + 'Text after.\n\n'.repeat(40) } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    seed(proj, 'p', 'talk', 24)
    await page.setViewportSize({ width: 1000, height: 900 })

    // a link to the oldest: its box scrolls to it
    await page.goto(proj.url('p') + '#message:m2')
    await until('the linked message shows in the box', () => showsInBox(page, 'm2').catch(() => null))
    await page.waitForTimeout(800)
    assert.ok(await showsInBox(page, 'm2'), 'and stays shown as the messages settle')

    // the agent's messages scrolled out of the box are unread: its toast goes to them
    await page.$eval('[data-chat=talk] .wp-chat-messages', el => (el.scrollTop = el.scrollHeight))
    const unread = page.locator('[data-toast=unread]')
    await unread.waitFor({ state: 'visible' })
    await unread.click()
    const target = await until('a message brought into the box', () =>
      page.evaluate(() => {
        const box = document.querySelector('[data-chat=talk] .wp-chat-messages')!.getBoundingClientRect()
        return (
          [...document.querySelectorAll<HTMLElement>('[data-chat=talk] [data-wp-message]')].find(el => {
            const r = el.getBoundingClientRect()
            return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.top > 0 && r.bottom < innerHeight
          })?.dataset.wpMessage ?? null
        )
      }),
    )
    assert.ok(target)

    // an edited message scrolled out of the box is new: the toast for it says which way, and goes there
    await page.$eval('[data-chat=talk] .wp-chat-messages', el => (el.scrollTop = el.scrollHeight))
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForTimeout(300)
    proj.cli('edit', 'm0', '--data', JSON.stringify({ text: 'Message 0, edited' }))
    const up = page.locator('[data-toast=new-up]')
    await until('the edit is new, above in the box', async () =>
      (await up.isVisible()) && /new \(1\)/.test((await up.textContent()) ?? '') ? true : null,
    )
    await up.click()
    await until('the edited message shows in the box', () => showsInBox(page, 'm0').catch(() => null))
    await until('and is seen', () =>
      page.$eval(
        '[id="message:m0"] .wp-chat-bubble',
        el => !el.classList.contains('wp-new') || el.classList.contains('wp-new-seen') || null,
      ),
    )
    assert.deepEqual(errors, [])
  },
)

test('the height is the project’s or the block’s; none lets the chat grow', { timeout: 60000 }, async t => {
  const proj = await project({
    config: `import chat from '@bigmistqke/workpad/chat'\nexport default { plugins: [chat({ maxHeight: '15rem' })] }\n`,
    pages: {
      p: '# P\n\n:::chat{name=a}\n:::\n\n:::chat{name=b max-height=200}\n:::\n\n:::chat{name=c max-height=none}\n:::\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (const chat of ['a', 'b', 'c']) seed(proj, 'p', chat, 12)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  await until('the messages', () =>
    page
      .locator('.wp-chat-message')
      .count()
      .then(n => n === 36 || null),
  )
  assert.equal((await box(page, 'a')).maxHeight, '240px', "the project's")
  assert.equal((await box(page, 'b')).maxHeight, '200px', "the block's, in pixels")
  const c = await box(page, 'c')
  assert.equal(c.maxHeight, 'none')
  assert.equal(c.content, c.height, 'no limit: it grows')
  // `max-height` is an attribute the block reads; a height that is none is said, not taken
  const good = proj.run(['check', 'p'])
  assert.doesNotMatch(good.stdout + good.stderr, /max-height/)
  proj.page('q', '# Q\n\n:::chat{name=d max-height=tall}\n:::\n')
  const bad = proj.run(['check', 'q'])
  assert.match(bad.stdout + bad.stderr, /max-height "tall" is no height/)
  assert.deepEqual(errors, [])
})

test('maxHeight: false in the config: no chat is held to a height', { timeout: 60000 }, async t => {
  const proj = await project({
    config: `import chat from '@bigmistqke/workpad/chat'\nexport default { plugins: [chat({ maxHeight: false })] }\n`,
    pages: { p: '# P\n\n:::chat{name=a}\n:::\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  seed(proj, 'p', 'a', 24)
  await page.goto(proj.url('p'))
  await until('the messages', () =>
    page
      .locator('.wp-chat-message')
      .count()
      .then(n => n === 24 || null),
  )
  const a = await box(page, 'a')
  assert.equal(a.maxHeight, 'none')
  assert.equal(a.content, a.height)
  assert.deepEqual(errors, [])
})

test(
  'a chat no longer on the page scrolls in a box of the same height, opening at its newest',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\nNo chat here.\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    seed(proj, 'p', 'gone', 24)
    await page.setViewportSize({ width: 1000, height: 900 })
    await page.goto(proj.url('p'))
    await page.waitForSelector('.wp-orphans details')
    await page.click('.wp-orphans summary')
    const list = page.locator('.wp-orphan[data-chat=gone] .wp-orphan-messages')
    const measure = () =>
      list.evaluate(el => ({
        maxHeight: getComputedStyle(el).maxHeight,
        fits: el.scrollHeight <= el.clientHeight,
        fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight,
        top: el.scrollTop,
      }))
    await until('opened at its newest', async () => (await measure()).fromEnd < 4 || null)
    const m = await measure()
    assert.equal(m.maxHeight, '448px')
    assert.equal(m.fits, false)
    // scrolled up, a message more (the list is drawn anew) leaves it there
    await list.evaluate(el => (el.scrollTop = 50))
    proj.cli(
      'append',
      '--page',
      'p',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'gone', text: 'late' }),
    )
    await until('the answer shows', () =>
      page.evaluate(() => document.querySelector('.wp-orphans')!.textContent!.includes('late') || null),
    )
    assert.equal((await measure()).top, 50)
    assert.deepEqual(errors, [])
  },
)
