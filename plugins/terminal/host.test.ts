// The host's socket runs code: only its owner may connect, from the moment it is there.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HOST = fileURLToPath(new URL('./host.ts', import.meta.url))

test('the socket is private as it is bound, not made so after: under umask 0, others never get to connect', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-term-host-'))
  after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const socket = path.join(tmp, 'host.sock')
  const seen = path.join(tmp, 'mode')
  // loaded before the host: notes the socket's mode as it starts listening, before any of the
  // host's own code for that event runs
  const preload = path.join(tmp, 'preload.mjs')
  fs.writeFileSync(
    preload,
    `import fs from 'node:fs'
import net from 'node:net'
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'string') this.prependOnceListener('listening', () => fs.writeFileSync(${JSON.stringify(seen)}, String(fs.statSync(args[0]).mode & 0o777)))
  return listen.apply(this, args)
}
`,
  )
  // the most open umask a user may have: what the socket gets at its bind
  const before = process.umask(0)
  const child = spawn(process.execPath, ['--import', preload, HOST, tmp, socket], { stdio: 'ignore' })
  process.umask(before)
  after(() => child.kill())
  for (let i = 0; i < 200 && !fs.existsSync(seen); i++) await new Promise(r => setTimeout(r, 25))
  assert.equal(Number(fs.readFileSync(seen, 'utf8')).toString(8), '600')
  // and it answers its owner
  const reply = await new Promise<string>((resolve, reject) => {
    const conn = net.connect(socket)
    let buf = ''
    conn.setEncoding('utf8')
    conn.on('data', c => (buf += c))
    conn.on('end', () => resolve(buf))
    conn.on('error', reject)
    conn.write(JSON.stringify({ t: 'list' }) + '\n')
  })
  assert.match(reply, /"sessions"/)
})
