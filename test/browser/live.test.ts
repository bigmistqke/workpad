// ```js live: the script runs in a sandboxed frame and shows what it returns or yields. Its `fetch` and
// `EventSource` are workpad's own: a relative URL reaches one of the config's routes (a GET, a POST
// with a body, a stream of server-sent events the block shows event by event), `@workpad/…` workpad's
// API (a read; a write refused under live: { workpad: 'read' }), anything else is refused, and the
// frame reaches nothing by itself. The block runs again when workpad's state it read changes; ↻
// runs it afresh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, until } from './project.ts'

const CONFIG = `import fs from 'node:fs'
import { defineConfig, sse } from '@bigmistqke/workpad'
const file = new URL('../count.txt', import.meta.url)
const count = () => Number(fs.readFileSync(file, 'utf8'))
export default defineConfig({
  routes: {
    count: () => Response.json(count()),
    echo: async req => Response.json({ method: req.method, n: new URL(req.url).searchParams.get('n'), body: await req.text() }),
    // the count each time it changes, as server-sent events
    watch: () =>
      sse(async (send, signal) => {
        let last = null
        while (!signal.aborted) {
          const n = count()
          if (n !== last) send({ n })
          last = n
          await new Promise(r => setTimeout(r, 100))
        }
      }),
  },
})
`

const PAGE = (reach: string) => `# Live

\`\`\`js live title="Count"
const n = await (await fetch('count')).json()
return number(n, { label: 'count', trend: [n - 1] })
\`\`\`

\`\`\`js live title="Stream"
for await (const e of new EventSource('watch')) yield number(JSON.parse(e.data).n, { label: 'streamed' })
\`\`\`

\`\`\`js live title="Post"
const res = await fetch('echo?n=7', { method: 'POST', body: 'a body' })
const { method, n, body } = await res.json()
return \`\${method} \${n} \${body}\`
\`\`\`

\`\`\`js live title="Missing"
const res = await fetch('nope')
return \`\${res.status} \${(await res.json()).error}\`
\`\`\`

\`\`\`js live title="Hold"
await fetch('@workpad/forms/hold', { method: 'POST', body: JSON.stringify({ page: 'live', forms: ['q'], reason: 'waits' }) })
return 'held'
\`\`\`

\`\`\`js live title="Forms"
const forms = await (await fetch('@workpad/forms')).json()
return table(forms.map(f => ({ name: f.name, state: f.state })))
\`\`\`

\`\`\`js live title="Away"
try {
  await fetch('https://example.com/')
  return 'reached'
} catch (err) {
  return err.message
}
\`\`\`

\`\`\`js live title="Direct"
return await new Promise(resolve => {
  try {
    const x = new XMLHttpRequest()
    x.open('GET', '${reach}')
    x.onload = () => resolve('reached')
    x.onerror = () => resolve('blocked')
    x.send()
  } catch {
    resolve('blocked')
  }
})
\`\`\`

:::form{name=q}
:radio[Yes]{name=x} :radio[No]{name=x}
:::
`

test(
  "live: fetch and EventSource reach the config's routes and workpad's API, and nothing else; a stream shows each event; a change of what it read runs it again",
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
    // a route runs the project's code: the browser needs the project's token
    const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
    await page.goto(proj.url(`_/auth?token=${encodeURIComponent(token)}&to=${encodeURIComponent('/live')}`))
    const block = (title: string) => page.locator('.wp-widget', { has: page.locator('.wp-widget-title', { hasText: title }) })
    const inside = (title: string) => block(title).frameLocator('iframe')
    const text = async (title: string) => (await inside(title).locator('#out').textContent().catch(() => null)) ?? ''
    const value = async (title: string) => (await inside(title).locator('.value').textContent().catch(() => null)) ?? ''

    // a route's JSON, shown with the number view
    await until('the count shown', async () => (await value('Count')) === '1', 15000)
    assert.match(await text('Count'), /count/)
    assert.equal(await block('Count').getAttribute('data-state'), 'ok')
    assert.match((await block('Count').locator('.wp-widget-when').textContent()) ?? '', /updated/)
    assert.equal(await block('Count').locator('iframe').getAttribute('sandbox'), 'allow-scripts', 'no same origin')
    const height = await block('Count').locator('iframe').evaluate(f => f.getBoundingClientRect().height)
    assert.ok(height > 20, `the frame is as tall as what it shows (${height})`)

    // a POST with a body and a query; a route that isn't there answers 404
    await until('the post echoed', async () => (await text('Post')) === 'POST 7 a body' || null, 10000)
    await until('the missing route', async () => /^404 the config has no route nope/.test(await text('Missing')) || null, 10000)

    // a write under workpad: 'read' is refused; another site too; the frame reaches nothing itself
    await until('hold refused', async () => /POST @workpad\/forms\/hold: refused: .*may only read/.test(await text('Hold')) || null, 10000)
    assert.equal(await block('Hold').getAttribute('data-state'), 'error')
    assert.equal(proj.events().filter(e => e.type === 'workpad:hold').length, 0, 'nothing held')
    await until('another site refused', async () => /https:\/\/example\.com\/: refused: only the config's routes/.test(await text('Away')) || null, 10000)
    await until('the frame blocked', async () => (await text('Direct')) === 'blocked' || null, 10000)

    // workpad's state it read: the form's state, again when it changes
    await until('the form open', async () => /qopen/.test(await text('Forms')) || null, 10000)
    proj.cli('hold', 'live', 'q', 'waits for the count')
    await until('the form held', async () => /qheld/.test(await text('Forms')) || null, 10000)

    // a stream: each event shows as it comes, without running the script again
    await until('the stream shows the count', async () => (await value('Stream')) === '1', 10000)
    fs.writeFileSync(path.join(proj.dir, 'count.txt'), '2')
    await until('the stream shows the new count', async () => (await value('Stream')) === '2', 10000)
    assert.equal(await block('Stream').getAttribute('data-state'), 'ok')
    // nothing polls: the plain fetch shows what it had until ↻
    assert.equal(await value('Count'), '1')

    if (process.env.LIVE_SHOTS) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await page.waitForTimeout(300)
        await page.screenshot({ path: path.join(process.env.LIVE_SHOTS, `live-${scheme}.png`), fullPage: true })
      }
    }

    // ↻: fresh data now
    fs.writeFileSync(path.join(proj.dir, 'count.txt'), '5')
    await block('Count').locator('.wp-widget-again').click()
    await until('the count fresh', async () => (await value('Count')) === '5', 5000)
    assert.match((await inside('Count').locator('.trend').textContent()) ?? '', /▲ \+1/)
    // ↻ on a stream: it starts over, one stream at a time
    await block('Stream').locator('.wp-widget-again').click()
    fs.writeFileSync(path.join(proj.dir, 'count.txt'), '6')
    await until('the stream again', async () => (await value('Stream')) === '6', 10000)

    assert.deepEqual(
      errors.filter(e => !/Content Security Policy|Failed to fetch|ERR_|404|403/.test(e)),
      [],
      'no errors beyond what the blocks were refused',
    )
  },
)

test('live: under live: { workpad: \'write\' }, a block writes through @workpad/', { timeout: 60000 }, async t => {
  const proj = await project({
    config: `export default { live: { workpad: 'write' } }\n`,
    pages: {
      live: `# Live

\`\`\`js live title="Hold"
const res = await fetch('@workpad/forms/hold', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page: 'live', forms: ['q'], reason: 'waits' }) })
return res.status
\`\`\`

:::form{name=q}
:radio[Yes]{name=x} :radio[No]{name=x}
:::
`,
    },
  })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
  await page.goto(proj.url(`_/auth?token=${encodeURIComponent(token)}&to=${encodeURIComponent('/live')}`))
  await until('held', () => proj.events().find(e => e.type === 'workpad:hold') ?? null, 15000)
})
