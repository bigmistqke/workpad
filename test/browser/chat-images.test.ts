// Pictures in a chat (plugins/chat/uploads.ts): pasted or dropped into the box, uploaded and named
// in the text as `![](…)`; shown in the message; handed to an agent with their paths on disk; and an
// agent's own message naming a file on disk shows it too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, still, until } from './project.ts'

/** A 1×1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Given = { name: string; type: string; base64: string }

/**
 * Paste files into the chat's box, or drag them over (`dragenter`, `dragleave`) or drop them on
 * `on` (the box by default), as the browser would hand them over.
 */
const give = (
  page: Page,
  how: 'paste' | 'drop' | 'dragenter' | 'dragleave',
  files: Given[],
  on = '[data-chat=talk] textarea',
) =>
  page.evaluate(
    ({ how, files, on }) => {
      const target = document.querySelector<HTMLElement>(on)!
      const data = new DataTransfer()
      for (const f of files)
        data.items.add(new File([Uint8Array.from(atob(f.base64), c => c.charCodeAt(0))], f.name, { type: f.type }))
      if (how === 'paste') target.focus()
      const init = { bubbles: true, cancelable: true }
      target.dispatchEvent(
        how === 'paste'
          ? new ClipboardEvent('paste', { ...init, clipboardData: data })
          : new DragEvent(how, { ...init, dataTransfer: data }),
      )
    },
    { how, files, on },
  )

/** Whether the chat's overlay for a drop shows. */
const overlaid = (page: Page) =>
  page.$eval('[data-chat=talk] > .wp-chat-drop', el => getComputedStyle(el).display !== 'none')

/** The pictures shown in the chat's messages, loaded: their addresses. */
const shown = (page: Page) =>
  page.$$eval('[data-chat=talk] .wp-chat-home .wp-chat-bubble img', imgs =>
    imgs.filter(i => (i as HTMLImageElement).naturalWidth > 0).map(i => i.getAttribute('src')),
  )

test('a picture pasted or dropped into a chat is uploaded, shown, and handed to the agent with its path', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // a plain link, without the project's token: a picture needs none, as a message doesn't
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  const box = page.locator('[data-chat=talk] textarea')

  // paste: the placeholder at the cursor, then the picture's address in its place
  await box.fill('this gap: ')
  await give(page, 'paste', [{ name: 'shot.png', type: 'image/png', base64: PNG }])
  const text = await until('the address in the box', async () => {
    const v = await box.inputValue()
    return /^this gap: !\[\]\(\/api\/chat\/upload\?file=[0-9a-f-]{36}\.png\)$/.test(v) ? v : null
  })
  const file = /file=([^)]+)/.exec(text)![1]!
  const chatAssets = path.join(proj.dir, '.workpad', 'assets', 'chat')
  assert.ok(fs.existsSync(path.join(chatAssets, file)), 'kept in .workpad/assets/chat/')
  await box.press('Enter')
  const sent = await until('the message in the log', () => proj.events().find(e => e.type === 'chat:message') ?? null)
  assert.equal(sent.data.text, text, "the log's text has the markdown image")
  await until('the picture shows in the message', async () => (await shown(page)).length === 1 || null)
  // as wide as the bubble at most, and it opens large on a click
  const fits = await page.$eval('[data-chat=talk] .wp-chat-bubble img', img => {
    const bubble = img.closest('.wp-chat-bubble')!
    return getComputedStyle(img).maxWidth === '100%' && bubble.hasAttribute('data-lightbox')
  })
  assert.ok(fits)
  await page.click('[data-chat=talk] .wp-chat-bubble img')
  await page.waitForSelector('.wp-lightbox img')
  await page.keyboard.press('Escape')

  // the agent is handed the text with the picture's path on disk
  const listened = JSON.parse(proj.cli('listen', '--wait', '--page', 'p').trim().split('\n')[0]!)
  const images = /\n\nimages: (.+)$/.exec(listened.data.text)
  assert.ok(images, `an images line in ${JSON.stringify(listened.data.text)}`)
  assert.ok(path.isAbsolute(images[1]!) && images[1]!.endsWith(`/.workpad/assets/chat/${file}`))
  assert.ok(fs.existsSync(images[1]!))
  assert.match(proj.cli('thread', sent.id), new RegExp(`images: .*/\\.workpad/assets/chat/${file.replace('.', '\\.')}`))

  // drop, two at once: each takes its place, each its own file though they are the same picture
  await give(page, 'drop', [
    { name: 'a.png', type: 'image/png', base64: PNG },
    { name: 'b.png', type: 'image/png', base64: PNG },
  ])
  const dropped = await until('both addresses in the box', async () => {
    const m = /^!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)\n!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)$/.exec(
      await box.inputValue(),
    )
    return m ? [m[1]!, m[2]!] : null
  })
  assert.equal(new Set([file, ...dropped]).size, 3, 'three names for the same picture three times')
  for (const f of dropped) assert.ok(fs.existsSync(path.join(chatAssets, f)))
  await box.press('Enter')
  await until('the dropped pictures show', async () => (await shown(page)).length === 3 || null)

  // a type a chat doesn't take: it says so, and the placeholder goes
  await box.fill('before ')
  await give(page, 'paste', [{ name: 'notes.txt', type: 'text/plain', base64: btoa('hello') }])
  const toast = page.locator('[data-toast=chat-upload]')
  await toast.waitFor()
  await becomes(async () => /Couldn't add notes\.txt/.test(await toast.locator('.wp-toast-text').innerText()), true)
  await until('the placeholder gone', async () => (await box.inputValue()) === 'before ' || null)

  // an agent's message naming a picture on disk: kept, and shown the same
  fs.writeFileSync(path.join(proj.dir, 'shot.png'), Buffer.from(PNG, 'base64'))
  const reply = proj.logged(
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'here: ![](shot.png)' })),
  )
  const named = /^here: !\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)$/.exec(reply.data.text)?.[1]
  assert.ok(named && ![file, ...dropped].includes(named), `a picture of its own in ${reply.data.text}`)
  await until("the agent's picture shows", async () => (await shown(page)).length === 4 || null)
  assert.deepEqual(errors.filter(e => !/415|Unsupported Media Type/.test(e)), [])
})

test('a picture dragged over a chat: the overlay says it takes it, and a drop on its messages is taken', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  const picture = [{ name: 'shot.png', type: 'image/png', base64: PNG }]
  const messages = '[data-chat=talk] .wp-chat-messages'
  const bar = '[data-chat=talk] > .wp-window-bar'

  // the overlay shows while a drag with files is over any of it, a child crossed or not
  await becomes(() => overlaid(page), false)
  await give(page, 'dragenter', picture, messages)
  await becomes(() => overlaid(page), true)
  await becomes(
    () => page.$eval('[data-chat=talk] > .wp-chat-drop', el => (el as HTMLElement).innerText.trim()),
    'Drop to add the picture to your message',
  )
  await give(page, 'dragenter', picture, bar)
  await give(page, 'dragleave', picture, messages)
  await still()
  await becomes(() => overlaid(page), true, 'still over the bar')
  await give(page, 'dragleave', picture, bar)
  await becomes(() => overlaid(page), false, 'gone once the drag left')
  // a drag without files (text) shows nothing
  await page.evaluate(sel => {
    const data = new DataTransfer()
    data.setData('text/plain', 'hello')
    document.querySelector(sel)!.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: data }))
  }, messages)
  await still()
  await becomes(() => overlaid(page), false, 'not for a drag of text')

  // dropped on the messages, not the box: taken, and the overlay goes
  await give(page, 'dragenter', picture, messages)
  await becomes(() => overlaid(page), true)
  await give(page, 'drop', picture, messages)
  await becomes(() => overlaid(page), false, 'gone on the drop')
  const chatAssets = path.join(proj.dir, '.workpad', 'assets', 'chat')
  const pictures = () => (fs.existsSync(chatAssets) ? fs.readdirSync(chatAssets).filter(f => f.endsWith('.png')) : [])
  await becomes(() => pictures().length, 1, 'uploaded')
  assert.deepEqual(errors, [])
})
