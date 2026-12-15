// A window's bar sticks to the top of the view, under the page's header, while any of the window is
// in view, and leaves with it: a form's, a window block's. A window in an open details
// stacks under that details' summary. With STICKY_SHOTS set to a folder, screenshots of the page with
// a bar stuck, in light and dark.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import type { Page } from 'playwright'
import { becomes, browser, project, steady, until } from './project.ts'

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}.`).join('\n\n')
const PAGE = `# Sticky bars

${filler(6, 'Above')}

:::form[Which of these do we keep?]{name=tall}
${filler(40, 'Form line')}

:radio[one]{name=x} :radio[two]{name=x}
:::

${filler(6, 'Between')}

::::details[Outer]{open}
${filler(3, 'Outer text')}

:::window[Inside]
${filler(40, 'Window line')}
:::

${filler(30, 'More outer')}
::::

${filler(30, 'After')}
`

const top = (page: Page, selector: string) => page.locator(selector).first().evaluate(el => el.getBoundingClientRect().top)
const bottom = (page: Page, selector: string) => page.locator(selector).first().evaluate(el => el.getBoundingClientRect().bottom)
const scrollPast = async (page: Page, selector: string, by: number) => {
  await page.locator(selector).first().evaluate((el, by) => scrollTo(0, el.getBoundingClientRect().top + scrollY + by), by)
  await steady('the page scrolled', () => page.evaluate(() => scrollY))
}

/** The bars that paint what is behind their window around themselves (base.css: up the view, so
 *  a bar stuck halfway down reads as a box of its own) with nothing between them and their window
 *  that cuts that off: it would cover what is above them, a chat's messages, the page. */
const uncut = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.wp-body .wp-window-bar')]
      // the cover: a shadow spread as far as the view is tall
      .filter(bar => Number(/ (\d+)px$/.exec(getComputedStyle(bar).boxShadow)?.[1] ?? 0) >= innerHeight)
      .filter(bar => {
        const window = bar.closest('.wp-window')!
        for (let el = bar.parentElement; el; el = el.parentElement) {
          const s = getComputedStyle(el)
          if (s.clipPath !== 'none' || /clip|hidden|auto|scroll/.test(s.overflow)) return false
          if (el === window) break
        }
        return true
      })
      .map(bar => bar.innerText.trim().slice(0, 40)),
  )

test("a window's bar sticks under the header while the window is in view, and goes with it", { timeout: 90000 }, async t => {
  const proj = await project({ pages: { s: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(proj.url('s'))
  await page.locator('form[name=tall] > .wp-fold > .wp-window-bar').waitFor()
  await until('placed', () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height') || null))
  const nav = await page.$eval('.wp-nav', el => el.getBoundingClientRect().height)
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1.5, `${what}: ${got} vs ${want}`)

  // the form's: its top above the view, its bar under the header; past the form, gone with it
  const form = 'form[name=tall]'
  const formBar = `${form} > .wp-fold > .wp-window-bar`
  await scrollPast(page, form, 400)
  await becomes(async () => (await top(page, form)) < nav - 100, true, 'the form starts above the view')
  near(await top(page, formBar), nav, "the form's bar under the header")
  await scrollPast(page, 'text=Between 1.', 50)
  await becomes(async () => (await bottom(page, formBar)) < nav + 1, true, "the form's bar went up with its form")

  // a window in an open details: under the details' summary
  const inner = 'details:not(.wp-fold) .wp-window > .wp-window-bar'
  await scrollPast(page, inner, 300)
  const summaryBar = page.locator('details:not(.wp-fold) > summary', { hasText: 'Outer' })
  near(await summaryBar.evaluate(el => el.getBoundingClientRect().top), nav, "the details' summary under the header")
  const summaryHeight = await summaryBar.evaluate(el => el.getBoundingClientRect().height)
  near(await top(page, inner), nav + summaryHeight, "the window's bar under the summary")
  if (process.env.STICKY_SHOTS) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await scrollPast(page, form, 400)
      await page.screenshot({ path: path.join(process.env.STICKY_SHOTS, `sticky-bar-form-${scheme}.png`) })
      await scrollPast(page, inner, 300)
      await page.screenshot({ path: path.join(process.env.STICKY_SHOTS, `sticky-bar-nested-${scheme}.png`) })
    }
  }
  await scrollPast(page, 'text=After 1.', 0)
  await becomes(
    async () => (await bottom(page, inner)) < nav + summaryHeight + 1,
    true,
    "the window's bar went up with its window",
  )
  assert.deepEqual(errors, [])
})

test("a question in a chat's message sticks its bar at the top of the chat's messages, which scroll by themselves", { timeout: 90000 }, async t => {
  const proj = await project({ pages: { c: `# Chat\n\n${filler(4, 'Above')}\n\n:::chat{name=talk height=400}\n:::\n\n${filler(30, 'After')}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  // an agent's message holding a question longer than the chat shows
  proj.cli(
    'append',
    '--page',
    'c',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({
      chat: 'talk',
      text: `Before the question.\n\n:::form[A question with a long body to scroll through?]{name=long}\n${filler(30, 'Question line')}\n\n- :radio[Yes]{name=a}\n- :radio[No]{name=a}\n:::\n\nAfter the question.`,
    }),
  )
  await page.goto(proj.url('c'))
  const list = page.locator('.wp-chat-window[data-chat=talk] .wp-chat-messages')
  const bar = list.locator('form[name="talk/long"] > .wp-fold > .wp-window-bar')
  await bar.waitFor()
  // the chat in view, its messages scrolled to the middle of the question: its start above the list's top
  await page.locator('.wp-chat-window[data-chat=talk]').evaluate(el => el.scrollIntoView({ block: 'center' }))
  await list.evaluate(el => {
    const form = el.querySelector('form[name="talk/long"]')!
    el.scrollTop += form.getBoundingClientRect().top - el.getBoundingClientRect().top + 300
  })
  await steady('the list scrolled', () => list.evaluate(el => el.scrollTop))
  // its bar at the top of the messages, not as far down as the page's header and the chat's bar
  await becomes(
    async () => {
      const [b, l] = await Promise.all([bar.boundingBox(), list.boundingBox()])
      return Math.abs(b!.y - l!.y) < 1.5
    },
    true,
    "the question's bar at the top of the chat's messages",
  )
  assert.deepEqual(errors, [])
})

test("a question's chat, reaching the top, pushes the question's bar off and sticks its own bar where the question's was", { timeout: 90000 }, async t => {
  const page_ = `# Chat under its question\n\n${filler(4, 'Above')}\n\n:::form[A question long enough to take two lines of the bar when the window is narrow, as on the page it came from]{name=q}\n:radio[one]{name=x} :radio[two]{name=x}\n:::\n\n${filler(40, 'Below')}\n`
  const proj = await project({ pages: { p: page_ } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cliAll(
    Array.from({ length: 12 }, (_, i) => [
      'append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'q', text: `Message ${i + 1}, long enough to take a line or two in the chat's messages.` }),
    ]),
  )
  await page.setViewportSize({ width: 700, height: 700 })
  await page.goto(proj.url('p'))
  const chat = page.locator('.wp-chat-window[data-chat="q"]')
  await chat.locator('.wp-chat-message').first().waitFor()
  await steady('the page drawn', () => page.evaluate(() => document.body.scrollHeight))
  // the chat's top under the header: the question's bar went with its question, above the chat's.
  // Scrolled there on each look: what is drawn above it late (under load) moves it down
  const bars = () =>
    page.evaluate(async () => {
      const top = document.querySelector('.wp-chat-window[data-chat="q"]')!.getBoundingClientRect().top
      if (Math.abs(top - 40) > 0.5) {
        window.scrollBy(0, top - 40)
        await new Promise(requestAnimationFrame)
      }
      const nav = document.querySelector('.wp-nav')!.getBoundingClientRect().bottom
      const form = document.querySelector('form[name=q]')!.querySelector(':scope > .wp-fold > .wp-window-bar')!.getBoundingClientRect()
      const chat = document.querySelector('.wp-chat-window[data-chat="q"]')!.querySelector(':scope > .wp-fold > .wp-window-bar, :scope > .wp-window-bar')!.getBoundingClientRect()
      const hit = document.elementFromPoint(chat.left + chat.width / 2, chat.top + chat.height / 2)
      return { stuck: Math.round(chat.top - nav), above: form.bottom <= chat.top + 1, own: !!hit?.closest('.wp-chat-window') }
    })
  await becomes(bars, { stuck: 0, above: true, own: true }, "the chat's bar under the header, the question's above it")
  assert.deepEqual(errors, [])
})

test('a window inside tabs, whose body scrolls by itself, draws its bar under the bars around it', { timeout: 90000 }, async t => {
  const page_ = `# Nested bars

::::::form[Which one?]{name=q}
:::::tabs{same-height}
::::item[One]
:::iframe{height=300}
<p>One</p>
:::
::::
::::item[Two]
:::iframe{height=300}
<p>Two</p>
:::
::::
:::::

:radio[one]{name=x} :radio[two]{name=x}
::::::
`
  const proj = await project({ pages: { p: page_ } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.locator('.wp-tabs-window').waitFor()
  const order = () =>
    page.evaluate(() => {
      const z = (bar: Element | null) => (bar ? parseInt(getComputedStyle(bar).zIndex) || 0 : null)
      const form = document.querySelector('form[name=q]')!
      const tabs = form.querySelector('.wp-tabs-window')!
      const inner = tabs.querySelector('.wp-tabs-item .wp-window')
      return {
        form: z(form.querySelector(':scope > .wp-fold > .wp-window-bar')),
        tabs: z(tabs.querySelector(':scope > .wp-window-bar')),
        inner: z(inner?.querySelector(':scope > .wp-window-bar') ?? null),
      }
    })
  const o = await steady('the bars placed', order)
  assert.ok(o.inner !== null, 'a window inside the tabs')
  assert.ok(o.form! > o.tabs! && o.tabs! > o.inner!, `each bar under the one around it: ${JSON.stringify(o)}`)
  assert.deepEqual(errors, [])
})

test("a question folded into its card once answered sticks its bar right under the header, as the open question did", { timeout: 90000 }, async t => {
  const page_ = `# Folding\n\n${filler(4, 'Above')}\n\n:::form[Which one?]{name=q}\n:radio[one]{name=x} :radio[two]{name=x}\n:::\n\n${filler(40, 'Below')}\n`
  const proj = await project({ pages: { p: page_ } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.check('form[name=q] input[value="one"]')
  await page.click('form[name=q] button.wp-primary')
  await proj.handle('q')
  await page.waitForSelector('form[name=q][data-wp-folded] .wp-folded')
  // the card's top a little above the header's bottom: its bar stuck
  await page.locator('form[name=q]').evaluate(f => window.scrollBy(0, f.getBoundingClientRect().top - 30))
  const gap = () =>
    page.evaluate(() => {
      const nav = document.querySelector('.wp-nav')!.getBoundingClientRect().bottom
      const bar = document.querySelector('form[name=q] .wp-folded > .wp-window-bar')!.getBoundingClientRect().top
      return Math.round(bar - nav)
    })
  await becomes(gap, 0, "the card's bar right under the header")
  // what its bar paints around itself is cut at the card, not laid over the page above it
  assert.deepEqual(await uncut(page), [], 'every bar that paints around itself is cut to its window')
  assert.deepEqual(errors, [])
})

test("an answered question's chat, opened from its card, sticks its bar right under the header once the card has gone by", { timeout: 90000 }, async t => {
  const page_ = `# Folding\n\n${filler(4, 'Above')}\n\n:::form[Which one?]{name=q}\n:radio[one]{name=x} :radio[two]{name=x}\n:::\n\n${filler(40, 'Below')}\n`
  const proj = await project({ pages: { p: page_ } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cliAll(
    Array.from({ length: 12 }, (_, i) => [
      'append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'q', text: `Message ${i + 1}, long enough to take a line or two in the chat's messages.` }),
    ]),
  )
  await page.goto(proj.url('p'))
  await page.check('form[name=q] input[value="one"]')
  await page.click('form[name=q] button.wp-primary')
  await proj.handle('q')
  await page.waitForSelector('form[name=q][data-wp-folded] .wp-folded')
  // drawn anew with the question answered: it opens as a question, then folds into its card
  await page.reload()
  await page.waitForSelector('form[name=q][data-wp-folded] .wp-folded')
  await page.locator('form[name=q] .wp-folded-chat-open').click()
  const chat = page.locator('form[name=q] .wp-chat-window')
  await chat.locator('.wp-chat-message').first().waitFor()
  // the card above the view, the chat's bar stuck
  await chat.evaluate(c => window.scrollBy(0, c.getBoundingClientRect().top + 150))
  const gap = () =>
    page.evaluate(() => {
      const nav = document.querySelector('.wp-nav')!.getBoundingClientRect().bottom
      const bar = document.querySelector('form[name=q] .wp-chat-window > .wp-window-bar')!.getBoundingClientRect().top
      return Math.round(bar - nav)
    })
  await becomes(gap, 0, "the chat's bar right under the header")
  assert.deepEqual(errors, [])
})
