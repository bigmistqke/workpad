// A project's own server as a process (`workpad serve`): which port it takes, across restarts and
// with another project on the same machine. A throwaway state folder ($WORKPAD_STATE) keeps the
// claims of the ports (ports.ts) apart from the machine's.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })

const until = async <T>(what: string, check: () => T | Promise<T>, timeout = 15000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  for (;;) {
    const v = await check()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

const record = (dir: string) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8'))
  } catch {
    return null
  }
}

async function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-serve-')))
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WORKPAD_STATE: path.join(root, 'state'),
    // no machine config: each project runs its own server
    WORKPAD_HOME: path.join(root, 'machine'),
    WORKPAD_PORT: String(await freePort()),
  }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.WORKPAD_URL
  const children: ChildProcess[] = []
  after(async () => {
    for (const c of children) c.kill('SIGTERM')
    await new Promise(r => setTimeout(r, 200))
    fs.rmSync(root, { recursive: true, force: true })
  })
  const make = (name: string) => {
    const dir = path.join(root, name)
    fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
    return dir
  }
  /** Start the project's server and wait until it serves; its port. */
  const serve = async (dir: string) => {
    const child = spawn(process.execPath, [CLI, 'serve'], { cwd: dir, env, stdio: 'ignore' })
    children.push(child)
    const port = await until(`the server of ${dir}`, async () => {
      const r = record(dir)
      if (r?.pid !== child.pid) return null
      try {
        const health = await (await fetch(`http://127.0.0.1:${r.port}/api/workpad/health`)).json()
        return health.dir === dir ? (r.port as number) : null
      } catch {
        return null
      }
    })
    const stop = () =>
      new Promise<void>(resolve => {
        child.once('exit', () => resolve())
        child.kill('SIGTERM')
      })
    return { port, stop }
  }
  return { env, make, serve, first: Number(env.WORKPAD_PORT) }
}

test("a project keeps its port across restarts; another starting while it is stopped doesn't take it", async () => {
  const m = await machine()
  const a = m.make('a')
  const b = m.make('b')
  let sa = await m.serve(a)
  assert.equal(sa.port, m.first)
  await sa.stop()
  // stopped: the record keeps the port, without a process
  assert.deepEqual(record(a), { port: m.first })
  // b starts while a's port is free: it takes another, and keeps that one
  let sb = await m.serve(b)
  assert.notEqual(sb.port, m.first)
  const bPort = sb.port
  sa = await m.serve(a)
  assert.equal(sa.port, m.first, 'a is back on its port')
  await sb.stop()
  await sa.stop()
  // the other way round, and with the records gone (a project's checkout made afresh)
  fs.rmSync(path.join(a, '.workpad', 'server.json'))
  fs.rmSync(path.join(b, '.workpad', 'server.json'))
  sb = await m.serve(b)
  sa = await m.serve(a)
  assert.equal(sb.port, bPort)
  assert.equal(sa.port, m.first)
})
