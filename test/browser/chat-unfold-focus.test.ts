// A chat the reader unfolds from its bar puts the caret in its box, so they can type at once: a
// page's chat, a form's, a task list's in its docked window. One that unfolds by itself (a link to a
// message in it) leaves the focus where it was.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from 'playwright'
import { becomes, browser, folded, project, still } from './project.ts'

const PAGE = `# P

:::chat{name=talk}
:::

:::form{name=pick}
Which one?

:radio[a]{name=x}
:radio[b]{name=x}
:::
`

/** Whether the focus is in `win`'s box. */
const inBox = (page: Page, win: Locator) =>
  win.evaluate(w => document.activeElement === w.querySelector('.wp-chat-input textarea'))

/** Fold `win` from its bar, then unfold it so. */
async function foldAndUnfold(page: Page, win: Locator) {
  const bar = win.locator(':scope > .wp-window-bar .wp-window-name')
  await bar.click()
  await becomes(() => folded(win), true, 'folded from its bar')
  await page.locator('h1').click()
  await bar.click()
  await becomes(() => folded(win), false, 'unfolded from its bar')
}

test('unfolding a chat from its bar puts the caret in its box; a link unfolding it does not', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli('append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'Hello.' }))
  await page.goto(proj.url('p'))
  const talk = page.locator('.wp-chat-window[data-chat="talk"]')
  await foldAndUnfold(page, talk)
  await becomes(() => inBox(page, talk), true, 'the page’s chat: the caret in its box')
  await page.keyboard.type('at once')
  await becomes(() => talk.locator('textarea').inputValue(), 'at once')

  const formChat = page.locator('form[name=pick] .wp-chat-window')
  await foldAndUnfold(page, formChat)
  await becomes(() => inBox(page, formChat), true, 'the form’s chat: the caret in its box')

  // folded, then a link to its message: it unfolds, the focus stays out of its box
  await talk.locator(':scope > .wp-window-bar .wp-window-name').click()
  await becomes(() => folded(talk), true)
  await page.locator('h1').click()
  const id = proj.events().find(e => e.type === 'chat:message' && e.data?.text === 'Hello.')!.id
  await page.evaluate(id => (location.hash = `#message:${id}`), id)
  await becomes(() => folded(talk), false, 'the link unfolds it')
  await still()
  await becomes(() => inBox(page, talk), false, 'and leaves the focus be')
  assert.deepEqual(errors, [])
})

test('unfolding a task list’s chat in its docked window puts the caret in its box', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { goldens: '# Goldens\n\nText.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.json')
  fs.writeFileSync(plan, JSON.stringify({ title: 'Faster tests', steps: ['Baseline', 'Measure'] }))
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.click()
  const chat = page.locator('[id="task-window:faster"][data-wp-docked] .wp-chat-window[data-chat="task-faster"]')
  await chat.waitFor()
  await becomes(() => folded(chat), true, 'docked, it starts folded')
  await chat.locator(':scope > .wp-window-bar .wp-window-name').click()
  await becomes(() => folded(chat), false, 'unfolded from its bar')
  await becomes(() => inBox(page, chat), true, 'the caret in its box')
  assert.deepEqual(errors, [])
})
