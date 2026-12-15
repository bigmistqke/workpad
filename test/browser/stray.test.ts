// A tab whose project's server stopped, and whose port another project's server took (one of a
// workpad from before ports had owners, say): back on its live channel, the page finds a server of
// another project there. It doesn't take that one's pages for its own: it says so and stays as it
// is, not live, rather than reloading into the other project.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { START, becomes, browser, project, still, until } from './project.ts'

const pid = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8')).pid

test("a tab back on its port finds another project's server there: it says so, and doesn't show it", { timeout: 60000 }, async t => {
  // their servers processes of their own: the test ends both, and starts b's again by itself
  const a = await project({ pages: { plan: '# Plan of a\n' }, ownServer: true })
  const b = await project({ pages: { plan: '# Plan of b\n' }, ownServer: true })
  const { browser: br, page } = await browser()
  t.after(async () => {
    await br.close()
    await a.close()
    await b.close()
  })
  await page.goto(a.url('plan'))
  const live = () => page.evaluate(() => 'wpLive' in document.documentElement.dataset)
  await until('live', async () => (await live()) || null)
  await page.evaluate(() => ((window as unknown as { marker: boolean }).marker = true))
  // a's server stops; b's comes up on a's port
  const port = new URL(a.url('')).port
  process.kill(pid(a.dir))
  await until('cut off', async () => !(await live()) || null)
  // b's server, as one that knows nothing of a's claim nor of its own port: fresh claims, no record
  process.kill(pid(b.dir))
  await until("b's server gone", () => !pid(b.dir) || null)
  fs.rmSync(path.join(b.dir, '.workpad', 'server.json'))
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-state-'))
  t.after(() => fs.rmSync(state, { recursive: true, force: true }))
  b.spawnWith({ WORKPAD_PORT: port, WORKPAD_STATE: state }, 'serve')
  // the folder as the server has it, from its working folder: /var is /private/var on macOS
  const bDir = fs.realpathSync(b.dir)
  await until(
    "b's server on a's port",
    async () => {
      try {
        return (await (await fetch(`http://127.0.0.1:${port}/api/wp/health`)).json()).dir === bDir || null
      } catch {
        return null
      }
    },
    START,
  )
  const toast = page.locator('[data-toast=stray]')
  await until('the notice', async () => (await toast.count()) > 0 || null, 15000)
  await becomes(async () => /moved or stopped/.test((await toast.textContent())!), true)
  // still a's page, the same one (not reloaded), and not live on b's server
  await still()
  await becomes(page.locator('h1'), 'Plan of a')
  await becomes(() => page.evaluate(() => (window as unknown as { marker?: boolean }).marker), true)
  await becomes(live, false)
})
