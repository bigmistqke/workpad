// `style:` in a page's frontmatter links a stylesheet beside the page, after every other one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

test('a page brings its own stylesheet, last; a page without one is unaffected', { timeout: 60000 }, async t => {
  const proj = await project({
    config: "export default { style: new URL('./site.css', import.meta.url) }\n",
    files: {
      '.workpad/site.css': 'body { background: rgb(1, 2, 3) }',
      '.workpad/pages/own.css':
        '[data-wp-frame="header"] { display: none } body { outline: 3px solid rgb(255, 0, 0); background: rgb(9, 9, 9) }',
    },
    pages: {
      mine: '---\nstyle: own.css\n---\n# Mine\n\nText.\n',
      plain: '# Plain\n\nText.\n',
      broken: '---\nstyle: 3\n---\n# Broken\n',
      missing: '---\nstyle: nope.css\n---\n# Missing\n',
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('mine'))
  await until('the bar', () => page.locator('#wp-bar').count())
  const hrefs = await page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map(l => l.href))
  assert.match(hrefs.at(-1)!, /own\.css$/)
  assert.match(hrefs.at(-2)!, /site\.css$/, 'after the project\'s')
  assert.ok(hrefs.findIndex(h => /base\.css$/.test(h)) < hrefs.length - 2, 'after the base stylesheet')
  const look = await page.evaluate(() => ({
    outline: getComputedStyle(document.body).outlineColor,
    background: getComputedStyle(document.body).backgroundColor,
    header: getComputedStyle(document.querySelector('[data-wp-frame="header"]')!).display,
  }))
  assert.deepEqual(look, { outline: 'rgb(255, 0, 0)', background: 'rgb(9, 9, 9)', header: 'none' })

  await page.goto(proj.url('plain'))
  await until('the bar', () => page.locator('#wp-bar').count())
  await becomes(() => page.locator('link[rel=stylesheet][href$="own.css"]').count(), 0)
  const plain = await page.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    outline: getComputedStyle(document.body).outlineStyle,
    header: getComputedStyle(document.querySelector('[data-wp-frame="header"]')!).display,
  }))
  assert.notEqual(plain.header, 'none')
  assert.equal(plain.outline, 'none')
  assert.equal(plain.background, 'rgb(1, 2, 3)')

  // what is wrong is said, and listed by `workpad check`
  const check = proj.run(['check'])
  assert.match(check.stdout + check.stderr, /broken[\s\S]*`style` takes the path of a stylesheet/)
  assert.match(check.stdout + check.stderr, /missing[\s\S]*style: nope\.css`: no such file/)
  assert.doesNotMatch(check.stdout + check.stderr, /mine\n/)
  assert.deepEqual(errors, [])
})
