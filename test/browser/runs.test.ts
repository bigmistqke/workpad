// Runs of messages (src/runs.ts): in a chat and in a comment thread, messages one after another
// from the same author, within five minutes of each other, show who wrote them (and when) only on
// the first; the others sit close under it, their header there for a screen reader but not shown.
// Another author, or a longer pause, starts a new run with its header shown again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { browser, project, until, type Project } from './project.ts'

/** Events written straight into the log, each `min` minutes before now. */
function seed(proj: Project, events: (Record<string, unknown> & { min: number })[]) {
  const lines = events.map(({ min, ...e }) =>
    JSON.stringify({ ...e, ts: new Date(Date.now() - min * 60_000).toISOString() }),
  )
  fs.appendFileSync(path.join(proj.dir, '.workpad', 'events.ndjson'), lines.join('\n') + '\n')
}

/** For each message in order: its header shown, its header's text (what a screen reader is told), and whether it follows. */
const heads = (page: Page, message: string, head: string) =>
  page.$$eval(
    message,
    (els, head) =>
      els.map(el => {
        const h = el.querySelector<HTMLElement>(head)!
        const r = h.getBoundingClientRect()
        return {
          shown: r.width > 1 && r.height > 1,
          text: h.textContent!.trim(),
          follows: el.hasAttribute('data-follows'),
        }
      }),
    head,
  )

test(
  'chat: one author in a row shows one header; another author or a long pause shows it again',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const msg = (id: string, min: number, agent = false) => ({
      id,
      min,
      page: 'p',
      type: 'chat:message',
      data: { chat: 'talk', text: `Message ${id}` },
      ...(agent ? { from: 'cli' } : {}),
    })
    seed(proj, [
      msg('a', 30), // you
      msg('b', 29.5), // you, half a minute later: follows
      msg('c', 29, true), // agent: a new run
      msg('d', 28.5, true), // agent again: follows
      msg('e', 20, true), // agent, after eight minutes: a new run
      msg('f', 1), // you
    ])
    await page.goto(proj.url('p'))
    await until('the messages', () =>
      page
        .locator('.wp-chat-message')
        .count()
        .then(n => n === 6 || null),
    )
    const got = await heads(page, '.wp-chat-home .wp-chat-message', '.wp-chat-head')
    assert.deepEqual(
      got.map(h => [h.shown, h.follows]),
      [
        [true, false],
        [false, true],
        [true, false],
        [false, true],
        [true, false],
        [true, false],
      ],
    )
    // the hidden header still says who wrote it, for a screen reader
    assert.match(got[1].text, /^you/)
    assert.match(got[3].text, /^agent/)
    // close under the one before: less room than between runs
    const gaps = await page.$$eval('.wp-chat-home .wp-chat-message', els =>
      els.slice(1).map((el, i) => el.getBoundingClientRect().top - els[i].getBoundingClientRect().bottom),
    )
    assert.ok(gaps[0] < gaps[1], `a follower sits closer (${gaps[0]}px) than a new run (${gaps[1]}px)`)

    // live: the reader's new message joins their run, while it is sent and once it is in the log
    await page.fill('.wp-chat-home textarea', 'And one more')
    await page.press('.wp-chat-home textarea', 'Enter')
    await until('the new message, in the run', () =>
      page.evaluate(() => {
        const all = document.querySelectorAll('.wp-chat-home .wp-chat-message')
        return (all.length === 7 && all[6].hasAttribute('data-follows')) || null
      }),
    )
    await until('confirmed, still in the run', () =>
      page.evaluate(() => {
        const last = [...document.querySelectorAll('.wp-chat-home .wp-chat-message')].at(-1)!
        return (!last.hasAttribute('data-sending') && last.hasAttribute('data-follows')) || null
      }),
    )
    // where it went, under the last message only, as before
    await until('the delivery line under the last', () =>
      page.evaluate(() => {
        const all = [...document.querySelectorAll('.wp-chat-home .wp-chat-message')]
        return (
          (all.at(-1)!.querySelector('.wp-chat-delivery') && !all.at(-2)!.querySelector('.wp-chat-delivery')) || null
        )
      }),
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'chat: two agents in one chat each show as themselves: their own name, their own run, their own colour',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // two sessions whose ids fall on different hues (authors.ts); one named, one not
    const named = 'aaaa0000-0000-0000-0000-000000000001'
    const unnamed = 'ab57c0de-0000-0000-0000-000000000002'
    const msg = (id: string, min: number, by: string) => ({
      id,
      min,
      page: 'p',
      type: 'chat:message',
      from: 'cli',
      by,
      data: { chat: 'talk', text: `Message ${id}` },
    })
    seed(proj, [
      { id: 'n', min: 31, page: '', type: 'workpad:name', from: 'cli', by: named, data: { name: 'planner' } },
      msg('a', 30, named),
      msg('b', 29.8, named), // the same agent again: follows
      msg('c', 29.6, unnamed), // another agent, right after: a new run all the same
      msg('d', 29.4, unnamed),
      msg('e', 29.2, named), // back to the first: a new run
    ])
    await page.goto(proj.url('p'))
    await until('the messages', () =>
      page
        .locator('.wp-chat-home .wp-chat-message')
        .count()
        .then(n => n === 5 || null),
    )
    const got = await heads(page, '.wp-chat-home .wp-chat-message', '.wp-chat-head')
    const names = await page.$$eval('.wp-chat-home .wp-chat-who', els => els.map(el => el.textContent!.trim()))
    assert.deepEqual(
      got.map((h, i) => [h.shown, h.follows, names[i]]),
      [
        [true, false, 'planner'],
        [false, true, 'planner'],
        [true, false, 'ab57'],
        [false, true, 'ab57'],
        [true, false, 'planner'],
      ],
    )
    // each agent has its colour, on its name and its bubble's edge; the same agent the same one
    const colours = await page.$$eval('.wp-chat-home .wp-chat-message', els =>
      els.map(el => ({
        hue: el.getAttribute('data-wp-hue'),
        name: getComputedStyle(el.querySelector('.wp-chat-who')!).color,
        edge: getComputedStyle(el.querySelector('.wp-chat-bubble')!).borderLeftColor,
      })),
    )
    assert.equal(colours[0].hue, colours[4].hue)
    assert.notEqual(colours[0].hue, colours[2].hue)
    assert.equal(colours[0].name, colours[4].name)
    assert.notEqual(colours[0].name, colours[2].name, 'two agents, two colours on their names')
    assert.notEqual(colours[0].edge, colours[2].edge, 'two agents, two colours on their bubbles')
    assert.deepEqual(errors, [])
  },
)

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`

test('comments: a thread groups one author in a row the same way', { timeout: 60000 }, async t => {
  const proj = await project({
    config: CONFIG,
    pages: { q: '# Test\n\nIntro paragraph with some words to select here.\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const base = { page: 'q' }
  seed(proj, [
    {
      ...base,
      id: 'c1',
      min: 30,
      type: 'comments:new',
      data: {
        quote: 'some words',
        before: 'Intro paragraph with ',
        after: ' to select here.',
        block: 1,
        text: 'first',
      },
    },
    // its thread: a chat born about it, which opens with it
    { ...base, id: 'b1', min: 30, type: 'chat:new', data: { chat: 'comment-c1', source: 'comments', about: 'c1' } },
    { ...base, id: 'r1', min: 29, type: 'chat:message', data: { chat: 'comment-c1', text: 'second, soon after' } },
    { ...base, id: 'r2', min: 28, type: 'chat:message', from: 'cli', data: { chat: 'comment-c1', text: 'agent' } },
    { ...base, id: 'r3', min: 10, type: 'chat:message', from: 'cli', data: { chat: 'comment-c1', text: 'agent, later' } },
  ])
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-badge')
  await page.click('.wp-comment-badge')
  await until('the thread', () =>
    page
      .locator('.wp-thread .wp-chat-message')
      .count()
      .then(n => n === 4 || null),
  )
  const got = await heads(page, '.wp-thread .wp-chat-message', '.wp-chat-head')
  assert.deepEqual(
    got.map(h => [h.shown, h.follows]),
    [
      [true, false],
      [false, true],
      [true, false],
      [true, false],
    ],
  )
  assert.deepEqual(errors, [])
})
