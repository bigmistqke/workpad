// An ssh entry's tunnel, with a stand-in ssh on PATH (test/ssh-stand-in.ts) whose -L forwards a
// port of this machine to a stand-in for the remote's server: it opens, starts again when its ssh
// dies, ends with close(), ends one a killed server left, and leaves no process behind.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { endLeftovers, forwardTo, openTunnel, type TunnelState } from './tunnel.ts'
import { alive } from './running.ts'
import { fakeServer, freePort, sshStandIn } from '../test/ssh-stand-in.ts'

const ssh = sshStandIn()
const env = { ...ssh.env, WORKPAD_TIMERS: 'tunnelRetry=50' }
const state = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-tunnel-state-'))
const remote = await fakeServer({ '/api/wp/index': () => [] })
ssh.record({ port: remote.port, pid: 1, version: '0.28.0' })
after(async () => {
  await remote.close()
  ssh.remove()
  fs.rmSync(state, { recursive: true, force: true })
})

/** Ask `read` again until it gives what `expected` accepts; fail with the last value read. */
async function until<T>(read: () => T | Promise<T>, expected: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  let last: T
  for (;;) {
    last = await read()
    if (expected(last)) return last
    if (Date.now() > end) assert.fail(`still ${JSON.stringify(last)}`)
    await new Promise(r => setTimeout(r, 30))
  }
}

const pidOf = (name: string): number | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(state, 'tunnels', `${name}.json`), 'utf8')).pid
  } catch {
    return null
  }
}
const through = async (port: number) => {
  try {
    return (await fetch(`http://127.0.0.1:${port}/api/wp/health`, { signal: AbortSignal.timeout(1000) })).ok
  } catch {
    return false
  }
}

test("where the remote's server is: its URL's host, at the URL's port or the one it listens on", () => {
  assert.deepEqual(forwardTo({ port: 4800, url: 'https://workpad.local' }), { host: 'workpad.local', port: 4800 })
  assert.deepEqual(forwardTo({ port: 4800, url: 'http://box:8080' }), { host: 'box', port: 8080 })
  assert.deepEqual(forwardTo({ port: 4777 }), { host: '127.0.0.1', port: 4777 })
  assert.equal(forwardTo({}), null)
})

test('a tunnel opens, starts again when its ssh dies, and ends with close()', async () => {
  const port = await freePort()
  const states: TunnelState['state'][] = []
  const tunnel = openTunnel('mini', { type: 'ssh', host: 'mini', localPort: port }, { state, env, onState: s => states.push(s.state) })
  await until(() => tunnel.state().state, s => s === 'up')
  assert.ok(await through(port))
  const first = pidOf('mini')!
  assert.ok(first && alive(first))

  process.kill(first, 'SIGKILL')
  await until(() => pidOf('mini'), p => p !== null && p !== first)
  await until(() => tunnel.state().state, s => s === 'up')
  assert.ok(await through(port))
  assert.deepEqual(states, ['up', 'down', 'up'])

  const second = pidOf('mini')!
  tunnel.close()
  await until(() => alive(second), a => !a)
  assert.equal(pidOf('mini'), null)
  assert.equal(await through(port), false)
})

test("a tunnel says why it can't open: no server recorded there, or ssh's error", async () => {
  const none = openTunnel('proj', { type: 'ssh', host: 'mini', path: '~/nowhere', localPort: await freePort() }, { state, env })
  const off = openTunnel('off', { type: 'ssh', host: 'off', localPort: await freePort() }, { state, env })
  try {
    assert.deepEqual(await until(() => none.state(), s => s.state === 'down'), {
      state: 'down',
      error: 'no workpad server runs on mini: there is no ~/nowhere/.workpad/server.json',
    })
    assert.deepEqual(await until(() => off.state(), s => s.state === 'down'), {
      state: 'down',
      error: 'ssh: connect to host off port 22: Host is down',
    })
  } finally {
    none.close()
    off.close()
  }
})

test('a tunnel a killed server left is ended at the next start', async () => {
  const port = await freePort()
  const forward = `127.0.0.1:${port}:127.0.0.1:${remote.port}`
  const left = spawn('ssh', ['-N', '-L', forward, 'mini'], { env, stdio: 'ignore' })
  await until(() => through(port), ok => ok)
  fs.mkdirSync(path.join(state, 'tunnels'), { recursive: true })
  fs.writeFileSync(path.join(state, 'tunnels', 'old.json'), JSON.stringify({ pid: left.pid, forward }))
  // a pid that is some other process by now is left alone
  fs.writeFileSync(path.join(state, 'tunnels', 'reused.json'), JSON.stringify({ pid: process.pid, forward }))
  endLeftovers(state)
  await until(() => alive(left.pid!), a => !a)
  assert.ok(alive(process.pid))
  assert.deepEqual(fs.readdirSync(path.join(state, 'tunnels')), [])
})

test("a process that exits ends its tunnels' ssh", async () => {
  const port = await freePort()
  const script = `
    import { openTunnel } from ${JSON.stringify(new URL('./tunnel.ts', import.meta.url).href)}
    const t = openTunnel('exit', { type: 'ssh', host: 'mini', localPort: ${port} }, { state: ${JSON.stringify(state)} })
    const up = setInterval(() => { if (t.state().state === 'up') process.exit(0) }, 20)
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env, stdio: 'ignore' })
  const code = await new Promise(r => child.on('exit', r))
  assert.equal(code, 0)
  const pid = JSON.parse(fs.readFileSync(path.join(state, 'tunnels', 'exit.json'), 'utf8')).pid
  await until(() => alive(pid), a => !a)
  assert.equal(await through(port), false)
  endLeftovers(state)
})

test('a tunnel that drops soon after it is up waits longer each time; one that stayed up starts at the first wait', async () => {
  const port = await freePort()
  // up for less than tunnelSteady: a drop; up for longer: steady
  const timed = { ...env, WORKPAD_TIMERS: 'tunnelRetry=200,tunnelSteady=1000' }
  const downAt: number[] = []
  const upAt: number[] = []
  const tunnel = openTunnel('drops', { type: 'ssh', host: 'mini', localPort: port }, {
    state,
    env: timed,
    onState: s => (s.state === 'down' ? downAt : s.state === 'up' ? upAt : []).push(performance.now()),
  })
  try {
    const upAgain = async (n: number) => await until(() => upAt.length, l => l >= n)
    await upAgain(1)
    // three drops right after each start: 200, 400, 800 ms before the next start
    for (let i = 1; i <= 3; i++) {
      process.kill(pidOf('drops')!, 'SIGKILL')
      await upAgain(i + 1)
    }
    const gaps = downAt.map((d, i) => upAt[i + 1]! - d)
    gaps.forEach((gap, i) => assert.ok(gap >= 200 * 2 ** i, `wait ${i + 1}: ${Math.round(gap)} ms, at least ${200 * 2 ** i}`))
    // up past tunnelSteady, then dropped: back to the first wait, not 1600 ms
    await new Promise(r => setTimeout(r, 1200))
    process.kill(pidOf('drops')!, 'SIGKILL')
    await upAgain(5)
    const gap = upAt[4]! - downAt[3]!
    assert.ok(gap >= 200 && gap < 1600, `after staying up: ${Math.round(gap)} ms, from 200 and under 1600`)
  } finally {
    tunnel.close()
  }
})

test('no ssh is left running', async () => {
  await until(() => ssh.running(), r => r.length === 0)
})
