// ```js live: the script runs in a sandboxed frame and shows what it returns; ctx.run runs a live
// command of the config and gives its result, a command that isn't live is refused, a write is
// refused under wb: 'read', the frame reaches nothing itself; the block runs again when the
// command's result is pushed (its every) and when workpad's state it read changes; ↻ runs it afresh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const CONFIG = `import fs from 'node:fs'
const file = new URL('../count.txt', import.meta.url)
export default {
  commands: {
    count: { description: 'the count in count.txt', live: true, every: '1s', run: () => Number(fs.readFileSync(file, 'utf8')) },
    deploy: { description: 'not for pages', run: () => 'deployed' },
  },
}
`

const PAGE = (reach: string) => `# Live

\`\`\`js live title="Count"
const n = await ctx.run('count')
return number(n, { label: 'count', trend: [n - 1] })
\`\`\`

\`\`\`js live title="Deploy"
return await ctx.run('deploy')
\`\`\`

\`\`\`js live title="Hold"
await ctx.wb.hold('live#q', 'waits')
return 'held'
\`\`\`

\`\`\`js live title="Forms"
const forms = await ctx.wb.forms()
return table(forms.map(f => ({ name: f.name, state: f.state })))
\`\`\`

\`\`\`js live title="Fetch"
try {
  await fetch('${reach}', { mode: 'no-cors' })
  return 'reached'
} catch {
  return 'blocked'
}
\`\`\`

:::form{name=q}
:radio[Yes]{name=x} :radio[No]{name=x}
:::
`

test(
  'live: the script runs in its frame, ctx.run gives a live command its result and refuses another, a write is refused under read, the block runs again on a pushed result and a change',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { live: PAGE('') }, files: { 'count.txt': '1' } })
    // the frame tries the server itself, which a page of its own could reach
    proj.page('live', PAGE(proj.url('api/health')))
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('live'))
    const block = (title: string) => page.locator('.wp-widget', { has: page.locator('.wp-widget-title', { hasText: title }) })
    const inside = (title: string) => block(title).frameLocator('iframe')
    const text = async (title: string) => (await inside(title).locator('#out').textContent().catch(() => null)) ?? ''

    // a live command: its result, shown with the number view
    await until('the count shown', async () => (await inside('Count').locator('.value').textContent().catch(() => null)) === '1', 15000)
    assert.match(await text('Count'), /count/)
    assert.equal(await block('Count').getAttribute('data-state'), 'ok')
    assert.match((await block('Count').locator('.wp-widget-when').textContent()) ?? '', /updated/)
    assert.equal(await block('Count').locator('iframe').getAttribute('sandbox'), 'allow-scripts', 'no same origin')
    const height = await block('Count').locator('iframe').evaluate(f => f.getBoundingClientRect().height)
    assert.ok(height > 20, `the frame is as tall as what it shows (${height})`)

    // a command that isn't live, and a write under wb: 'read': refused, said on the block
    await until('deploy refused', async () => /deploy is not a live command/.test(await text('Deploy')) || null, 10000)
    assert.equal(await block('Deploy').getAttribute('data-state'), 'error')
    await until('hold refused', async () => /ctx\.wb\.hold: refused: .*may only read/.test(await text('Hold')) || null, 10000)
    assert.equal(proj.events().filter(e => e.type === 'workpad:hold').length, 0, 'nothing held')
    // the frame itself reaches nothing
    await until('fetch blocked', async () => (await text('Fetch')) === 'blocked' || null, 10000)

    // workpad's state it read: the form's state, again when it changes
    await until('the form open', async () => /qopen/.test(await text('Forms')) || null, 10000)
    proj.cli('hold', 'live', 'q', 'waits for the count')
    await until('the form held', async () => /qheld/.test(await text('Forms')) || null, 10000)

    // the command's every: a new result is pushed and the block runs again, a changed value shows
    fs.writeFileSync(path.join(proj.dir, 'count.txt'), '2')
    await until('the count pushed', async () => (await inside('Count').locator('.value').textContent()) === '2', 10000)
    assert.match((await inside('Count').locator('.trend').textContent()) ?? '', /▲ \+1/)

    if (process.env.LIVE_SHOTS) {
      await page.waitForTimeout(3500)
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await page.waitForTimeout(300)
        await page.screenshot({ path: path.join(process.env.LIVE_SHOTS, `live-${scheme}.png`), fullPage: true })
      }
    }

    // ↻: fresh data now
    fs.writeFileSync(path.join(proj.dir, 'count.txt'), '5')
    await block('Count').locator('.wp-widget-again').click()
    await until('the count fresh', async () => (await inside('Count').locator('.value').textContent()) === '5', 5000)

    // the command line runs a live command too, and prints its result
    assert.equal(proj.cli('count').trim(), '5')

    assert.deepEqual(
      errors.filter(e => !/Content Security Policy|Failed to fetch|ERR_|502|403/.test(e)),
      [],
      'no errors beyond what the blocks were refused',
    )
  },
)
