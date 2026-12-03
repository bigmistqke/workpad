// A sketch: `:::iframe` around HTML, in a frame of its own: the browser's parts work in it (a
// popover), the sandbox keeps it from the page, it has the page's theme (pinned too), and editing it
// updates the frame. With WORKPAD_SHOTS set, screenshots of it, light and dark, go in that folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const SKETCH = (text: string) => `# Sketch

:::iframe[Chat dock]{height=260 compose=window}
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
<output id="reach"></output>
<script>
  let reach
  try { reach = 'read ' + parent.document.title } catch (e) { reach = 'blocked' }
  document.getElementById('reach').textContent = reach
</script>
:::
`

test(
  "iframe sketch: a popover works inside, the page is out of reach, the theme is the page's, and an edit updates it",
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: SKETCH('No messages yet.') } })
    const { browser: b, page, errors } = await browser({ colorScheme: 'light' })
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('s'))
    const frame = page.frameLocator('[data-wp-sketch] iframe')
    await frame.locator('#text').waitFor()
    assert.equal(
      await page.locator('.wp-window .wp-window-title').textContent(),
      'Chat dock',
      'the label titles the window',
    )

    // the sandbox: no origin of the page's, so its document is out of reach
    await until('the sketch tried', async () => (await frame.locator('#reach').textContent()) || null)
    assert.equal(await frame.locator('#reach').textContent(), 'blocked')
    assert.equal(
      await page.locator('[data-wp-sketch] iframe').getAttribute('sandbox'),
      'allow-scripts allow-popups allow-forms',
    )

    // the browser's own parts: a popover opens from its button
    await frame.locator('#more').click()
    assert.equal(await frame.locator('#menu').evaluate(m => m.matches(':popover-open')), true)
    assert.ok(await frame.locator('#menu').isVisible())

    // the page's theme inside: its background, and a variable
    const inside = () =>
      frame.locator('body').evaluate(body => ({
        bg: getComputedStyle(body).backgroundColor,
        border: getComputedStyle(body.querySelector('.dock')!).borderTopColor,
      }))
    const outside = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    assert.equal((await inside()).bg, await outside())
    assert.equal((await inside()).bg, 'rgb(253, 253, 252)')
    assert.equal((await inside()).border, 'rgb(227, 229, 233)')
    const shots = process.env.WORKPAD_SHOTS
    if (shots) await page.locator('.wp-window').screenshot({ path: path.join(shots, 'sketch-light.png') })

    // the reader pins dark: the sketch follows
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await until('the sketch is dark', async () => (await inside().catch(() => null))?.bg === 'rgb(19, 20, 23)' || null)
    assert.equal(await outside(), 'rgb(19, 20, 23)')
    assert.equal((await inside()).border, 'rgb(43, 46, 52)')
    if (shots) {
      await frame.locator('#more').click()
      await page.locator('.wp-window').screenshot({ path: path.join(shots, 'sketch-dark.png') })
    }

    // an edit updates the frame, and it stays dark
    proj.page('s', SKETCH('Two new messages.'))
    await until(
      'the edit shows',
      async () =>
        (await frame
          .locator('#text')
          .textContent()
          .catch(() => null)) === 'Two new messages.' || null,
    )
    await until('still dark', async () => (await inside().catch(() => null))?.bg === 'rgb(19, 20, 23)' || null)

    // back to the system's: light again
    await page.evaluate(() => {
      delete document.documentElement.dataset.theme
    })
    await until('light again', async () => (await inside().catch(() => null))?.bg === 'rgb(253, 253, 252)' || null)
    assert.deepEqual(errors, [])
  },
)
