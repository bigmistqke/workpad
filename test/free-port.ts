/** A port for what must be told its port before it binds it (a tunnel's local end), claimed across the test processes. */
// A server a test starts takes port 0, any free port the system gives, and records it. What can't
// (an ssh tunnel's local end, listened on at the port its config names; the candidates a test
// gives listenOwn) needs a port chosen before it binds. A port chosen by binding port 0 and
// letting it go could be handed to another test's server before the tunnel binds it. These come
// from below the system's range for port 0 (49152 and up, on macOS and Linux's default 32768 and
// up), so no server on port 0 is handed one, and each is claimed with a file only one process can
// create, so no two tests choose the same. A claim is let go when the process exits; one a killed
// process left stays, and that port is passed over.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const DIR = path.join(os.tmpdir(), 'workpad-test-ports')
const FIRST = 20000
const COUNT = 10000

const claimed = new Set<string>()
process.on('exit', () => {
  for (const file of claimed) fs.rmSync(file, { force: true })
})

/** Is the port free now: does a listen on it at 127.0.0.1 succeed. */
const bindable = (port: number) =>
  new Promise<boolean>(resolve => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })

/** A port no other test has, free now, and not one the system hands out for port 0. */
export async function freePort(): Promise<number> {
  fs.mkdirSync(DIR, { recursive: true })
  for (let tries = 0; tries < 500; tries++) {
    const port = FIRST + crypto.randomInt(COUNT)
    const file = path.join(DIR, String(port))
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' })
    } catch {
      continue
    }
    claimed.add(file)
    // in use by something outside the tests: the claim stays, so no test tries it again meanwhile
    if (await bindable(port)) return port
  }
  throw new Error(`no free port from ${FIRST} to ${FIRST + COUNT - 1} that no test has claimed (${DIR})`)
}

/** `n` such ports, each different. */
export async function freePorts(n: number): Promise<number[]> {
  const ports: number[] = []
  for (let i = 0; i < n; i++) ports.push(await freePort())
  return ports
}
