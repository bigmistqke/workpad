// A frame of a file beside the pages is live: rewriting the file, or the stylesheet it links, loads
// the frame again in place; the page doesn't reload, a window filling the browser stays so, and a
// frame of another file is left be.
import { test } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const SKETCH = (text: string) =>
  `<!doctype html><link rel="stylesheet" href="sketch.css"><p id="text">${text}</p>`

test('iframe: a file beside the pages that changes loads again in its frame, without reloading the page', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      f: `# Frames\n\n::iframe[Design]{src="design/sketch.html" height=240 compose=window}\n\n::iframe{src="other.html" height=120}\n`,
    },
    files: {
      '.workpad/pages/design/sketch.html': SKETCH('first'),
      '.workpad/pages/design/sketch.css': 'p { color: rgb(255, 0, 0) }',
      '.workpad/pages/other.html': '<!doctype html><p id="other">other</p>',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const pages = path.join(proj.dir, '.workpad', 'pages')

  await page.goto(proj.url('f'))
  const design = page.frameLocator('div.wp-window:not(.wp-chat-window) iframe')
  const other = page.frameLocator('#wp-main > .wp-iframe-frame iframe')
  await design.locator('#text').waitFor()
  await other.locator('#other').waitFor()
  await until('connected', async () => (await page.evaluate(() => document.documentElement.hasAttribute('data-wp-live'))) || null)

  // marks that a reload would take away: on the page, and in the frame that should stay
  await page.evaluate(() => ((window as any).__kept = true))
  const frames = () => page.frames()
  const otherFrame = () => frames().find(f => f.url().endsWith('/other.html'))!
  await otherFrame().evaluate(() => ((window as any).__kept = true))
  await page.locator('div.wp-window:not(.wp-chat-window) [data-wp-maximize]').click()
  const filling = async () => Math.round((await page.locator('div.wp-window:not(.wp-chat-window)').boundingBox())!.height) ===
    page.viewportSize()!.height - (await page.evaluate(() => Math.round(parseFloat(document.documentElement.style.getPropertyValue('--wp-nav-height')) || 0)))
  assert.ok(await filling(), 'the window fills the browser')

  // the agent rewrites the file, in a burst
  for (const text of ['second', 'third']) fs.writeFileSync(path.join(pages, 'design/sketch.html'), SKETCH(text))
  await until('the frame shows the new file', async () => (await design.locator('#text').textContent()) === 'third' || null)

  // the stylesheet it links
  // the frame loads again in place: a read while it does finds no page, and is tried again
  const color = () => design.locator('#text').evaluate(p => getComputedStyle(p).color).catch(() => null)
  assert.equal(await color(), 'rgb(255, 0, 0)')
  fs.writeFileSync(path.join(pages, 'design/sketch.css'), 'p { color: rgb(0, 0, 255) }')
  await until('the frame shows the new stylesheet', async () => (await color()) === 'rgb(0, 0, 255)' || null)

  assert.equal(await page.evaluate(() => (window as any).__kept), true, 'the page did not reload')
  assert.ok(await filling(), 'the window still fills the browser')
  assert.equal(await otherFrame().evaluate(() => (window as any).__kept), true, 'the other frame did not reload')
  assert.deepEqual(errors, [])
})
