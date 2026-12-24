// ↑ and ↓ in a chat's box go through what the reader sent in that chat, as a shell's history: ↑ on
// the box's first line brings back the one before, ↓ on its last goes forward again, to what they
// were typing. Moving between the lines of the box is still the box's own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PAGE = `# P

:::chat{name=talk}
:::

:::chat{name=other}
:::
`

test('↑ and ↓ go through what the reader sent, and keep what they were typing', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat="talk"]')
  const box = win.locator('.wp-chat-input textarea')
  const value = () => box.inputValue()
  // the caret to the box's end (End is no such key on a Mac)
  const toEnd = () => box.evaluate((b: HTMLTextAreaElement) => b.setSelectionRange(b.value.length, b.value.length))
  const sent = () => win.locator('.wp-chat-message[data-from="you"]:not([data-sending])').count()
  for (const [i, text] of ['first', 'second\nof two lines', 'third'].entries()) {
    await box.fill(text)
    await box.press('Enter')
    await becomes(sent, i + 1, `${text} sent`)
  }
  // a message in another chat is not this one's
  await page.locator('.wp-chat-window[data-chat="other"] textarea').fill('elsewhere')
  await page.locator('.wp-chat-window[data-chat="other"] textarea').press('Enter')

  await box.fill('half typ')
  await box.press('ArrowUp')
  await becomes(value, 'third', '↑ brings back the newest')
  await box.press('ArrowUp')
  await becomes(value, 'second\nof two lines', 'and the one before')
  // the caret at its end, on its last line: ↑ moves to its first line first
  await box.press('ArrowUp')
  await becomes(value, 'second\nof two lines', '↑ on the second line moves the caret, not the history')
  await box.press('ArrowUp')
  await becomes(value, 'first', 'then on to the one before')
  await box.press('ArrowUp')
  await becomes(value, 'first', 'the oldest stays')
  // edited, it is kept while the reader goes elsewhere in the history
  await toEnd()
  await box.type(' again')
  await box.press('ArrowDown')
  await becomes(value, 'second\nof two lines', '↓ forward')
  await box.press('ArrowUp')
  await box.press('ArrowUp')
  await becomes(value, 'first again', 'the edit is still there')
  await box.press('ArrowDown')
  await becomes(value, 'second\nof two lines', '↓ forward again')
  // its caret on its first line: ↓ moves it to the last first
  await box.press('ArrowUp')
  await box.press('ArrowDown')
  await becomes(value, 'second\nof two lines', '↓ on the first line moves the caret to the last')
  await box.press('ArrowDown')
  await becomes(value, 'third', 'then forward')
  await box.press('ArrowDown')
  await becomes(value, 'half typ', 'back to what they were typing')
  await box.press('ArrowDown')
  await becomes(value, 'half typ', 'nothing after it')

  // sent again, edited: the history starts from the newest
  await box.press('ArrowUp')
  await toEnd()
  await box.type('!')
  await box.press('Enter')
  await becomes(sent, 4, 'sent again')
  await becomes(value, '', 'the box is empty')
  await box.press('ArrowUp')
  await becomes(value, 'third!', '↑ brings the one just sent')

  // one line wrapped over rows: ↑ on its last row moves the caret up a row, not into the history
  await box.press('ArrowDown')
  const long = 'a line long enough to wrap over more than one row of the box '.repeat(6).trim()
  await box.fill(long)
  await toEnd()
  await box.press('ArrowUp')
  await becomes(value, long, '↑ on a wrapped line’s last row stays in the line')
  assert.deepEqual(errors, [])
})
