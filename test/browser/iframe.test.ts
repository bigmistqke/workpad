// The iframe block in the browser: a frame on its own, or in a window (`compose=window`): its header,
// filling the browser window and back, across a page update.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const PAGE = (extra = '') => `# Frames

::iframe[The demo]{src="demo.html" height=240 compose=window}

::iframe{src="demo.html"}

::iframe{src="demo.html?unlabelled" compose=window}
${extra}`

test(
  'iframe: alone, or in a window with its label or address; it fills the window, stays so across an update, and Esc puts it back',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: { f: PAGE() },
      files: { '.workpad/pages/demo.html': '<!doctype html><p id="inside">inside</p>' },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })

    await page.goto(proj.url('f'))
    const fig = page.locator('div.wp-window:not(.wp-chat-window)').first()
    await fig.waitFor()
    await becomes(fig.locator('.wp-window-title'), 'The demo')
    await becomes(() => fig.locator('.wp-window-address').count(), 0, 'with a label, no address')
    await becomes(
      () => fig.locator('.wp-window-name').getAttribute('title'),
      '/demo.html',
      'the address on hover: where the server serves it',
    )
    await becomes(
      () => page.locator('div.wp-window:not(.wp-chat-window)').count(),
      2,
      'without compose=window, no window',
    )
    await becomes(() => page.locator('#wp-main > .wp-iframe-frame').count(), 1, 'the frame alone')
    await becomes(
      page.locator('div.wp-window:not(.wp-chat-window)').nth(1).locator('.wp-window-name'),
      '/demo.html?unlabelled',
      'without a label, the address',
    )
    await until(
      'the file loads in the frame',
      async () =>
        (await page.frameLocator('div.wp-window:not(.wp-chat-window) >> nth=0 >> iframe').locator('#inside').count()) === 1 || null,
    )

    const viewport = page.viewportSize()!
    const box = async () => (await fig.boundingBox())!
    await fig.locator('[data-wp-maximize]').click()
    let r = await box()
    // under the page's header, as a maximized chat is
    const nav = await page.evaluate(() => Math.round(parseFloat(document.documentElement.style.getPropertyValue('--wp-nav-height')) || 0))
    assert.deepEqual([r.x, r.y, r.width, r.height], [0, nav, viewport.width, viewport.height - nav], 'fills the window')
    const frame = (await fig.locator('iframe').boundingBox())!
    assert.ok(frame.y + frame.height >= viewport.height - 1, 'the frame down to the bottom')

    // the agent edits the page: the block is written again, and stays maximized
    proj.page('f', PAGE('\nA new paragraph.\n'))
    await page.waitForSelector('text=A new paragraph.')
    r = await box()
    assert.equal(r.height, viewport.height - nav, 'still filling the window after an update')

    await page.keyboard.press('Escape')
    r = await box()
    assert.ok(r.height < 300, 'back in the page')
    await fig.locator('[data-wp-maximize]').click()
    await fig.locator('[data-wp-maximize]').click()
    await becomes(async () => (await box()).height < 300, true, 'the button puts it back too')
    assert.deepEqual(errors, [])
  },
)
