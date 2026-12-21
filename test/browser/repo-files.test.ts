// The project's own files (/-/): shown only to a browser with the project's token. A plain link
// says why it shows nothing; once the command line's link set the cookie, a page's links and
// pictures to the files work, and so does the listing of the repository.
import { test } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project } from './project.ts'

/** A 1×1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test("a page's links to the project's files work with the token's cookie, and say why without it", { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { p: '# P\n\nSee [the readme](../../README.md).\n\n![shot](../../shot.png)\n' },
    files: { 'README.md': '# The readme\n\nits own text\n' },
  })
  fs.writeFileSync(path.join(proj.dir, 'shot.png'), Buffer.from(PNG, 'base64'))
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  const loaded = () => page.$eval('#wp-main img[alt=shot]', img => (img as HTMLImageElement).naturalWidth > 0)

  // a plain link, without the token: the page shows, the picture from the repository doesn't, and
  // its link leads to a page that says why
  await page.goto(proj.url('p'))
  await page.waitForSelector('#wp-main a[href$="/-/README.md"]')
  await becomes(loaded, false)
  await page.click('#wp-main a[href$="/-/README.md"]')
  await becomes(() => page.textContent('#wp-main h1'), "The project's token is needed")
  await becomes(async () => /its own text/.test((await page.textContent('#wp-main')) ?? ''), false)

  // the command line's link sets the cookie: the picture loads, the link leads to the file
  await page.goto(proj.url(`_/auth?token=${token}&to=/p`))
  await page.waitForSelector('#wp-main a[href$="/-/README.md"]')
  await becomes(loaded, true)
  await page.click('#wp-main a[href$="/-/README.md"]')
  await becomes(() => page.textContent('#wp-main h1'), 'The readme')
  await becomes(async () => /its own text/.test((await page.textContent('#wp-main')) ?? ''), true)
  // and the listing of the repository
  await page.goto(proj.url('-/'))
  await page.waitForSelector('#wp-main a[href$="README.md"]')
})
