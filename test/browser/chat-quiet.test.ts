// A quiet chat message (`chat:message` with `quiet: true`, `workpad append --quiet`): a status line,
// an agent's tool call. It shows in its chat as any message, but it is no news: not unread (no
// badge, no toast, not counted for the overview), and an edit in place doesn't mark it new.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, still, until } from './project.ts'

// the chat far below the top, so a message in it is out of view (and stays unread) until gone to
const PAGE = `# P\n\n${Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join('\n\n')}\n\n:::chat{name=talk}\n:::\n`

const append = (proj: Awaited<ReturnType<typeof project>>, text: string, ...flags: string[]) =>
  proj.logged(
    proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text }), ...flags),
  )

test('a quiet message shows in its chat, but is not unread: no badge, no toast, not counted', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.clock.install()
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea', { state: 'attached' })
  const awaiting = () =>
    page.evaluate(async () => {
      const pages = (await (await fetch('/api/wp/pages')).json()) as { page: string; awaiting: number }[]
      return pages.find(p => p.page === 'p')!.awaiting
    })
  const toast = page.locator('[data-pill=unread]')
  const badge = page.locator('[data-chat=talk] .wp-unread-badge')

  const quiet = append(proj, 'Read src/a.ts', '--quiet')
  assert.equal(quiet.data.quiet, true)
  await page.waitForSelector(`[data-wp-message="${quiet.id}"] .wp-chat-bubble >> text=Read src/a.ts`, { state: 'attached' })
  // past the unread toast's 1 s delay (src/client/page/waiting.ts)
  await page.clock.fastForward(1100)
  await still()
  await becomes(() => toast.isHidden(), true, 'no toast for a quiet message')
  await becomes(() => badge.count(), 0, 'no badge on its chat')
  assert.equal(await awaiting(), 0, 'nor does the server count it')

  // a message that isn't quiet, the same way: unread, counted, toasted
  append(proj, 'Done: it reads the file now.')
  await toast.waitFor({ state: 'visible' })
  await becomes(() => toast.getAttribute('aria-label'), 'unread: 1')
  await becomes(() => badge.textContent(), '1')
  assert.equal(await awaiting(), 1)
  assert.deepEqual(errors, [])
})

test('a quiet message edited in place is not marked new; a message that isn’t is', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const quiet = append(proj, 'Reading src/a.ts', '--quiet')
  const loud = append(proj, 'before')
  await page.goto(proj.url('p'))
  await page.waitForSelector(`[data-wp-message="${loud.id}"] .wp-chat-bubble[data-md]`)
  await still()
  const marked = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-chat=talk] .wp-new')].map(b => b.textContent!.trim()),
    )
  await becomes(marked, [], 'neither is new')
  // every mark from now on, also one seen and faded at once
  await page.evaluate(() => {
    const w = window as unknown as { everMarked: string[] }
    w.everMarked = []
    new MutationObserver(records => {
      for (const r of records)
        if ((r.target as Element).classList.contains('wp-new')) w.everMarked.push((r.target as Element).textContent!.trim())
    }).observe(document.querySelector('[data-chat=talk]')!, { subtree: true, attributeFilter: ['class'] })
  })
  const everMarked = () => page.evaluate(() => [...new Set((window as unknown as { everMarked: string[] }).everMarked)])
  proj.cli('edit', quiet.id, '--data', JSON.stringify({ text: 'Read src/a.ts' }))
  await page.waitForSelector(`[data-wp-message="${quiet.id}"] .wp-chat-bubble >> text=Read src/a.ts`)
  await still()
  await becomes(everMarked, [], 'the quiet one edited: never marked new')
  proj.cli('edit', loud.id, '--data', JSON.stringify({ text: 'after' }))
  await until('the edit marked new', async () => ((await marked()).includes('after') ? true : null))
  await becomes(marked, ['after'])
  await becomes(everMarked, ['after'])
  assert.deepEqual(errors, [])
})
