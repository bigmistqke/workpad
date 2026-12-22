// The API onto workpad's state: each endpoint of a project's server and of the shared server, and
// the client library (`@bigmistqke/workpad/api`) on them, in-process: throwaway projects, their
// servers on free ports, and the client connected by URL.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from './config.ts'
import { createServer } from './server.ts'
import { createHub } from './hub.ts'
import { appendEvent } from './events.ts'
import { connect, WorkpadError, type FormInfo, type LiveEvent } from './api.ts'

const PLAN = `# Plan

:::form{name=merge}
**Merge !2152?**

- :radio[Yes, merge]{name=go value=yes recommended}
- :radio[Not yet]{name=go value=no}
- :radio[Other]{name=go other}

:button[Send]
:::

:::form[Which scope?]{name=scope}
:checkbox[Pages]{name=what} :checkbox[Forms]{name=what}
:::
`

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-api-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))

function makeProject(rel: string, pages: Record<string, string>) {
  const dir = path.join(root, rel)
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  for (const [name, text] of Object.entries(pages))
    fs.writeFileSync(path.join(dir, '.workpad', 'pages', `${name}.md`), text)
  return dir
}

/** Listen on a free port with `handle`; its base URL. Closed after the tests. */
async function listen(handle: http.RequestListener, close: () => void): Promise<string> {
  const server = http.createServer(handle)
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  after(() => {
    close()
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const dir = makeProject('own', { plan: PLAN })
const proj = projectAt(dir)!
const server = createServer(proj)
const base = await listen(
  (req, res) => void server.handle(req, res),
  () => server.close(),
)
const token = fs.readFileSync(path.join(dir, '.workpad', 'token'), 'utf8').trim()
const log = proj.eventsFile

// an agent's chat message in the merge form's chat, with a form in it: the question `merge/check`
const message = appendEvent(
  log,
  {
    page: 'plan',
    type: 'chat:message',
    data: { chat: 'merge', text: 'Checks pass.\n\n:::form{name=check}\n**Ready to merge?**\n\n:button[Yes]\n:::\n' },
  },
  'cli',
  'lead',
)
appendEvent(log, { page: '', type: 'workpad:name', data: { name: 'Lead' } }, 'cli', 'lead')
appendEvent(log, { page: 'plan', type: 'workpad:subscribe' }, 'cli', 'lead')

const get = async (route: string) => {
  const res = await fetch(`${base}${route}`)
  return { status: res.status, body: (await res.json()) as any }
}
const post = async (route: string, body: unknown, withToken = true) => {
  const res = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(withToken ? { 'x-workpad-token': token } : {}) },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

test('GET /api/wp/projects: the one project a server of its own serves', async () => {
  const { body } = await get('/api/wp/projects')
  assert.deepEqual(body, [{ base: '', name: 'own', label: 'own', dir, entry: null }])
})

test('GET /api/wp/forms: each question with its text, options, buttons, anchor, when asked, state', async () => {
  const { body } = (await get('/api/wp/forms')) as { body: FormInfo[] }
  assert.deepEqual(
    body.map(f => f.name),
    ['merge', 'scope', 'merge/check'],
  )
  const [merge, scope, check] = body as [FormInfo, FormInfo, FormInfo]
  assert.equal(merge.question, 'Merge !2152?')
  assert.deepEqual(merge.options, [
    { field: 'go', label: 'Yes, merge', value: 'yes', kind: 'radio', recommended: true, other: false },
    { field: 'go', label: 'Not yet', value: 'no', kind: 'radio', recommended: false, other: false },
    { field: 'go', label: 'Other', value: '', kind: 'radio', recommended: false, other: true },
  ])
  assert.deepEqual(merge.buttons, ['Send'])
  assert.equal(merge.anchor, 'form:merge')
  assert.equal(merge.url, '/plan#form:merge')
  assert.equal(merge.state, 'open')
  assert.equal(merge.chat, 'merge')
  assert.equal(merge.hold, null)
  assert.equal(merge.answer, null)
  assert.ok(merge.askedAt && !Number.isNaN(Date.parse(merge.askedAt)))
  // the label is the question
  assert.equal(scope.question, 'Which scope?')
  assert.deepEqual(
    scope.options.map(o => [o.kind, o.label]),
    [
      ['checkbox', 'Pages'],
      ['checkbox', 'Forms'],
    ],
  )
  // a form in a chat message: asked when the message was, linked by it
  assert.equal(check.question, 'Ready to merge?')
  assert.deepEqual(check.buttons, ['Yes'])
  assert.equal(check.anchor, `message:${message.id}`)
  assert.equal(check.askedAt, message.ts)
  assert.equal(check.chat, 'merge')
  // filtered by state and name
  assert.deepEqual(
    ((await get('/api/wp/forms?name=scope,merge')).body as FormInfo[]).map(f => f.name),
    ['merge', 'scope'],
  )
  assert.deepEqual((await get('/api/wp/forms?state=held')).body, [])
})

test('POST /api/wp/forms/hold and /release: the token needed, refusals said, the state held and back', async () => {
  assert.equal((await post('/api/wp/forms/hold', { page: 'plan', forms: ['merge'], reason: 'x' }, false)).status, 403)
  const wrong = await post('/api/wp/forms/hold', { page: 'plan', forms: ['nope'], reason: 'x' })
  assert.equal(wrong.status, 400)
  assert.match(wrong.body.error, /no form nope on plan: its questions are merge, scope, merge\/check/)
  assert.equal((await post('/api/wp/forms/hold', { page: 'plan', forms: ['merge'] })).status, 400)
  assert.equal((await post('/api/wp/forms/hold', { page: 'gone', forms: ['merge'], reason: 'x' })).status, 404)

  const held = await post('/api/wp/forms/hold', {
    page: 'plan',
    forms: ['merge'],
    reason: 'waits for !2145',
    agent: 'lead',
  })
  assert.equal(held.status, 200)
  assert.equal(held.body.event.type, 'workpad:hold')
  assert.equal(held.body.event.by, 'lead')
  const merge = ((await get('/api/wp/forms?name=merge')).body as FormInfo[])[0]!
  assert.equal(merge.state, 'held')
  assert.equal(merge.hold?.reason, 'waits for !2145')
  assert.equal(merge.hold?.by, 'lead')
  const status = (await get('/api/wp/status?pad=plan')).body[0]
  assert.ok(!status.open.includes('merge'))
  assert.deepEqual(
    status.held.map((h: { name: string }) => h.name),
    ['merge'],
  )

  assert.equal((await post('/api/wp/forms/release', { page: 'plan', forms: ['merge'] })).status, 200)
  assert.equal(((await get('/api/wp/forms?name=merge')).body as FormInfo[])[0]!.state, 'open')
  const again = await post('/api/wp/forms/release', { page: 'plan', forms: ['merge'] })
  assert.equal(again.status, 400)
  assert.match(again.body.error, /merge isn't held on plan/)
})

test('POST /api/wp/pad: writes a page (the token needed), a page made subscribed to by its writer', async () => {
  assert.equal((await post('/api/wp/pad', { page: 'notes/new', markdown: '# New\n' }, false)).status, 403)
  assert.equal((await post('/api/wp/pad', { page: '../escape', markdown: 'x' })).status, 400)
  const made = await post('/api/wp/pad', { page: 'notes/new', markdown: '# New\n', agent: 'writer' })
  assert.deepEqual(made.body, {
    page: 'notes/new',
    file: path.join(dir, '.workpad/pages/notes/new.md'),
    url: '/notes/new',
    created: true,
  })
  assert.equal(fs.readFileSync(made.body.file, 'utf8'), '# New\n')
  const again = await post('/api/wp/pad', { page: 'notes/new', markdown: '# Newer\n', agent: 'writer' })
  assert.equal(again.body.created, false)
  const subs = (await get('/api/wp/subscriptions?agent=writer')).body
  assert.deepEqual(
    subs.map((s: { page: string }) => s.page),
    ['notes/new'],
  )
  const pages = (await get('/api/wp/pads')).body as { page: string; title: string; forms: string[]; url: string }[]
  assert.deepEqual(pages.map(p => [p.page, p.title]).toSorted(), [
    ['notes/new', 'Newer'],
    ['plan', 'Plan'],
  ])
  assert.deepEqual(pages.find(p => p.page === 'plan')!.forms, ['merge', 'scope', 'merge/check'])
  // ?pad= narrows the list; the old ?page= is not read
  assert.deepEqual(((await get('/api/wp/pads?pad=plan')).body as { page: string }[]).map(p => p.page), ['plan'])
  assert.equal((await get('/api/wp/pads?page=plan')).body.length, 2)
  fs.rmSync(path.join(dir, '.workpad/pages/notes'), { recursive: true })
})

test("the old names answer nothing: /api/wp/page and /api/wp/pages are gone", async () => {
  assert.equal((await fetch(`${base}/api/wp/pages`)).status, 404)
  assert.equal((await fetch(`${base}/api/wp/page?pad=plan`)).status, 404)
  assert.equal((await post('/api/wp/page', { page: 'old', markdown: '# Old\n' })).status, 404)
  assert.ok(!fs.existsSync(path.join(dir, '.workpad/pages/old.md')))
})

test('POST /api/wp/archive and /destroy: the token needed, archived kept in archive/, destroyed gone with its events', async () => {
  const pages = path.join(dir, '.workpad/pages')
  fs.writeFileSync(path.join(pages, 'old.md'), '# Old\n\n:::form{name=why}\n:text[Why]{name=why}\n:::\n')
  fs.writeFileSync(path.join(pages, 'spent.md'), '# Spent\n')
  appendEvent(log, { page: 'old', type: 'why', data: { why: 'kept' } })
  appendEvent(log, { page: 'spent', type: 'chat:message', data: { chat: 'page', text: 'gone' } })

  // without the token, or from another site with it: refused, nothing touched
  assert.equal((await post('/api/wp/archive', { page: 'old' }, false)).status, 403)
  assert.equal((await post('/api/wp/destroy', { page: 'spent' }, false)).status, 403)
  const crossSite = await fetch(`${base}/api/wp/destroy`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-workpad-token': token, origin: 'https://elsewhere.example' },
    body: JSON.stringify({ page: 'spent' }),
  })
  assert.equal(crossSite.status, 403)
  await crossSite.body?.cancel()
  assert.ok(fs.existsSync(path.join(pages, 'old.md')) && fs.existsSync(path.join(pages, 'spent.md')))

  // what is no page
  assert.equal((await post('/api/wp/archive', {})).status, 400)
  assert.equal((await post('/api/wp/destroy', { page: '../plan' })).status, 400)
  assert.equal((await post('/api/wp/destroy', { page: '-/README.md' })).status, 400)
  assert.equal((await post('/api/wp/archive', { page: 'nothing' })).status, 404)

  const archived = await post('/api/wp/archive', { page: 'old' })
  assert.equal(archived.status, 200)
  assert.equal(archived.body.how, 'archive')
  assert.equal(archived.body.file, true)
  assert.equal(archived.body.events, 1)
  assert.equal(path.dirname(archived.body.archive), path.join(dir, '.workpad/archive'))
  assert.match(fs.readFileSync(archived.body.archive, 'utf8'), /# Old[\s\S]*# Archived[\s\S]*why: kept/)
  assert.ok(!fs.existsSync(path.join(pages, 'old.md')), 'its file left the pages')
  assert.ok(!fs.readFileSync(log, 'utf8').includes('"page":"old"'), 'its events left the log')

  const destroyed = await post('/api/wp/destroy', { page: 'spent' })
  assert.equal(destroyed.status, 200)
  assert.deepEqual(destroyed.body, { page: 'spent', how: 'destroy', file: true, archive: null, events: 1 })
  assert.ok(!fs.existsSync(path.join(pages, 'spent.md')))
  assert.ok(!fs.readFileSync(log, 'utf8').includes('"page":"spent"'))
  assert.ok(!fs.readdirSync(path.join(dir, '.workpad/archive')).some(f => f.startsWith('spent')), 'nothing kept')
  assert.ok(fs.existsSync(path.join(pages, 'plan.md')), 'the other page stays')
  fs.rmSync(path.join(dir, '.workpad/archive'), { recursive: true })
})

test('GET /api/wp/anchors, /api/wp/agents, /api/wp/chats', async () => {
  const anchors = (await get('/api/wp/anchors?pad=plan')).body as { id: string }[]
  assert.ok(anchors.some(a => a.id === 'form:merge'))
  assert.equal((await get('/api/wp/anchors?pad=gone')).status, 404)

  // someone listening now: seen now, listening on its page
  const stop = new AbortController()
  const listening = await fetch(`${base}/api/wp/listen?pad=plan&agent=bob`, { signal: stop.signal })
  try {
    const agents = (await get('/api/wp/agents')).body as {
      id: string
      name: string | null
      subscribed: string[]
      listening: unknown[]
      lastSeen: string
    }[]
    const lead = agents.find(a => a.id === 'lead')!
    assert.equal(lead.name, 'Lead')
    assert.deepEqual(lead.subscribed, ['plan'])
    assert.deepEqual(lead.listening, [])
    const bob = agents.find(a => a.id === 'bob')!
    assert.deepEqual(bob.listening, [{ page: 'plan', type: null }])
    assert.ok(Date.now() - Date.parse(bob.lastSeen) < 5000)
  } finally {
    stop.abort()
    await listening.body?.cancel().catch(() => {})
  }

  const chats = (await get('/api/wp/chats?pad=plan')).body as {
    chat: string
    messages: { id: string }[]
    awaitingReply: boolean
  }[]
  const merge = chats.find(c => c.chat === 'merge')!
  assert.deepEqual(
    merge.messages.map(m => m.id),
    [message.id],
  )
  assert.equal(merge.awaitingReply, false)
})

test('the client: connect by URL, read, hold and release, answer and handle, the live stream', async () => {
  const wp = await connect({ url: base, agent: 'script' })
  assert.equal(await wp.url(), base)
  assert.deepEqual(
    (await wp.projects()).map(p => p.dir),
    [dir],
  )
  const open = await wp.forms({ state: 'open' })
  assert.deepEqual(
    open.map(f => f.name),
    ['merge', 'scope', 'merge/check'],
  )
  assert.equal((await wp.form('plan#merge'))?.question, 'Merge !2152?')
  assert.equal(await wp.form('plan#nope'), null)

  // a form as the list gave it is a ref
  const event = await wp.hold(open[0]!, 'waits for !2145')
  assert.equal(event.by, 'script')
  assert.equal((await wp.form('plan#form:merge'))?.state, 'held')
  await assert.rejects(
    wp.release('plan#scope'),
    (err: WorkpadError) => err.status === 400 && /scope isn't held/.test(err.message),
  )
  await wp.release('plan#merge')
  assert.equal((await wp.form('plan#merge'))?.state, 'open')

  // the live stream: an answer the reader sends comes as it is appended
  const stop = new AbortController()
  const got: LiveEvent[] = []
  const reading = (async () => {
    for await (const e of wp.live({ kind: 'answer', signal: stop.signal })) {
      got.push(e)
      break
    }
  })()
  await new Promise(r => setTimeout(r, 300))
  const answer = await (
    await fetch(`${base}/api/wp/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: 'plan', type: 'scope', data: { what: ['Pages'] } }),
    })
  ).json()
  await reading
  stop.abort()
  assert.equal(got[0]?.id, answer.id)
  assert.equal(got[0]?.kind, 'answer')
  assert.equal(got[0]?.project, '')

  // what came before, from the log: `since` replays the rest
  const answers = await wp.events({ kind: 'answer' })
  assert.deepEqual(
    answers.map(e => e.id),
    [answer.id],
  )
  const replay: LiveEvent[] = []
  for await (const e of wp.live({ since: message.id, type: 'scope' })) {
    replay.push(e)
    break
  }
  assert.equal(replay[0]?.id, answer.id)

  assert.equal((await wp.form('plan#scope'))?.state, 'pending')
  assert.deepEqual((await wp.form('plan#scope'))?.answer?.data, { what: ['Pages'] })
  const done = await wp.handled(got[0]!)
  assert.deepEqual(
    done.handled.map(e => e.data.event),
    [answer.id],
  )
  assert.deepEqual((await wp.handled(answer.id)).already, [answer.id])
  assert.equal((await wp.form('plan#scope'))?.state, 'handled')

  // settle; status with its project
  const settled = await wp.settle('plan#merge')
  assert.deepEqual(settled.forms, ['merge'])
  const [plan] = await wp.status({ pad: 'plan' })
  assert.equal(plan!.project, '')
  assert.deepEqual(plan!.open, ['merge/check'])
})

test('the client: connect to a project folder with no server says so', async () => {
  const lone = makeProject('lone', { a: '# A\n' })
  // a machine folder of its own, with no config: not the reader's
  const had = process.env.WORKPAD_HOME
  process.env.WORKPAD_HOME = lone
  try {
    await assert.rejects(connect(lone), /no server serves/)
    await assert.rejects(connect(path.join(root, 'nowhere')), /not in a workpad project/)
  } finally {
    if (had === undefined) delete process.env.WORKPAD_HOME
    else process.env.WORKPAD_HOME = had
  }
})

// ---- the shared server: every project at once ----------------------------------------------------

const a = makeProject('x/a', { plan: PLAN })
const b = makeProject('x/b', { other: '# Other\n\n:::form{name=ok}\n**OK?**\n:button[Yes]\n:::\n' })
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/x/*'] } }))
const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
const hubBase = await listen(
  (req, res) => void hub.handle(req, res),
  () => hub.close(),
)

test('the shared server: the lists across projects, each with its project; writes go to a project', async () => {
  const projects = (await (await fetch(`${hubBase}/api/wp/projects`)).json()) as {
    base: string
    dir: string
    entry: string
  }[]
  assert.deepEqual(projects.map(p => [p.dir, p.entry]).toSorted(), [
    [a, 'root'],
    [b, 'root'],
  ])
  const baseOf = (d: string) => projects.find(p => p.dir === d)!.base

  const wp = await connect(hubBase)
  const open = await wp.forms({ state: 'open' })
  assert.deepEqual(
    open.map(f => [f.project, f.page, f.name]).toSorted(),
    [
      [baseOf(a), 'plan', 'merge'],
      [baseOf(a), 'plan', 'scope'],
      [baseOf(b), 'other', 'ok'],
    ].toSorted(),
  )
  const ok = open.find(f => f.name === 'ok')!
  assert.equal(ok.url, `${baseOf(b)}/other#form:ok`)
  // one project's, by its path or its folder
  assert.equal((await wp.forms({ project: b })).length, 1)
  // a write needs the project: a form from the list says it; the token is read from its folder
  await wp.hold(ok, 'waits for a')
  assert.equal((await wp.form({ project: baseOf(b), page: 'other', name: 'ok' }))?.state, 'held')
  await assert.rejects(wp.hold('other#ok', 'x'), /name the project/)
  // per-project routes, put together
  const statuses = await wp.status()
  assert.deepEqual(statuses.map(s => s.project).toSorted(), [baseOf(a), baseOf(b)].toSorted())

  // connected to one project under the shared server, by its address
  const one = await connect(`${hubBase}${baseOf(a)}`)
  assert.equal(await one.url(), `${hubBase}${baseOf(a)}`)
  assert.deepEqual(
    (await one.forms()).map(f => f.name),
    ['merge', 'scope'],
  )
  await one.release('plan#merge').catch(() => {})
})

test('the shared server: one stream of every project, each event with its project', async () => {
  const wp = await connect(hubBase)
  const got: LiveEvent[] = []
  const stop = new AbortController()
  const reading = (async () => {
    for await (const e of wp.live({ kind: 'answer', signal: stop.signal })) {
      got.push(e)
      if (got.length === 2) break
    }
  })()
  await new Promise(r => setTimeout(r, 300))
  appendEvent(path.join(a, '.workpad', 'events.ndjson'), { page: 'plan', type: 'merge', data: { go: 'yes' } })
  appendEvent(path.join(b, '.workpad', 'events.ndjson'), { page: 'other', type: 'ok', data: {} })
  await reading
  stop.abort()
  const projects = (await wp.projects()).map(p => [p.dir, p.base])
  const baseOf = (d: string) => projects.find(([x]) => x === d)![1]
  assert.deepEqual(
    got.map(e => [e.project, e.type]).toSorted(),
    [
      [baseOf(a), 'merge'],
      [baseOf(b), 'ok'],
    ].toSorted(),
  )
})
