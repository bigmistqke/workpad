// A page's Content-Security-Policy (document.ts pagePolicy): scripts only from the server. Workpad's
// own run (the runtime, the theme set before the first paint), and nothing the policy doesn't name
// breaks the page; a script put into the page some other way (raw HTML is text, but say a block let
// one through) doesn't run, nor does a `javascript:` address.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

test("a page runs workpad's scripts and no script put into it", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# Policed\n\n<script>window.fromPage = 1</script>\n\n:::details[More]\nInside.\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the theme script, inline in the head, runs: a theme picked before shows from the first paint
  await page.goto(proj.url('p'))
  await page.evaluate(() => localStorage.setItem('wp-theme', 'dark'))
  await page.reload()
  await becomes(() => page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  // the runtime runs: the page is live
  await until('the runtime shows the page', () => page.evaluate(() => !document.documentElement.hasAttribute('data-wp-loading') || null))
  await becomes(page.locator('#wp-main details.wp-details > summary'), 'More')
  // the page's raw HTML is its text, and ran nothing
  await becomes(() => page.evaluate(() => (window as any).fromPage ?? null), null)
  await becomes(async () => (await page.locator('#wp-main').textContent())!.includes('<script>window.fromPage = 1</script>'), true)
  assert.deepEqual(errors, [], "nothing of workpad's own blocked")

  // a script put in after the fact, inline or as an address, is blocked
  const blocked = await page.evaluate(
    () =>
      new Promise<string[]>(resolve => {
        const seen: string[] = []
        document.addEventListener('securitypolicyviolation', e => {
          seen.push(e.effectiveDirective)
          if (seen.length === 2) resolve(seen)
        })
        const s = document.createElement('script')
        s.textContent = 'window.injected = 1'
        document.body.append(s)
        const a = document.createElement('a')
        a.href = 'javascript:window.clicked = 1'
        document.body.append(a)
        a.click()
      }),
  )
  assert.ok(blocked.every(d => d.startsWith('script-src')), blocked.join())
  await becomes(() => page.evaluate(() => [(window as any).injected ?? null, (window as any).clicked ?? null]), [null, null])
})
