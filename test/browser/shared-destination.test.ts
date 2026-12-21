// The overview and the page decide where an unread message is by one function (src/destination.ts):
// a task list's chat is drawn only in its window, docked, so the overview's line, the page's bar and
// its ☰ all go to the page with that window docked, and the message is there to read.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, until } from './project.ts'

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')
const PLAN = JSON.stringify({ title: 'Faster tests', steps: ['Baseline', 'Parallel files'] })
const TEXT = 'The baseline is measured.'

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const proj = await project({ pages: { goldens: `# Goldens\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.json')
  fs.writeFileSync(plan, PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('append', '--page', 'goldens', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'task-faster', text: TEXT }))
  const id = proj.events().find(e => e.type === 'chat:message' && e.data?.text === TEXT)!.id
  await page.setViewportSize({ width: 1100, height: 800 })
  return { proj, page, errors, id }
}

/** The message is on screen, in the docked task window. */
const shown = (page: Page, id: string) =>
  until('the message in view in the docked window', () =>
    page
      .evaluate(id => {
        const el = document.querySelector<HTMLElement>(`[data-wp-message="${id}"]`)
        const win = el?.closest('[id="task-window:faster"][data-wp-docked]')
        if (!el || !win?.matches(':popover-open')) return null
        const r = el.getBoundingClientRect()
        return r.height > 0 && r.top < innerHeight && r.bottom > 0 ? true : null
      }, id)
      .catch(() => null),
  )

test("an unread message in a task list's chat: the overview's line lands with the window docked and the message in view", { timeout: 60000 }, async t => {
  const { proj, page, errors, id } = await setup(t)
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-convo[data-chat="task-faster"]')
  await becomes(() => page.getAttribute('.wp-convo[data-chat="task-faster"] .wp-board-title', 'href'), '/goldens?dock=task:faster#chat:task-faster')
  await page.click('.wp-convo[data-chat="task-faster"] .wp-convo-last', { force: true })
  await page.waitForURL(/\/goldens\?dock=task:faster#chat:task-faster$/)
  await shown(page, id)
  await until('read there', () => proj.events().some(e => e.type === 'workpad:flag' && (e.data.ids as string[]).includes(id)) || null)
  assert.deepEqual(errors, [])
})

test("an unread message in a task list's chat: the overview card's chat pill lands with the window docked and the message in view", { timeout: 60000 }, async t => {
  const { proj, page, errors, id } = await setup(t)
  await page.goto(proj.url(''))
  const pill = page.locator('.wp-board-card .wp-count-pill[data-kind=unread]').first()
  await pill.waitFor({ state: 'visible' })
  await pill.click()
  await page.waitForURL(/\/goldens\?dock=task:faster/)
  await shown(page, id)
  assert.deepEqual(errors, [])
})

test("an unread message in a task list's chat: on another page, the header's menu of what waits elsewhere goes the same way", { timeout: 60000 }, async t => {
  const { proj, page, errors, id } = await setup(t)
  fs.writeFileSync(path.join(proj.dir, '.workpad/pages/other.md'), '# Other\n\nNothing here.\n')
  await page.goto(proj.url('other'))
  const toggle = page.locator('.wp-elsewhere-toggle')
  await toggle.waitFor({ state: 'visible' })
  await toggle.click()
  const pill = page.locator('.wp-elsewhere-item .wp-count-pill[data-kind=unread]')
  await becomes(() => pill.getAttribute('href'), `/goldens?dock=task:faster#message:${id}`)
  await becomes(() => page.locator('.wp-elsewhere-item > a:not(.wp-count-pill)').getAttribute('href'), `/goldens?dock=task:faster#message:${id}`)
  await pill.click()
  await shown(page, id)
  assert.deepEqual(errors, [])
})

test("an unread message in a task list's chat: the bar's pill counts it, and a click docks the window and shows it", { timeout: 60000 }, async t => {
  const { proj, page, errors, id } = await setup(t)
  await page.goto(proj.url('goldens'))
  const pill = page.locator('#wp-bar [data-pill=unread]')
  await pill.waitFor({ state: 'visible' })
  await becomes(() => pill.getAttribute('aria-label'), 'unread: 1')
  await becomes(() => page.locator(`[data-wp-message="${id}"]`).count(), 0, 'its window is not docked: the message is not drawn')
  await pill.click()
  await shown(page, id)
  assert.match(page.url(), /\/goldens\?dock=task:faster(&[^#]*)?#message:/)
  await until('read there', () => proj.events().some(e => e.type === 'workpad:flag' && (e.data.ids as string[]).includes(id)) || null)
  assert.deepEqual(errors, [])
})

test("an unread message in a task list's chat: ☰ has a line for it that goes the same way", { timeout: 60000 }, async t => {
  const { proj, page, errors, id } = await setup(t)
  await page.goto(proj.url('goldens'))
  await page.locator('#wp-bar .wp-bar-menu').click()
  const line = page.locator('#wp-outline .wp-outline-line[data-away]')
  await line.waitFor({ state: 'visible' })
  await becomes(() => line.locator('.wp-count-pill').textContent(), '1')
  await line.locator('.wp-outline-title').click()
  await shown(page, id)
  assert.match(page.url(), /\/goldens\?dock=task:faster(&[^#]*)?#message:/)
  assert.deepEqual(errors, [])
})

// A chat whose block is gone and a comment whose passage is gone are an error for the agent to
// settle, not something for the reader to read: nothing counts them as waiting, and nothing links to them.
test('dangling: an unread message in a chat gone from the page and a reply in a comment whose passage is gone wait for no one, and ☰ lists them', { timeout: 60000 }, async t => {
  const proj = await project({
    config: `import { defineConfig } from '@bigmistqke/workpad'\nimport comments from '@bigmistqke/workpad/comments'\nexport default defineConfig({ plugins: [comments()] })\n`,
    pages: { q: '# Q\n\nRewritten: nothing of what was here is left.\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'removed', text: 'In a chat whose block is gone.' }))
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote: 'a passage long gone', before: 'nothing like it', after: 'here at all', block: 50, text: 'hm' }),
  )
  const comment = proj.events().find(e => e.type === 'comments:new')!
  // the thread's chat, born as the page's comments plugin opens it
  proj.cli('append', '--page', 'q', '--type', 'chat:new', '--data', JSON.stringify({ chat: `comment-${comment.id}`, source: 'comments', about: comment.id }))
  proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: `comment-${comment.id}`, text: 'A reply, passage gone.' }))

  // the server's status does not count them
  const [q] = (await (await fetch(proj.url('api/wp/status?page=q'))).json()) as { unread?: unknown[]; dangling?: string[] }[]
  assert.deepEqual(q?.dangling, ['removed'])
  assert.equal(q?.unread?.length, 1, 'only the comment reply on the server: it cannot tell a passage is gone')

  // the overview: no line for the dangling chat, and no unread for the page but the comment's
  await page.goto(proj.url(''))
  await page.waitForSelector('.wp-board-title')
  await becomes(() => page.locator('.wp-convo[data-chat="removed"]').count(), 0, 'no line for the dangling chat')

  // the page: the bar's pill counts neither, ☰'s Needs you has neither, All lists both
  await page.goto(proj.url('q'))
  await until('both listed as gone', async () =>
    (await page.locator('.wp-chat-gone[data-chat-gone=removed]').count()) === 1 && (await page.locator('.wp-orphan-comments [data-row]').count()) === 1 ? true : null,
  )
  await becomes(() => page.locator('#wp-bar [data-pill=unread]').isVisible(), false, 'the bar does not count them')
  await page.locator('#wp-bar .wp-bar-menu').click()
  await page.locator('#wp-outline .wp-outline-filter [data-filter=needs]').click()
  await becomes(() => page.locator('#wp-outline .wp-outline-line').count(), 0, 'Needs you has neither')
  await page.locator('#wp-outline .wp-outline-filter [data-filter=dangling]').click()
  await becomes(() => page.locator('#wp-outline .wp-outline-line[data-chat=removed][data-dangling]').count(), 1, 'Dangling lists the chat')
  await becomes(() => page.locator('#wp-outline .wp-outline-line[data-comment][data-dangling]').count(), 1, 'and the comment')
  assert.deepEqual(errors, [])
})
