// A sketch: `:::iframe` around HTML, in a frame of its own: the browser's parts work in it (a
// popover), the sandbox keeps it from the page (its document, its cookies), also opened on its own,
// its scripts run under the page's policy, it looks like the page when it links
// @workpad/theme.css (and is a blank document when it doesn't), on a server of its own and under a
// shared server's base, and editing it updates the frame. With WORKPAD_SHOTS set, screenshots of it,
// light and dark, go in that folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { createHub } from '../../src/hub.ts'
import { becomes, browser, project, until } from './project.ts'

const SKETCH = (text: string, link = '<link rel="stylesheet" href="@workpad/theme.css">') => `# Sketch

:::iframe[Chat dock]{height=260}
${link}
<style>
  .dock { margin: 16px; width: 280px; border: 1px solid var(--border); border-radius: var(--radius);
          background: var(--surface); box-shadow: var(--shadow-pop) }
  .dock header { display: flex; justify-content: space-between; align-items: center;
                 padding: 8px 12px; border-bottom: 1px solid var(--border) }
  .dock p { margin: 0; padding: 12px; color: var(--muted) }
  #menu { border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); color: var(--text) }
</style>

<div class="dock">
  <header><strong>Chat</strong> <button id="more" popovertarget="menu">More</button></header>
  <p id="text">${text}</p>
</div>
<div id="menu" popover>Mute · Close</div>
<output id="reach"></output> <output id="cookie"></output> <output id="origin"></output>
<script>
  let reach, cookie
  try { reach = 'read ' + parent.document.title } catch (e) { reach = 'blocked' }
  try { cookie = 'read ' + document.cookie } catch (e) { cookie = 'blocked' }
  document.getElementById('reach').textContent = reach
  document.getElementById('cookie').textContent = cookie
  document.getElementById('origin').textContent = origin
</script>
:::
`

const LIGHT = 'rgb(253, 253, 252)'
const DARK = 'rgb(19, 20, 23)'

/** The sketch's body: its background, margin and font, and its dock's border colour. */
const inside = (page: Page) =>
  page
    .frameLocator('[data-wp-sketch] iframe')
    .locator('body')
    .evaluate(body => ({
      bg: getComputedStyle(body).backgroundColor,
      margin: getComputedStyle(body).margin,
      border: getComputedStyle(body.querySelector('.dock')!).borderTopColor,
    }))

test(
  "iframe sketch: a popover works inside, the page is out of reach, @workpad/theme.css gives it the page's look, and an edit updates it",
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: SKETCH('No messages yet.'), plain: SKETCH('Plain.', '') } })
    const { browser: b, page, errors, newPage } = await browser({ colorScheme: 'light' })
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('s'))
    const frame = page.frameLocator('[data-wp-sketch] iframe')
    await frame.locator('#text').waitFor()
    await becomes(
      page.locator('.wp-window:not(.wp-chat-window) .wp-window-title'),
      'Chat dock',
      'in a window, its label the title',
    )
    await becomes(() => frame.locator('link[rel=stylesheet]').getAttribute('href'), '/_/theme.css')

    // the sandbox: no origin of the page's, so its document and its cookies are out of reach; its
    // inline script ran, though the page's own policy runs none
    await until('the sketch tried', async () => (await frame.locator('#reach').textContent()) || null)
    await becomes(frame.locator('#reach'), 'blocked')
    await becomes(frame.locator('#cookie'), 'blocked')
    await becomes(frame.locator('#origin'), 'null')
    await becomes(
      () => page.locator('[data-wp-sketch] iframe').getAttribute('sandbox'),
      'allow-scripts allow-popups allow-forms',
    )
    // opened on its own, at its address: sandboxed all the same, by its own policy
    const src = await page.locator('[data-wp-sketch] iframe').getAttribute('src')
    assert.match(String(src), /^\/_\/sandbox\/[0-9a-f]+\.html$/)
    const alone = await newPage()
    await alone.goto(new URL(src!, page.url()).href)
    await until('the sketch alone tried', async () => (await alone.locator('#cookie').textContent()) || null)
    await becomes(alone.locator('#cookie'), 'blocked')
    await becomes(alone.locator('#origin'), 'null')
    await alone.close()

    // the browser's own parts: a popover opens from its button
    await frame.locator('#more').click()
    await becomes(() => frame.locator('#menu').evaluate(m => m.matches(':popover-open')), true)

    // the page's look, from the stylesheet it links
    await until('the theme loads', async () => (await inside(page)).bg === LIGHT || null)
    await becomes(() => inside(page), { bg: LIGHT, margin: '0px', border: 'rgb(227, 229, 233)' })
    await becomes(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor), LIGHT)
    const shots = process.env.WORKPAD_SHOTS
    if (shots) await page.locator('.wp-window:not(.wp-chat-window)').screenshot({ path: path.join(shots, 'sketch-light.png') })

    // an edit updates the frame
    proj.page('s', SKETCH('Two new messages.'))
    await until(
      'the edit shows',
      async () =>
        (await frame
          .locator('#text')
          .textContent()
          .catch(() => null)) === 'Two new messages.' || null,
    )

    // dark follows the system (not the page's toggle, which a frame doesn't see)
    const dark = await b.newPage({ colorScheme: 'dark' })
    await dark.goto(proj.url('s'))
    await dark.frameLocator('[data-wp-sketch] iframe').locator('#text').waitFor()
    await until('dark', async () => (await inside(dark)).bg === DARK || null)
    await becomes(async () => (await inside(dark)).border, 'rgb(43, 46, 52)')
    if (shots) {
      await dark.frameLocator('[data-wp-sketch] iframe').locator('#more').click()
      await dark.locator('.wp-window:not(.wp-chat-window)').screenshot({ path: path.join(shots, 'sketch-dark.png') })
    }

    // without the link: a blank document, the browser's own look
    const plain = await newPage()
    await plain.goto(proj.url('plain'))
    await plain.frameLocator('[data-wp-sketch] iframe').locator('#text').waitFor()
    const blank = await inside(plain)
    assert.equal(blank.bg, 'rgba(0, 0, 0, 0)', 'no background of its own')
    assert.equal(blank.margin, '8px', "the browser's margin")
    assert.equal(blank.border, 'rgb(0, 0, 0)', 'no variables: currentColor')
    assert.deepEqual(errors, [])
  },
)

test(
  "iframe sketch: under a shared server, @workpad/theme.css is under the project's base",
  { timeout: 60000 },
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-sketch-')))
    const pages = path.join(root, 'jobs', 'sketchy', '.workpad', 'pages')
    fs.mkdirSync(pages, { recursive: true })
    fs.writeFileSync(path.join(pages, 's.md'), SKETCH('Under a base.'))
    const machine = path.join(root, 'machine')
    fs.mkdirSync(machine)
    fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/jobs/*'] } } }))
    const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
    const server = http.createServer((req, res) => void hub.handle(req, res))
    server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const { browser: b, page, errors } = await browser({ colorScheme: 'light' })
    t.after(async () => {
      await b.close()
      hub.close()
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    })
    // the page, as the overview links it: below the project's base
    await page.goto(`${origin}/`)
    const href = await until('the overview links the page', async () =>
      page.$$eval(
        'a[href]',
        links => links.map(a => a.getAttribute('href')!).find(h => /sketchy.*\/s$/.test(h)) ?? null,
      ),
    )
    const base = href.replace(/\/s$/, '')
    assert.notEqual(base, '', 'served below a base')
    await page.goto(origin + href)
    await page.frameLocator('[data-wp-sketch] iframe').locator('#text').waitFor()
    await becomes(
      () => page.frameLocator('[data-wp-sketch] iframe').locator('link[rel=stylesheet]').getAttribute('href'),
      `${base}/_/theme.css`,
    )
    await becomes(
      async () => String(await page.locator('[data-wp-sketch] iframe').getAttribute('src')).startsWith(`${base}/_/sandbox/`),
      true,
      'at an address under the base',
    )
    await until('the theme loads under the base', async () => (await inside(page)).bg === LIGHT || null)
    assert.deepEqual(errors, [])
  },
)
