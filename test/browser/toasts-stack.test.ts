// Toasts (api.toast) are pills stacked at the bottom left of the window, under the bar's panels: a
// failure is red with its text and a ✕, its details unfold under it; nothing of them is at the top
// right or in the bar.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

// a plugin of the project's own, its browser module in .workpad/public/, handing toast() to the test
const CONFIG = `export default { plugins: [{ name: 'probe', setup: () => ({ client: 'probe.js' }) }] }\n`
const CLIENT = `export default (root, page, api) => {
  window.toast = (text, options) => {
    window.dismissed = 0
    return api.toast(text, { ...options, onDismiss: options?.kind === 'alert' ? () => window.dismissed++ : undefined })
  }
}\n`

type W = { toast(text: string, options?: object): { close(): void } }

test(
  'toasts stack at the bottom left; a failure is red with its ✕ and details; none at the top right or in the bar',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      config: CONFIG,
      pages: { p: '# P\n\nText.\n\n## One\n\nMore.\n' },
      files: { '.workpad/public/probe.js': CLIENT },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    await until('the plugin', () => page.evaluate(() => 'toast' in window || null))

    // a task list, then a failure: pills of their own in one stack
    await page.evaluate(() => (window as unknown as W).toast('probe · 3 / 9', { name: 'run', ms: 0, kind: 'quiet' }))
    await page.evaluate(() =>
      (window as unknown as W).toast('Could not send it', {
        name: 'fail',
        kind: 'alert',
        ms: 60000,
        details: 'The server said no, twice.',
      }),
    )
    const stack = page.locator('.wp-toasts[data-wp-frame=toasts][role=status]')
    const run = stack.locator('[data-toast=run]')
    const fail = stack.locator('[data-toast=fail]')
    await fail.waitFor({ state: 'visible' })
    await becomes(() => run.locator('.wp-toast-text').innerText(), 'probe · 3 / 9')
    await becomes(() => fail.locator('.wp-toast-text').innerText(), 'Could not send it')
    await becomes(() => fail.locator('.wp-toast-dismiss').count(), 1)
    const red = await fail.evaluate(el => {
      const probe = document.createElement('i')
      probe.style.backgroundColor = 'var(--bad)'
      document.body.append(probe)
      const bad = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { bg: getComputedStyle(el).backgroundColor, bad }
    })
    assert.equal(red.bg, red.bad, "the theme's red")

    // the stack: bottom left, one above the other, the newest at the bottom, under the bar's panels
    const at = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      return {
        run: r('[data-toast=run]'),
        fail: r('[data-toast=fail]'),
        h: innerHeight,
        z: Number(getComputedStyle(document.querySelector('.wp-toasts')!).zIndex),
        barZ: Number(getComputedStyle(document.querySelector('#wp-bar')!).zIndex),
      }
    })
    assert.ok(at.run.left < 40 && at.fail.left < 40, 'at the left')
    assert.ok(at.h - at.fail.bottom < 40, 'at the bottom')
    assert.ok(at.run.bottom <= at.fail.top, 'one above the other, the newest below')
    assert.ok(at.z < at.barZ, `under the bar and the dock (${at.z} < ${at.barZ})`)

    // the failure's details unfold under its line
    const details = fail.locator('.wp-toast-details')
    await becomes(() => details.isVisible(), false)
    await fail.locator('.wp-toast-more').click()
    await details.waitFor({ state: 'visible' })
    await becomes(async () => /said no/.test((await details.textContent())!), true)

    // nothing in the top-right corner, nothing in the bar
    await becomes(() => page.locator('#wp-corner .wp-toasts, #wp-corner .wp-toast').count(), 0, 'none in the corner')
    await becomes(() => page.locator('#wp-bar .wp-toast, #wp-bar .wp-toasts').count(), 0, 'none in the bar')

    // ✕ closes it and runs onDismiss; the task list stays
    await fail.locator('.wp-toast-dismiss').click()
    await fail.waitFor({ state: 'detached' })
    await becomes(() => page.evaluate(() => (window as unknown as { dismissed: number }).dismissed), 1)
    await becomes(() => run.isVisible(), true, 'the task list stays')
    assert.deepEqual(errors, [])
  },
)

test(
  'beside a docked chat or ☰’s panel the stack stays at the bottom when it fits, and hides when it does not',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      config: CONFIG,
      pages: { p: '# P\n\nText.\n\n:::form{name=pick}\nWhich logger?\n\n:radio[pino]{name=x}\n:radio[console]{name=x}\n:::\n' },
      files: { '.workpad/public/probe.js': CLIENT },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.goto(proj.url('p'))
    await until('the plugin', () => page.evaluate(() => 'toast' in window || null))
    await page.evaluate(() => (window as unknown as W).toast('Stays', { name: 'stay', ms: 0 }))
    const edges = (panel: string) =>
      page.evaluate(
        p => ({
          toast: document.querySelector('.wp-toasts')!.getBoundingClientRect().bottom,
          panel: document.querySelector(p)?.getBoundingClientRect().top ?? null,
          h: innerHeight,
        }),
        panel,
      )
    // moved by a transition: wait until it rests
    const rests = (what: string, test: (e: { toast: number; panel: number | null; h: number }) => boolean, panel: string) =>
      until(what, async () => (test(await edges(panel)) ? true : null))

    const win = page.locator('form[name=pick] .wp-chat-window')
    await win.locator('[data-wp-dock]').click()
    await page.locator('[data-wp-docked]:popover-open').waitFor({ state: 'visible' })
    const hidden = () =>
      page.evaluate(() => document.querySelector('.wp-toasts')!.hasAttribute('data-wp-under-dock'))
    // wide enough: the stack stays at the bottom, beside the docked window
    await rests('at the bottom beside the dock', e => e.h - e.toast < 40, '[data-wp-docked]:popover-open')
    await becomes(hidden, false, 'shown beside the dock')
    // too narrow for both, and a stack that reaches up into the window: hidden while it is docked
    await page.setViewportSize({ width: 420, height: 700 })
    await page.evaluate(() => {
      for (let i = 0; i < 6; i++) (window as unknown as W).toast(`More ${i}`, { name: `more-${i}`, ms: 0 })
    })
    await until('hidden under the dock', async () => ((await hidden()) ? true : null))
    await page.setViewportSize({ width: 1000, height: 700 })
    await until('shown again', async () => (!(await hidden()) ? true : null))
    await page.setViewportSize({ width: 420, height: 700 })
    await until('hidden again', async () => ((await hidden()) ? true : null))
    await page.locator('[data-wp-docked] .wp-dock-close').click()
    await until('shown once the dock closes', async () => (!(await hidden()) ? true : null))
    await page.setViewportSize({ width: 1000, height: 700 })
    await rests('back at the bottom', e => e.h - e.toast < 40, '[data-wp-docked]:popover-open')

    await page.click('#wp-bar .wp-bar-menu')
    await page.locator('#wp-outline:popover-open').waitFor()
    // ☰'s panel at the right: the stack stays at the bottom left, shown beside it
    await rests('at the bottom beside ☰’s panel', e => e.panel !== null && e.h - e.toast < 40, '#wp-outline')
    await becomes(hidden, false, 'shown beside ☰’s panel')
    await page.keyboard.press('Escape')
    await rests('back at the bottom again', e => e.h - e.toast < 40, '#wp-outline')
    assert.deepEqual(errors, [])
  },
)
