// Esc in a chat folds it to its bar, as it closes a popover elsewhere, and keeps what is in its box;
// the focus goes to its bar, where Enter unfolds it again. What already takes Esc keeps it: a window
// filling the view goes back into the page, a docked chat stays docked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, folded, project, still } from './project.ts'

const PAGE = `# P

:::chat{name=talk}
:::

:::form{name=pick}
Which one?

:radio[a]{name=x}
:radio[b]{name=x}
:::

::::window[Big]
:::chat{name=inside}
:::
::::
`

test('Esc in a chat folds it and keeps its draft; in a form, only the chat folds', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat="talk"]')
  const box = win.locator('.wp-chat-input textarea')
  await box.fill('half typed')
  await box.press('Escape')
  await becomes(() => folded(win), true, 'Esc folds the chat')
  await becomes(() => page.evaluate(() => document.activeElement?.matches('.wp-chat-window[data-chat="talk"] > summary')), true, 'the focus on its bar')
  await becomes(() => new URL(page.url()).searchParams.get('fold'), 'chat:talk', 'kept as the reader’s fold')
  await page.keyboard.press('Enter')
  await becomes(() => folded(win), false, 'Enter on its bar unfolds it')
  await becomes(() => box.inputValue(), 'half typed', 'the draft is still there')

  const form = page.locator('form[name=pick]')
  const formChat = form.locator('.wp-chat-window')
  await formChat.locator('textarea').focus()
  await page.keyboard.press('Escape')
  await becomes(() => folded(formChat), true, 'the form’s chat folds')
  await becomes(() => folded(form), false, 'the form stays open')
  assert.deepEqual(errors, [])
})

test('Esc in a chat leaves a window filling the view first, and a docked chat docked', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const big = page.locator('.wp-window:has(> .wp-window-bar [data-wp-maximize])')
  const inside = big.locator('.wp-chat-window[data-chat="inside"]')
  await big.locator('[data-wp-maximize]').click()
  await becomes(() => big.getAttribute('data-wp-maximized'), '')
  await inside.locator('textarea').focus()
  await page.keyboard.press('Escape')
  await becomes(() => big.getAttribute('data-wp-maximized'), null, 'Esc puts the window back')
  await still()
  await becomes(() => folded(inside), false, 'and its chat is not folded')
  await page.keyboard.press('Escape')
  await becomes(() => folded(inside), true, 'a second Esc folds it')

  await page.goto(proj.url('p') + '?dock=chat:talk')
  const win = page.locator('.wp-chat-window[data-chat="talk"]')
  await becomes(() => win.getAttribute('data-wp-docked'), '')
  await win.locator('textarea').focus()
  await page.keyboard.press('Escape')
  await still()
  await becomes(async () => ({ docked: await win.getAttribute('data-wp-docked'), folded: await folded(win) }), { docked: '', folded: false }, 'still docked, and whole')
  assert.deepEqual(errors, [])
})
