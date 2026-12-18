// A local remote lists a server of one project (what a worktree runs): a real project server in a
// temporary project, found by a hub's glob, its pages on the overview with links at its own port.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createHub } from './hub.ts'
import type { IndexProject } from './define.ts'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-hub-single-')))
const closers: (() => void)[] = []
after(() => {
  for (const c of closers) c()
  fs.rmSync(root, { recursive: true, force: true })
})

async function listen(handle: http.RequestListener): Promise<number> {
  const server = http.createServer(handle)
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  closers.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return (server.address() as AddressInfo).port
}

// the project, served on its own as `workpad serve` does, its port recorded in its server.json
const dir = path.join(root, 'wt', 'solo')
fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
fs.writeFileSync(path.join(dir, '.workpad', 'pages', 'plan.md'), '# The plan\n\n:::form{name=ship}\n:radio[Yes]{name=go} :radio[No]{name=go}\n:::\n')
const project = projectAt(dir)!
const solo = createHub({ solo: project })
await solo.ready()
const soloPort = await listen((req, res) => void solo.handle(req, res))
closers.push(() => solo.close())
fs.writeFileSync(project.serverFile, JSON.stringify({ port: soloPort, pid: process.pid }))

// a hub of its own: an empty machine folder whose config has the local remote
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ remotes: { dev: { type: 'local', path: '~/wt/*' } } }))
const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
closers.push(() => hub.close())
const base = `http://127.0.0.1:${await listen((req, res) => void hub.handle(req, res))}`

test("a project's own server answers /api/wp/index with its one project", async () => {
  const res = await fetch(`http://127.0.0.1:${soloPort}/api/wp/index`)
  assert.equal(res.status, 200)
  const [p, ...rest] = (await res.json()) as IndexProject[]
  assert.deepEqual(rest, [])
  assert.equal(p!.dir, dir)
  assert.deepEqual(p!.pages.map(x => x.page), ['plan'])
})

test('the hub lists it as dev: <folder>, its links at the server\'s own port, with what waits on it', async () => {
  const end = Date.now() + 8000
  let all: IndexProject[] = []
  while (Date.now() < end) {
    all = (await (await fetch(`${base}/api/wp/index`)).json()) as IndexProject[]
    if (all.length) break
    await new Promise(r => setTimeout(r, 30))
  }
  assert.equal(all.length, 1)
  const [p] = all
  assert.equal(p!.entry, 'dev')
  assert.equal(p!.label, 'dev: solo')
  assert.equal(p!.base, '/dev/solo')
  assert.equal(p!.url, `http://localhost:${soloPort}/`)
  assert.equal(p!.pages[0]!.url, `http://localhost:${soloPort}/plan`)
  assert.equal(p!.pages[0]!.title, 'The plan')
  assert.ok(p!.pages[0]!.open.length > 0)
  const html = await (await fetch(`${base}/`)).text()
  assert.ok(html.includes(`href="http://localhost:${soloPort}/plan"`))
})

test('a server of one project is the router: health says hub, its dir and base, the project is at /', async () => {
  const health = await (await fetch(`http://127.0.0.1:${soloPort}/api/wp/health`)).json()
  assert.equal(health.hub, true)
  assert.equal(health.dir, dir)
  assert.equal(health.base, '')
  assert.equal(health.overview, undefined)
  assert.deepEqual(health.projects.map((x: { base: string }) => x.base), [''])
  const page = await fetch(`http://127.0.0.1:${soloPort}/plan`)
  assert.equal(page.status, 200)
  assert.ok((await page.text()).includes('The plan'))
  const projects = await (await fetch(`http://127.0.0.1:${soloPort}/api/wp/projects`)).json()
  assert.equal(projects.length, 1)
  assert.equal(projects[0].base, '')
  const forms = await (await fetch(`http://127.0.0.1:${soloPort}/api/wp/forms`)).json()
  assert.equal(forms.length, 1)
})

test('it has no shutdown route: only the shared server makes way for a newer one', async () => {
  const res = await fetch(`http://127.0.0.1:${soloPort}/api/wp/shutdown`, { method: 'POST', body: '{}' })
  assert.notEqual(res.status, 200)
  assert.notEqual(res.status, 409)
})
