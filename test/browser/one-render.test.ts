// A page update that brings a new chat (a new form's) is drawn in one frame: the chat's module is
// loaded before the patch, so no frame shows its box empty, everything under it to jump down a frame
// later (page/main.ts, loadIslands).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const PAGE = `# One render\n\nAbove.\n\n:::form[Which first?]{name=first}\n- :radio[A]{name=a}\n- :radio[B]{name=a}\n:::\n\nBelow.\n`

test('an update that adds a form draws its chat in the same frame: no frame shows the chat empty', { timeout: 90000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('form[name=first] .wp-chat-window', { state: 'attached' })
  await until('live', async () => (await page.evaluate(() => document.documentElement.hasAttribute('data-wp-live'))) || null)
  let source = PAGE
  for (const run of [1, 2, 3]) {
    // every painted frame: is the new form's chat there, and drawn?
    await page.evaluate(run => {
      const w = window as unknown as { frames_: { host: boolean; drawn: boolean }[] }
      w.frames_ = []
      const tick = () => {
        const host = document.querySelector(`form[name="new${run}"] [data-wp-island]`)
        w.frames_.push({ host: !!host, drawn: !!host?.querySelector('.wp-chat-window') })
        if (!host?.querySelector('.wp-chat-window') || w.frames_.length < 5) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, run)
    source += `\n:::form[Which next, ${run}?]{name=new${run}}\n- :radio[C]{name=c}\n- :radio[D]{name=c}\n:::\n`
    proj.page('p', source)
    await becomes(
      () => page.evaluate(run => !!document.querySelector(`form[name="new${run}"] .wp-chat-window`), run),
      true,
      `the chat of form ${run} drawn`,
    )
    const frames = await page.evaluate(() => (window as unknown as { frames_: { host: boolean; drawn: boolean }[] }).frames_)
    assert.equal(frames.filter(f => f.host && !f.drawn).length, 0, `update ${run}: a frame showed the new chat empty`)
  }
  assert.deepEqual(errors, [])
})
