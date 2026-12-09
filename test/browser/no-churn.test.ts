// After a page update, the page writes only what changed. An update of a paragraph above or below a
// chat (whose agent message holds a settled form and tabs) used to rewrite, with the same values, the
// folded form's texts, its `hidden` lists, the tabs' attributes and the windows' buttons: a re-layout,
// and a chat that collapsed and filled again. Nothing inside the chats' windows, nor in a form
// of the page, may mutate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, project, still, until } from './project.ts'

const chat = ':::chat{name=talk}\n:::'
const page = (above: string, below: string) =>
  `# P\n\n${above}\n\nText.\n\n:::form{name=plain chat=false}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n\n${chat}\n\n${below}\n`

const MESSAGE = [
  ':::form[Ship it?]{name=ship}',
  ':radio[Yes]{name=x} :radio[No]{name=x}',
  ':::',
  '',
  '::::tabs[Two]',
  ':::item[A]',
  'First.',
  ':::',
  '',
  ':::item[B]',
  'Second.',
  ':::',
  '::::',
].join('\n')

test('no churn: a page update leaves the chats, a settled form and tabs unwritten', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: page('Above.', 'Below.') } })
  const { browser: b, page: tab } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--page',
    'p',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'talk', text: MESSAGE }),
  )
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  await tab.context().addCookies([{ name: 'wp-token', value: token, url: proj.url('p') }])
  await tab.goto(proj.url('p'))
  await tab.waitForSelector('[data-chat=talk] form[name="talk/ship"]')
  await tab.waitForSelector('[data-chat=talk] .wp-tabs-tab')
  const settle = proj.run(['settle', 'p', 'talk/ship'])
  assert.equal(settle.status, 0, settle.stdout + settle.stderr)
  await tab.waitForSelector('[data-chat=talk] form[name="talk/ship"][data-wp-folded] .wp-folded')
  // the second tab shows: its state is what a patch has to keep
  await tab.locator('[data-chat=talk] .wp-tabs-tab').nth(1).click()
  await tab.waitForTimeout(500)

  // a first update marks what is new once (the blocks' keys, the buttons of windows drawn after the
  // page loaded); it is the ones after it that have to leave everything be
  proj.page('p', page('Above, warmed up.', 'Below.'))
  await tab.waitForFunction(() => document.body.textContent?.includes('warmed up'))
  await tab.waitForTimeout(1000)

  await tab.evaluate(() => {
    const w = window as any
    w.patched = 0
    w.mutations = []
    document.addEventListener('wp-patched', () => w.patched++)
    const path = (el: Node | null) => {
      const parts: string[] = []
      for (let e = el instanceof Element ? el : (el?.parentElement ?? null); e && e.id !== 'wp-main'; e = e.parentElement)
        parts.unshift(e.tagName.toLowerCase() + (e.classList[0] ? `.${e.classList[0]}` : ''))
      return parts.join(' > ')
    }
    new MutationObserver(records => {
      for (const r of records) {
        const el = r.target instanceof Element ? r.target : r.target.parentElement
        if (!el?.closest('.wp-chat-window, form.wp-form')) continue
        w.mutations.push(
          `${r.type} ${r.attributeName ?? ''} ${path(r.target)} +${r.addedNodes.length} -${r.removedNodes.length} was ${r.oldValue} now ${
            r.attributeName ? (r.target as Element).getAttribute(r.attributeName) : ''
          }`,
        )
      }
    }).observe(document.getElementById('wp-main')!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
    })
  })
  const rounds: [string, string, string][] = [
    ['above', 'Above, and more above.', 'Below.'],
    ['below', 'Above, and more above.', 'Below, and more below.'],
  ]
  for (const [what, above, below] of rounds) {
    const before = await tab.evaluate(() => (window as any).patched)
    proj.page('p', page(above, below))
    await until(`the ${what} edit patched`, async () => ((await tab.evaluate(() => (window as any).patched)) > before ? true : null))
    await still()
    const mutations: string[] = await tab.evaluate(() => (window as any).mutations)
    assert.deepEqual(mutations, [], `after the ${what} edit`)
  }
  // the state is still shown
  await becomes(() => tab.locator('[data-chat=talk] .wp-tabs-window').getAttribute('data-wp-tab'), '1')
  await becomes(() => tab.locator('[data-chat=talk] .wp-folded-choice').isVisible(), true)
})
