// Roles: what an agent hears. With none, an agent whose channel is confirmed hears every page; with
// the config's roles, a coordinator hears every page and a worker its job's pages and its own. What
// it hears is worked out as answers come, so a page made later is heard.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { START, TIMERS, project, still, until, type Project } from './project.ts'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))
const ROLES = `roles: { coordinator: { hears: '*' }, worker: { hears: ['jobs/{job}/', 'own'] } }`
const CONFIG = `import claude from '@bigmistqke/workpad/claude'\nexport default { plugins: [claude()], ${ROLES} }\n`
const FORM = '# P\n\n:::form{name=q}\n:radio[Pears]{name=fruit} :radio[Apples]{name=fruit}\n:::\n'
/** How often the channel looks again at what it follows (plugins/claude/channel.ts), short for tests. */
const ROUND = TIMERS.channelRound

/** A page written straight to disk, with a form on it: nobody made it with `workpad new`. */
const page = (proj: Project, name: string) => proj.page(name, FORM)

function answer(dir: string, page: string, id: string) {
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Send', data: { fruit: 'Pears' } }) + '\n',
  )
}

/** Start the channel for `session`, past the handshake; what it sends, line by line. */
async function channel(proj: Project, session: string, env: Record<string, string> = {}) {
  const child = proj.spawnWith({ CLAUDE_CODE_SESSION_ID: session, ...env }, 'claude', 'channel')
  const sent = () =>
    child
      .output()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  await until('initialized', () => sent().find(m => m.id === 1) ?? null, START)
  call({ method: 'notifications/initialized' })
  return { sent, child }
}

const pushed = (ch: Awaited<ReturnType<typeof channel>>) =>
  ch
    .sent()
    .filter(m => m.method === 'notifications/claude/channel')
    .map(m => m.params as { content: string; meta: Record<string, string> })

/** The agent pings its channel (with `env`: its role), gets the pong, and confirms it; what the confirm said. */
async function pingpong(proj: Project, ch: Awaited<ReturnType<typeof channel>>, session: string, env: Record<string, string> = {}) {
  const all = { CLAUDE_CODE_SESSION_ID: session, ...env }
  const pongs = pushed(ch).filter(m => m.meta.type === 'pong').length
  await until('the channel answers a ping', () => {
    const r = proj.run(['agent', 'ping'], { env: all })
    return r.status === 0 ? r : null
  }, 10000)
  const p = await until('the pong pushed', () => pushed(ch).filter(m => m.meta.type === 'pong')[pongs])
  const code = p.content.match(/`workpad agent ping (\w+)`/)![1]!
  const confirmed = proj.run(['agent', 'ping', code], { env: all })
  assert.equal(confirmed.status, 0, confirmed.stderr)
  return confirmed.stdout
}

const subscribers = async (proj: Project, page: string) =>
  ((await (await fetch(proj.url(`api/wp/status?page=${page}`))).json()) as { subscribers: string[] }[])[0]!.subscribers

test('no role: once its channel is confirmed, an agent hears every page, also one made after its ping', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  page(proj, 'before')
  const ch = await channel(proj, 's1')
  assert.deepEqual(await subscribers(proj, 'before'), [], 'unconfirmed: it hears nothing')
  const said = await pingpong(proj, ch, 's1')
  assert.match(said, /You hear every page, also those made later: 1 page now: before\./)
  // a page another agent makes later, and one written straight to disk
  proj.run(['new', 'later'], { env: { CLAUDE_CODE_SESSION_ID: 's2' } })
  fs.writeFileSync(path.join(proj.dir, '.workpad', 'pages', 'later.md'), FORM)
  page(proj, 'deep/later')
  answer(proj.dir, 'later', 'a1')
  answer(proj.dir, 'deep/later', 'a2')
  await until('both pushed', () => (['a1', 'a2'].every(id => pushed(ch).some(m => m.meta.id === id)) ? true : null), 15000)
  assert.deepEqual(await subscribers(proj, 'deep/later'), ['s1'])
  assert.deepEqual(await subscribers(proj, 'later'), ['s1', 's2'], 'in the order they came: s1 by its ping')
  // the agent list says it
  assert.match(proj.run(['agent', 'list']).stdout, /^s1\n {2}no role: hears every page, also those made later$/m)
})

test(
  'roles: a worker for job 42 hears jobs/42/ and its own pages, not jobs/43/; a coordinator hears every page',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG })
    t.after(() => proj.close())
    for (const p of ['jobs/42/plan', 'jobs/43/plan', 'inbox']) page(proj, p)
    const lead = await channel(proj, 'lead')
    const w42 = await channel(proj, 'w42')
    const w43 = await channel(proj, 'w43')
    // the coordinator's role by flag; the workers' by the environment a spawner sets
    const leadSaid = await pingpong(proj, lead, 'lead', {})
    assert.match(leadSaid, /every page/)
    const again = proj.run(['agent', 'ping', '--role', 'coordinator'], { env: { CLAUDE_CODE_SESSION_ID: 'lead' } })
    assert.match(again.stdout, /your role coordinator hears: every page, also those made later/)
    const said = await pingpong(proj, w42, 'w42', { WORKPAD_ROLE: 'worker', WORKPAD_SET: 'job=42' })
    assert.match(said, /your role worker \(job=42\) hears: jobs\/42\/, own: 1 page now: jobs\/42\/plan\./)
    await pingpong(proj, w43, 'w43', { WORKPAD_ROLE: 'worker', WORKPAD_SET: 'job=43' })

    // a worker shows the page it wrote outside its job's folder: its own
    page(proj, 'notes-42')
    const shown = proj.run(['show', 'notes-42'], { env: { CLAUDE_CODE_SESSION_ID: 'w42' } })
    assert.match(shown.stderr, /you follow notes-42 now/)
    // a page of its job made later
    page(proj, 'jobs/42/review')
    answer(proj.dir, 'jobs/42/plan', 'p42')
    answer(proj.dir, 'jobs/43/plan', 'p43')
    answer(proj.dir, 'notes-42', 'n42')
    answer(proj.dir, 'jobs/42/review', 'r42')
    answer(proj.dir, 'inbox', 'i1')
    const ids = (ch: Awaited<ReturnType<typeof channel>>) => pushed(ch).map(m => m.meta.id).filter(Boolean)
    await until('the worker for 42 has its four', () => (['p42', 'n42', 'r42'].every(id => ids(w42).includes(id)) ? true : null), 15000)
    await until('the worker for 43 has its one', () => (ids(w43).includes('p43') ? true : null), 15000)
    await until('the coordinator has all', () =>
      ['p42', 'p43', 'n42', 'r42', 'i1'].every(id => ids(lead).includes(id)) ? true : null, 15000)
    // who hears what, as the pages and status say it: a channel follows the pages status lists it on
    // and no other (plugins/claude/channel.ts), so a worker gets nothing from a page it isn't listed on
    assert.deepEqual(await subscribers(proj, 'jobs/42/plan'), ['lead', 'w42'])
    assert.deepEqual(await subscribers(proj, 'jobs/42/review'), ['lead', 'w42'])
    assert.deepEqual(await subscribers(proj, 'jobs/43/plan'), ['lead', 'w43'])
    assert.deepEqual(await subscribers(proj, 'notes-42'), ['lead', 'w42'])
    assert.deepEqual(await subscribers(proj, 'inbox'), ['lead'])
    assert.deepEqual(ids(w42).sort(), ['n42', 'p42', 'r42'])
    assert.deepEqual(ids(w43), ['p43'])
    const list = proj.run(['agent', 'list']).stdout
    assert.match(list, /^w42\n {2}role worker \(job=42\): hears jobs\/42\/, own$/m)
    assert.match(list, /^lead\n {2}role coordinator: hears every page, also those made later$/m)
  },
)

test('a role the config lacks, or a value missing: an error that says what there is; nothing is kept', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const env = { CLAUDE_CODE_SESSION_ID: 's1' }
  const unknown = proj.run(['agent', 'ping', '--role', 'boss'], { env })
  assert.equal(unknown.stdout, '')
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /no role boss: the config names coordinator, worker/)
  const missing = proj.run(['agent', 'ping'], { env: { ...env, WORKPAD_ROLE: 'worker' } })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /role worker takes job: --set job=<value>/)
  assert.ok(!proj.events().some(e => e.type === 'workpad:role'))
  // a config whose roles are wrong says so, as the config's other mistakes: on a page, and to a ping with a role
  fs.writeFileSync(path.join(proj.dir, '.workpad', 'config.ts'), `export default { roles: { w: { hears: 'jobs/*' } } }\n`)
  const wrong = /role "w" in .*config\.ts: "jobs\/\*": '\*' stands alone/
  page(proj, 'p')
  await until('the page says so', () => (wrong.test(proj.run(['check', 'p']).stdout) ? true : null), 10000)
  const ping = proj.run(['agent', 'ping', '--role', 'w', '--agent', 's1'])
  assert.equal(ping.status, 1)
  assert.match(ping.stderr, wrong)
})

test('a role changed: the answer waiting on a page the agent hears now comes once', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  page(proj, 'jobs/42/plan')
  page(proj, 'jobs/43/plan')
  const ch = await channel(proj, 'w')
  await pingpong(proj, ch, 'w', { WORKPAD_ROLE: 'worker', WORKPAD_SET: 'job=42' })
  answer(proj.dir, 'jobs/43/plan', 'waits')
  await still(ROUND + 1000)
  assert.ok(!pushed(ch).some(m => m.meta.id === 'waits'), 'not its job')
  // the agent takes job 43 on, by the flags: the answer that waited comes, once, as new
  const changed = proj.run(['agent', 'ping', '--role', 'worker', '--set', 'job=43'], { env: { CLAUDE_CODE_SESSION_ID: 'w' } })
  assert.equal(changed.status, 0, changed.stderr)
  const got = await until('the waiting answer', () => pushed(ch).find(m => m.meta.id === 'waits'), 15000)
  assert.doesNotMatch(got.content, /received before/)
  // its old job's page is let go
  answer(proj.dir, 'jobs/42/plan', 'old-job')
  await still(ROUND + 2000)
  assert.equal(pushed(ch).filter(m => m.meta.id === 'waits').length, 1, 'once')
  assert.ok(!pushed(ch).some(m => m.meta.id === 'old-job'), 'a page it no longer hears')
  const listeners = (await (await fetch(proj.url('api/wp/listeners?page=jobs/42/plan'))).json()) as unknown[]
  assert.equal(listeners.length, 0, 'nothing listens there for it')
  // the page says no one follows it, and the Stop hook doesn't hold the worker up for it
  const [p42] = await (await fetch(proj.url('api/wp/status?page=jobs/42/plan'))).json()
  assert.deepEqual(p42.subscribers, [])
  const stop = proj.run(['claude', 'hook', 'stop'], { input: JSON.stringify({ session_id: 'w', stop_hook_active: false }) })
  assert.doesNotMatch(stop.stdout, /jobs\/42/)
})

test('a git worktree of the project uses its board: its commands and its channel reach the main checkout’s server', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  // what `git worktree add` leaves, and the config git checks out into it
  const wt = fs.mkdtempSync(path.join(path.dirname(proj.dir), 'wp-wt-'))
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }))
  fs.mkdirSync(path.join(proj.dir, '.git', 'worktrees', 'job-42'), { recursive: true })
  fs.writeFileSync(path.join(proj.dir, '.git', 'worktrees', 'job-42', 'commondir'), '../..\n')
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(proj.dir, '.git', 'worktrees', 'job-42')}\n`)
  fs.mkdirSync(path.join(wt, '.workpad'))
  fs.copyFileSync(path.join(proj.dir, '.workpad', 'config.ts'), path.join(wt, '.workpad', 'config.ts'))
  fs.mkdirSync(path.join(wt, 'src'))
  const env: NodeJS.ProcessEnv = { ...proj.env, CLAUDE_CODE_SESSION_ID: 'w42' }
  for (const name of ['OPENCODE_SESSION_ID', 'WORKPAD_AGENT', 'WORKPAD_ROLE', 'WORKPAD_SET']) delete env[name]
  const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' })

  const root = run(path.join(wt, 'src'), 'root')
  assert.equal(fs.realpathSync(root.stdout.trim()), fs.realpathSync(path.join(proj.dir, '.workpad', 'pages')))
  const made = run(wt, 'new', 'jobs/42/plan')
  assert.equal(made.status, 0, made.stderr)
  assert.equal(fs.realpathSync(made.stdout.trim()), fs.realpathSync(path.join(proj.dir, '.workpad', 'pages', 'jobs', '42', 'plan.md')))
  const shown = run(wt, 'show', 'jobs/42/plan')
  assert.equal(shown.stdout.trim(), proj.url('jobs/42/plan'), shown.stderr)
  assert.ok(!fs.existsSync(path.join(wt, '.workpad', 'server.json')), 'no server of its own')

  // the channel started in the worktree reaches the board: a ping there finds it
  const child = spawnSync(process.execPath, [CLI, 'agent', 'ping'], { cwd: wt, env, encoding: 'utf8' })
  assert.match(child.stdout, /nothing brings answers to this session/, 'no channel yet, at the board')
  const ch = spawnChannel(wt, env)
  t.after(() => ch.kill())
  await until('the channel at the board answers a ping', () => {
    const r = spawnSync(process.execPath, [CLI, 'agent', 'ping'], { cwd: wt, env, encoding: 'utf8' })
    return r.status === 0 ? r : null
  }, START)

  // `workpad init` there gives it a board of its own
  const init = run(wt, 'init')
  assert.match(init.stdout, /a board of its own now/)
  assert.equal(fs.realpathSync(run(wt, 'root').stdout.trim()), path.join(fs.realpathSync(wt), '.workpad', 'pages'))
})

/** The channel, started in `cwd`, past the handshake. */
function spawnChannel(cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [CLI, 'claude', 'channel'], { cwd, env })
  const call = (msg: object) => child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
  call({ method: 'notifications/initialized' })
  return child
}
