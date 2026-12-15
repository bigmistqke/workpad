// The opencode plugin: `workpad opencode install` writes the plugin opencode loads, which is
// loaded here as opencode would, with a stand-in for opencode's client, and driven through the
// hooks opencode calls: a command's environment, the reader's message, a turn's end; the agent
// pings its channel and confirms the pong before answers come to it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { shimSource } from '../../plugins/opencode/shim.ts'
import { project, still, until, type Project } from './project.ts'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))
const CONFIG = `import opencode from '@bigmistqke/workpad/opencode'\nexport default { plugins: [opencode()], roles: { solo: { hears: 'own' } } }\n`
const FORM = '# P\n\n:::form{name=q}\n:radio[Pears]{name=fruit} :radio[Apples]{name=fruit}\n:::\n'

function pageOf(proj: Project, session: string, name: string) {
  const file = proj.run(['new', name], { env: { OPENCODE_SESSION_ID: session } }).stdout.trim()
  fs.writeFileSync(file, FORM)
  return file
}

function answer(dir: string, page: string, id: string) {
  fs.appendFileSync(
    path.join(dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id, ts: new Date().toISOString(), page, type: 'q', action: 'Send', data: { fruit: 'Pears' } }) +
      '\n',
  )
}

/** The plugin as opencode loads it, running workpad from source, with a client that records what it is asked. */
async function loaded(proj: Project) {
  const file = path.join(proj.dir, '.opencode', 'plugins', 'workpad.test.js')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, shimSource([process.execPath, CLI]))
  const prompts: { id: string; body: any }[] = []
  const toasts: string[] = []
  const client = {
    session: { promptAsync: async ({ path: p, body }: any) => (prompts.push({ id: p.id, body }), {}) },
    tui: { showToast: async ({ body }: any) => (toasts.push(body.message), {}) },
  }
  const { Workpad } = await import(pathToFileURL(file).href)
  const hooks = await Workpad({ client, directory: proj.dir })
  const message = async (session: string, text: string) => {
    const output = { message: { id: 'msg_1' }, parts: [{ type: 'text', text }] as any[] }
    await hooks['chat.message']({ sessionID: session, agent: 'build', model: { providerID: 'p', modelID: 'm' } }, output)
    return output.parts
  }
  const idle = (session: string) => hooks.event({ event: { type: 'session.idle', properties: { sessionID: session } } })
  return { hooks, prompts, toasts, message, idle }
}

test(
  'opencode: commands get the session, answers come in once it is idle, a turn with something left goes on once',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG })
    // the plugin runs in this process, which runs other test files after this one
    const port = process.env.WORKPAD_PORT
    process.env.WORKPAD_PORT = new URL(proj.url('')).port
    t.after(() => {
      if (port === undefined) delete process.env.WORKPAD_PORT
      else process.env.WORKPAD_PORT = port
    })
    const oc = await loaded(proj)
    t.after(() => proj.close())

    // a command the agent runs is told its session
    const env: Record<string, string> = {}
    await oc.hooks['shell.env']({ cwd: proj.dir, sessionID: 's1' }, { env })
    assert.deepEqual(env, { OPENCODE_SESSION_ID: 's1' })
    pageOf(proj, 's1', 'mine')
    pageOf(proj, 's2', 'theirs')

    // the agent pings: the pong comes in once its turn ends, and it confirms. Its role hears its
    // own pages (without one it would hear every page)
    const env1 = { OPENCODE_SESSION_ID: 's1', WORKPAD_ROLE: 'solo' }
    await until(
      'the channel answers a ping',
      () => (proj.run(['agent', 'ping'], { env: env1 }).status === 0 ? true : null),
      10000,
    )
    await oc.idle('s1')
    const pong = await until('the pong brought in', () => oc.prompts[0])
    assert.equal(pong.id, 's1')
    const code = pong.body.parts[0].text.match(/^\[workpad\] workpad: pong\..*`workpad agent ping (\w+)`/)![1]
    assert.match(proj.run(['agent', 'ping', code], { env: env1 }).stdout, /^confirmed/)
    await oc.message('s1', pong.body.parts[0].text)

    // while the session works, an answer waits; at its end, it comes in as one message
    answer(proj.dir, 'theirs', 'b1')
    answer(proj.dir, 'mine', 'a1')
    // the channel listens on the page once confirmed; what it gets it would have said by now
    await until('the channel listens on the page', async () =>
      ((await (await fetch(proj.url('api/wp/listeners?page=mine'))).json()) as unknown[]).length ? true : null,
    )
    await still(1500)
    assert.equal(oc.prompts.length, 1, 'nothing while the session is busy')
    await oc.idle('s1')
    const brought = await until('the answer brought in', () => oc.prompts[1])
    assert.equal(brought.id, 's1')
    const text = brought.body.parts[0].text as string
    assert.match(text, /^\[workpad\] The reader answered/)
    assert.match(text, /- mine: form q: "Pears" \(id a1;/)
    assert.doesNotMatch(text, /b1/, "another session's answer stays")
    await until('marked received once it is in', () =>
      proj.events().some(e => e.type === 'workpad:received' && e.data.event === 'a1'),
    )

    // its own message doesn't count as the reader's; a turn ending with the answer unhandled goes on once
    await oc.message('s1', text)
    await oc.idle('s1')
    const sent = await until('sent on', () => oc.prompts[2])
    assert.match(sent.body.parts[0].text, /^\[workpad\] On your workpad page mine: .*workpad handled a1/)
    assert.equal(sent.body.agent, 'build')
    assert.deepEqual(sent.body.model, { providerID: 'p', modelID: 'm' })
    await oc.idle('s1')
    await until('then the reader is shown it', () => oc.toasts[0])
    assert.equal(oc.prompts.length, 3)

    // the reader's message adds nothing to it, and lets the session be sent on again
    const parts = await oc.message('s1', 'hi')
    assert.equal(parts.length, 1)
    await oc.idle('s1')
    const again = await until('sent on again', () => oc.prompts[3])
    assert.match(again.body.parts[0].text, /workpad handled a1/)
  },
)

test('opencode install writes the plugin, uninstall removes only its own', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG })
  t.after(() => proj.close())
  const file = path.join(proj.dir, '.opencode', 'plugins', 'workpad.js')
  assert.match(proj.run(['opencode', 'install']).stdout, /opencode plugin written to/)
  assert.match(fs.readFileSync(file, 'utf8'), /^\/\/ Installed by `workpad opencode install`/)
  assert.match(proj.run(['opencode', 'install']).stdout, /already installed/)
  assert.match(proj.run(['opencode', 'uninstall']).stdout, /removed/)
  assert.equal(fs.existsSync(path.join(proj.dir, '.opencode')), false, 'the folders it made go too')

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '// mine\n')
  assert.equal(proj.run(['opencode', 'install']).status, 1)
  assert.match(proj.run(['opencode', 'uninstall']).stdout, /no workpad opencode plugin/)
  assert.equal(fs.readFileSync(file, 'utf8'), '// mine\n')
})
