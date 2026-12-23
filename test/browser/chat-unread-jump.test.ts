// The unread toast goes to the message itself: a chat message unread lands at the top of the view,
// under the header, and lit up a moment, not just its chat.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, until, type Project } from './project.ts'

/** Messages in the log, the agent's and the reader's alternating; all the agent's read but `unread`. */
function seed(proj: Project, page: string, chat: string, n: number, unread: string) {
  const ts = (i: number) => new Date(Date.now() - (n + 1 - i) * 1000).toISOString()
  const events: Record<string, unknown>[] = Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    ts: ts(i),
    pad: page,
    type: 'chat:message',
    data: {
      chat,
      text: `Message ${i}: a line of talk, long enough to wrap once or twice in the chat's column on a page.`,
    },
    ...(i % 2 ? {} : { from: 'cli' }),
  }))
  const read = events.filter(e => e.from === 'cli' && e.id !== unread).map(e => e.id)
  events.push({ id: 'read', ts: ts(n), pad: page, type: 'workpad:flag', data: { ids: read, flag: 'seen' } })
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    events.map(e => JSON.stringify(e)).join('\n') + '\n',
  )
}

/** Where the message is in the window. */
const where = (page: Page, id: string) =>
  page.$eval(`[id="message:${id}"]`, el => {
    const r = el.getBoundingClientRect()
    return {
      inWindow: r.top >= 0 && r.bottom <= innerHeight,
      top: Math.round(r.top),
      lit: el.classList.contains('wp-flash'),
    }
  })

test('the unread toast goes to the unread message in a long chat, not to its chat', { timeout: 60000 }, async t => {
  const filler = 'Text before the chat.\n\n'.repeat(60)
  const proj = await project({
    pages: { p: `# P\n\n${filler}:::chat{name=talk}\n:::\n\n${'Text after.\n\n'.repeat(60)}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the unread one near the end of a chat longer than the window
  seed(proj, 'p', 'talk', 24, 'm20')
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('p'))
  await until('the messages', () =>
    page
      .locator('.wp-chat-message')
      .count()
      .then(n => n === 24 || null),
  )
  const toast = page.locator('[data-pill=unread]')
  await toast.waitFor({ state: 'visible' })
  await becomes(() => toast.getAttribute('aria-label'), 'unread: 1')
  await toast.click()
  const at = await until(
    'the message in view',
    async () => {
      const w = await where(page, 'm20')
      return w.inWindow ? w : null
    },
    2000,
  )
  // its chat towards the middle of the view, the page around it showing, but the message's start
  // never above the header: in view, below it
  const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
  const height = await page.evaluate(() => innerHeight)
  assert.ok(at.top >= nav + 10 && at.top < height - 40, `its start in view, under the header (${at.top}, header ${nav})`)
  assert.ok(at.lit, 'lit up, as what a jump lands on is')
  await until('read once in view', () => toast.isHidden().then(h => h || null))
  assert.deepEqual(errors, [])
})
