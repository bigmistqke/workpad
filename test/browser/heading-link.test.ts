// A click on a section's number copies the heading's link and puts it in the address bar, without
// scrolling; a click on the heading's text does neither.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project } from './project.ts'

test("a click on a heading's number copies its link and puts it in the address bar", { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { p: `# Links\n\n## First\n\nText.\n\n## Second\n\n### Deeper part\n\nMore.\n` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const url = proj.url('p')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin })
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.goto(url)
  const heading = page.locator('#deeper-part')
  await heading.waitFor()
  const box = (await heading.boundingBox())!
  const text = await heading.evaluate(h => {
    const r = document.createRange()
    r.selectNodeContents(h)
    return r.getClientRects()[0].left
  })

  // the text: nothing copied, the address as it was
  await page.mouse.click(text + 5, box.y + box.height / 2)
  assert.equal(new URL(page.url()).hash, '')

  // the number, hanging in the margin before the text
  const scrolled = await page.evaluate(() => scrollY)
  await page.mouse.click(text - 40, box.y + box.height / 2)
  await page.waitForFunction(() => location.hash === '#deeper-part')
  await becomes(() => page.evaluate(() => navigator.clipboard.readText()), new URL('#deeper-part', url).href)
  await becomes(() => page.evaluate(() => scrollY), scrolled)
  await becomes(() => heading.evaluate(h => 'wpCopied' in h.dataset), true)
  assert.deepEqual(errors, [])
})
