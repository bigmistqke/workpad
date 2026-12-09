// Windows: :::window around any markdown, and any block that says `compose=window` (the window
// plugin composes around it): a header that opens what it shows on its own and fills the browser window. Without
// it, an image or a video is just itself.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('latin1')

test(
  'windows: around any block that says compose=window, its label or title the title, its own file to open; fill and back',
  { timeout: 60000 },
  async t => {
    const page_ = [
      '# Windows',
      ':::window[A screenshot]\n![the screen](shot.png)\n:::',
      ':::window[A table]\n| a | b |\n| - | - |\n| 1 | 2 |\n:::',
      '::image[The image]{src="shot.png" compose=window}',
      '::video[The video]{src="clip.mp4" loop muted compose=window}',
      '::image{src="shot.png"}',
      '```mermaid {compose=window}\ngraph LR\n  a --> b\n```',
      '::::grid{cols=2 compose=window title="Two cards"}\n:::item[One]\n1\n:::\n:::item[Two]\n2\n:::\n::::',
      '::image{src="javascript:alert(1)" compose=window}',
      '',
    ].join('\n\n')
    const proj = await project({ pages: { w: page_ } })
    const fs = await import('node:fs')
    fs.writeFileSync(`${proj.dir}/.workpad/pages/shot.png`, PNG, 'latin1')
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('w'))
    const windows = page.locator('#wp-main .wp-window:not(.wp-chat-window)')
    await windows.first().waitFor()
    const info = await windows.evaluateAll(ws =>
      ws.map(w => ({
        title: w.querySelector('.wp-window-title')?.textContent ?? null,
        open: w.querySelector('a.wp-window-button')?.getAttribute('href') ?? null,
        bar: !!w.querySelector('.wp-window-bar'),
        media: w.querySelector('img, video')?.tagName ?? null,
      })),
    )
    assert.deepEqual(info, [
      { title: 'A screenshot', open: '/shot.png', bar: true, media: 'IMG' }, // resolved, as markdown's images are
      { title: 'A table', open: null, bar: true, media: null },
      { title: 'The image', open: '/shot.png', bar: true, media: 'IMG' },
      { title: 'The video', open: 'clip.mp4', bar: true, media: 'VIDEO' },
      { title: null, open: null, bar: true, media: null }, // a diagram: no label, nothing to open
      { title: 'Two cards', open: null, bar: true, media: null },
    ])
    await becomes(
      async () => (await page.locator('.wp-window .wp-mermaid, .wp-window svg').count()) > 0,
      true,
      'the diagram inside',
    )
    await becomes(() => page.locator('.wp-window .wp-grid').count(), 1, 'the grid inside')
    await becomes(() => page.locator('#wp-main > img[src="/shot.png"]').count(), 1, 'without window: the picture alone')
    await becomes(
      async () => /image: src must be an http\(s\) URL or a path, not javascript:/.test((await page.textContent('pre.wp-error'))!),
      true,
    )
    await becomes(() => page.$eval('video', v => v.loop && v.muted && v.controls), true)

    // fill the window with the table, and back with Esc
    const viewport = page.viewportSize()!
    await windows.nth(1).locator('[data-wp-maximize]').click()
    const r = (await windows.nth(1).boundingBox())!
    // under the page's header, as a maximized chat is
    const nav = await page.evaluate(() => Math.round(parseFloat(document.documentElement.style.getPropertyValue('--wp-nav-height')) || 0))
    assert.ok(nav > 0, 'the page has a header')
    assert.deepEqual([r.x, r.y, r.width, r.height], [0, nav, viewport.width, viewport.height - nav])
    await page.keyboard.press('Escape')
    await becomes(async () => (await windows.nth(1).boundingBox())!.height < 300, true)
    assert.deepEqual(
      errors.filter(e => !/clip\.mp4|404/.test(e)),
      [],
    )
  },
)
