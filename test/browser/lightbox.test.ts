// The lightbox: composed around a container, its pictures open large on a click and step through
// the container's pictures and videos; outside one, a picture does nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('latin1')

const PAGE = [
  '# Pictures',
  '::::grid{cols=3 compose=lightbox}',
  ':::item[One]\n::image[The first]{src="a.png"}\n:::',
  ':::item[Two]\n![the second](b.png)\n:::',
  ':::item[Three]\n::video[A clip]{src="clip.mp4"}\n:::',
  '::::',
  '::image[Outside]{src="a.png"}',
  '',
].join('\n\n')

test(
  'lightbox: a picture in the container opens; ← → through its pictures and the video; Esc; none outside',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { l: PAGE } })
    const fs = await import('node:fs')
    for (const f of ['a.png', 'b.png']) fs.writeFileSync(`${proj.dir}/.workpad/pages/${f}`, PNG, 'latin1')
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('l'))
    await page.waitForSelector('[data-lightbox]')
    assert.equal(
      await page.locator('#wp-main > .wp-grid[data-lightbox], #wp-main > [data-lightbox] .wp-grid').count(),
      1,
      'the grid itself, marked',
    )

    const shown = () =>
      page.evaluate(() => {
        const box = document.querySelector('.wp-lightbox')
        if (!box) return null
        const m = box.querySelector('.wp-lightbox-stage > *')!
        return [m.tagName, box.querySelector('.wp-lightbox-caption')!.textContent]
      })
    await page.locator('[data-lightbox] img').first().click()
    assert.deepEqual(await shown(), ['IMG', 'The first'])
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(await shown(), ['IMG', 'the second'], 'a plain markdown picture too')
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(await shown(), ['VIDEO', 'A clip'], 'the video, in the stepping')
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(await shown(), ['IMG', 'The first'], 'round again')
    await page.keyboard.press('Escape')
    assert.equal(await shown(), null)

    // outside a lightbox, a picture is a picture
    await page.locator('#wp-main > img').last().click()
    assert.equal(await shown(), null)
    assert.deepEqual(
      errors.filter(e => !/clip\.mp4|404/.test(e)),
      [],
    )
  },
)

test('lightbox: opened while a chat is docked, it is drawn above the dock', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { l: `${PAGE}\n:::chat{name=talk}\n:::\n` } })
  const fs = await import('node:fs')
  for (const f of ['a.png', 'b.png']) fs.writeFileSync(`${proj.dir}/.workpad/pages/${f}`, PNG, 'latin1')
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.addInitScript(() => localStorage.setItem(`wp-dock:${location.pathname}`, JSON.stringify('chat:talk')))
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('l'))
  const docked = page.locator('[data-wp-docked]:popover-open')
  await docked.waitFor()
  await page.locator('[data-lightbox] img').first().click()
  await page.locator('.wp-lightbox').waitFor()
  const hit = await docked.evaluate(d => {
    const r = d.getBoundingClientRect()
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.wp-lightbox') != null
  })
  assert.ok(hit, 'the lightbox over the docked chat')
  await page.keyboard.press('Escape')
  await page.locator('.wp-lightbox').waitFor({ state: 'detached' })
  assert.equal(await docked.count(), 1, 'still docked')
  assert.deepEqual(
    errors.filter(e => !/clip\.mp4|404/.test(e)),
    [],
  )
})
