// A chat in a box that shares its room (a window with a `height`): it takes its part, whatever its
// own `height`; its messages scroll in it, it opens at the newest, its box at its foot in the box.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, type Project } from './project.ts'

const PAGE = `# P

::::window[Talk]{height=420}
A line above the chat.

:::chat{name=talk height=auto}
:::
::::
`

const say = (proj: Project, chat: string, text: string) =>
  proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat, text })))

test('a chat in a box takes its part, its messages scrolling in it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  for (let i = 0; i < 30; i++) say(proj, 'talk', `Talk ${i}: a line from the agent.`)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat="talk"]')
  await win.locator('.wp-chat-messages').waitFor()
  const fits = () =>
    page.evaluate(() => {
      const body = document.querySelector<HTMLElement>('.wp-window-body[data-wp-shares]')!
      const box = body.getBoundingClientRect()
      const chat = document.querySelector('.wp-chat-window[data-chat="talk"]')!.getBoundingClientRect()
      const list = document.querySelector<HTMLElement>('.wp-chat-window[data-chat="talk"] .wp-chat-messages')!
      const input = document.querySelector('.wp-chat-window[data-chat="talk"] textarea')!.getBoundingClientRect()
      return {
        inBox: chat.bottom <= box.bottom + 1 && chat.height > 250,
        boxDoesntScroll: body.scrollHeight <= body.clientHeight + 1,
        listScrolls: list.scrollHeight > list.clientHeight + 1,
        atNewest: list.scrollHeight - list.scrollTop - list.clientHeight < 40,
        inputInBox: input.bottom <= box.bottom + 1,
      }
    })
  await becomes(fits, { inBox: true, boxDoesntScroll: true, listScrolls: true, atNewest: true, inputInBox: true }, 'the chat takes its part')
  assert.deepEqual(errors, [])
})
