// Pictures in a chat (plugins/chat/uploads.ts): pasted into the box or dropped anywhere on the chat,
// shown at once as thumbnails above the box and uploaded, then sent with the message as `![](…)`
// before its text; shown in the message; handed to an agent with their paths on disk; and an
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

/** The thumbnails above the chat's box: each one's state (uploading, done, failed). */
const states = (page: Page) =>
  page.$$eval('[data-chat=talk] .wp-chat-picture', els => els.map(el => el.getAttribute('data-state')))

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

  // paste: a thumbnail above the box, the box keeping only the text; sent, the picture's address
  // comes first, then the text, and the thumbnails go
  await box.fill('this gap:')
  await give(page, 'paste', [{ name: 'shot.png', type: 'image/png', base64: PNG }])
  await becomes(() => states(page), ['done'])
  await becomes(() => box.inputValue(), 'this gap:', 'the box holds only the text')
  await box.press('Enter')
  const sent = await until('the message in the log', () => proj.events().find(e => e.type === 'chat:message') ?? null)
  const file = /^!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)\nthis gap:$/.exec(sent.data.text)?.[1]
  assert.ok(file, `the picture's address, then the text, in ${JSON.stringify(sent.data.text)}`)
  const chatAssets = path.join(proj.dir, '.workpad', 'assets', 'chat')
  assert.ok(fs.existsSync(path.join(chatAssets, file)), 'kept in .workpad/assets/chat/')
  await becomes(() => states(page), [], 'the thumbnails go with the message')
  await until('the picture shows in the message', async () => (await shown(page)).length === 1 || null)
  // as wide as the bubble at most, and it opens large on a click
  const fits = await page.$eval('[data-chat=talk] .wp-chat-bubble img', img => {
    const bubble = img.closest('.wp-chat-bubble')!
    return getComputedStyle(img).maxWidth === '100%' && bubble.hasAttribute('data-lightbox')
  })
  assert.ok(fits)
  // (clicked on the element: the 1×1 picture at the start of a line sits half a pixel off any point)
  await page.$eval('[data-chat=talk] .wp-chat-bubble img', img => (img as HTMLElement).click())
  await page.waitForSelector('.wp-lightbox img')
  await page.keyboard.press('Escape')

  // the agent is handed the text with the picture's path on disk
  const listened = JSON.parse(proj.cli('listen', '--wait', '--page', 'p').trim().split('\n')[0]!)
  const images = /\n\nimages: (.+)$/.exec(listened.data.text)
  assert.ok(images, `an images line in ${JSON.stringify(listened.data.text)}`)
  assert.ok(path.isAbsolute(images[1]!) && images[1]!.endsWith(`/.workpad/assets/chat/${file}`))
  assert.ok(fs.existsSync(images[1]!))
  assert.match(proj.cli('thread', sent.id), new RegExp(`images: .*/\\.workpad/assets/chat/${file.replace('.', '\\.')}`))

  // drop, two at once: a message of only pictures, in the order they came, each its own file though
  // they are the same picture
  await give(page, 'drop', [
    { name: 'a.png', type: 'image/png', base64: PNG },
    { name: 'b.png', type: 'image/png', base64: PNG },
  ])
  await becomes(() => states(page), ['done', 'done'])
  await box.press('Enter')
  const second = await until('the second message', () => proj.events().filter(e => e.type === 'chat:message')[1] ?? null)
  const m = /^!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)\n!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)$/.exec(
    second.data.text,
  )
  assert.ok(m, `two addresses in ${JSON.stringify(second.data.text)}`)
  const dropped = [m[1]!, m[2]!]
  assert.equal(new Set([file, ...dropped]).size, 3, 'three names for the same picture three times')
  for (const f of dropped) assert.ok(fs.existsSync(path.join(chatAssets, f)))
  await until('the dropped pictures show', async () => (await shown(page)).length === 3 || null)

  // a type a chat doesn't take: its thumbnail says so, the reason its title; the text is untouched
  await box.fill('before ')
  await give(page, 'paste', [{ name: 'notes.txt', type: 'text/plain', base64: btoa('hello') }])
  await becomes(() => states(page), ['failed'])
  await becomes(
    async () => /^Couldn't add notes\.txt: ./.test((await page.getAttribute('.wp-chat-picture', 'title')) ?? ''),
    true,
  )
  await becomes(() => box.inputValue(), 'before ')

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

test("a dropped picture's thumbnail shows before its upload is done; × takes one out, and a send waits for the rest", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  const box = page.locator('[data-chat=talk] textarea')
  // the uploads are held until the test lets each go
  const held: (() => Promise<void>)[] = []
  await page.route('**/api/chat/upload', route => {
    if (route.request().method() !== 'POST') return route.continue()
    held.push(() => route.continue())
  })
  const picture = (name: string) => [{ name, type: 'image/png', base64: PNG }]

  // dropped on the messages: its thumbnail at once, drawn from the reader's own file, veiled
  await give(page, 'drop', picture('a.png'), '[data-chat=talk] .wp-chat-messages')
  await becomes(() => states(page), ['uploading'])
  await becomes(
    () =>
      page.$eval('[data-chat=talk] .wp-chat-picture', li => ({
        src: li.querySelector('img')?.getAttribute('src')?.slice(0, 5),
        loaded: (li.querySelector('img') as HTMLImageElement | null)?.naturalWidth ?? 0,
        veiled: !!li.querySelector('.wp-chat-picture-spinner'),
      })),
    { src: 'blob:', loaded: 1, veiled: true },
  )
  await give(page, 'drop', picture('b.png'))
  await give(page, 'drop', picture('c.png'))
  await becomes(() => states(page), ['uploading', 'uploading', 'uploading'])
  await until('the three uploads held', () => held.length === 3 || null)

  // × on the second while it uploads: it goes, and its upload's answer is ignored
  await page.click('[data-chat=talk] .wp-chat-picture:nth-child(2) .wp-chat-picture-remove')
  await becomes(() => page.$$eval('[data-chat=talk] .wp-chat-picture', els => els.map(el => el.getAttribute('title'))), [
    'a.png',
    'c.png',
  ])
  // sent while the others still upload: the send waits for them
  await box.fill('look')
  await box.press('Enter')
  await still()
  assert.equal(proj.events().filter(e => e.type === 'chat:message').length, 0, 'nothing sent while they upload')
  for (const go of held) await go()
  const sent = await until('the message in the log', () => proj.events().find(e => e.type === 'chat:message') ?? null)
  const files = fs.readdirSync(path.join(proj.dir, '.workpad', 'assets', 'chat')).filter(f => f.endsWith('.png'))
  assert.equal(files.length, 3, 'all three were uploaded')
  const m = /^!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)\n!\[\]\(\/api\/chat\/upload\?file=([0-9a-f-]{36}\.png)\)\nlook$/.exec(
    sent.data.text,
  )
  assert.ok(m, `two pictures, then the text, in ${JSON.stringify(sent.data.text)}`)
  await becomes(() => states(page), [], 'the thumbnails go with the message')
  await becomes(() => box.inputValue(), '')

  // a picture done but taken out before the send doesn't go
  await page.unroute('**/api/chat/upload')
  await give(page, 'drop', picture('d.png'))
  await becomes(() => states(page), ['done'])
  await page.click('[data-chat=talk] .wp-chat-picture-remove')
  await becomes(() => states(page), [])
  await box.fill('no picture')
  await box.press('Enter')
  const last = await until('the second message', () => proj.events().filter(e => e.type === 'chat:message')[1] ?? null)
  assert.equal(last.data.text, 'no picture')

  // an unsent picture stays with the draft: a reload draws it again, from the chat's copy
  await give(page, 'drop', picture('e.png'))
  await becomes(() => states(page), ['done'])
  await page.reload()
  await page.waitForSelector('[data-chat=talk] textarea')
  await becomes(() => states(page), ['done'])
  await becomes(
    () => page.$eval('[data-chat=talk] .wp-chat-picture img', img => img.getAttribute('src')!.startsWith('/api/chat/upload?file=')),
    true,
  )
  assert.deepEqual(errors, [])
})

test("a picture past the project's limit for chat pictures: its thumbnail says why, and nothing is kept", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the pictures kept before take all the room (a sparse file: no disk taken)
  const chatAssets = path.join(proj.dir, '.workpad', 'assets', 'chat')
  fs.mkdirSync(chatAssets, { recursive: true })
  const filler = path.join(chatAssets, '0123456789abcdef.png')
  fs.writeFileSync(filler, '')
  fs.truncateSync(filler, 256 * 1024 * 1024)
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  await give(page, 'paste', [{ name: 'shot.png', type: 'image/png', base64: PNG }])
  await becomes(() => states(page), ['failed'])
  const said = /^Couldn't add shot\.png: the chat's pictures in this project are at their limit of 256 MB/
  await becomes(async () => said.test((await page.getAttribute('.wp-chat-picture', 'title')) ?? ''), true)
  await becomes(
    async () => said.test((await page.getAttribute('.wp-chat-picture-veil', 'aria-label')) ?? ''),
    true,
    'said to a screen reader too',
  )
  assert.deepEqual(
    fs.readdirSync(chatAssets).filter(f => !f.startsWith('.')),
    ['0123456789abcdef.png'],
  )
  assert.deepEqual(errors.filter(e => !/413|Payload Too Large|Content Too Large/.test(e)), [])
})
