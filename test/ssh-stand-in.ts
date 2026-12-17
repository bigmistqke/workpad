// A stand-in `ssh` for the tests of ssh entries (src/tunnel.ts): put first on a PATH, it runs a
// command as `sh -c` in a home folder of the test's, which stands for the remote machine's; with
// `-L <forward>` it forwards that port on this machine instead, as a tiny TCP forward, so a tunnel
// reaches a server the test runs. A host named `off` is a machine that can't be reached: ssh's
// error, exit 255. Each run's host is a line of `ssh.log`.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'

export interface SshStandIn {
  /** the folder of the stand-in, with `ssh` in `bin/` and the remote's home in `home/` */
  dir: string
  /** an environment with the stand-in first on its PATH */
  env: NodeJS.ProcessEnv
  /** the remote's home folder */
  home: string
  /** write the remote's shared server's record (`~/.local/state/workpad/server.json`) */
  record(value: unknown): void
  /** the processes still running whose command line names this stand-in's folder */
  running(): string[]
  remove(): void
}

const FORWARD = `// -L <bind>:<port>:<host>:<port>: listens on the first, and pipes each connection to the second
import net from 'node:net'
const [bind, port, host, to] = process.argv[process.argv.indexOf('-L') + 1].split(':')
const server = net.createServer(sock => {
  const out = net.connect(Number(to), host)
  sock.pipe(out).pipe(sock)
  sock.on('error', () => out.destroy())
  out.on('error', () => sock.destroy())
})
server.on('error', err => {
  process.stderr.write('bind [' + bind + ']:' + port + ': ' + err.code + '\\n')
  process.exit(255)
})
server.listen(Number(port), bind)
`

export function sshStandIn(): SshStandIn {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-ssh-')))
  const bin = path.join(dir, 'bin')
  const home = path.join(dir, 'home')
  fs.mkdirSync(bin, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(dir, 'forward.mjs'), FORWARD)
  fs.writeFileSync(
    path.join(bin, 'ssh'),
    `#!/bin/sh
forward=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift 2;;
    -N) shift;;
    -L) forward=$2; shift 2;;
    *) break;;
  esac
done
echo "$1" >> ${JSON.stringify(path.join(dir, 'ssh.log'))}
if [ "$1" = off ]; then echo "ssh: connect to host off port 22: Host is down" >&2; exit 255; fi
shift
if [ -n "$forward" ]; then exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(dir, 'forward.mjs'))} -L "$forward"; fi
cd "$HOME" && exec sh -c "$1"
`,
  )
  fs.chmodSync(path.join(bin, 'ssh'), 0o755)
  return {
    dir,
    home,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: home },
    record(value) {
      const state = path.join(home, '.local', 'state', 'workpad')
      fs.mkdirSync(state, { recursive: true })
      fs.writeFileSync(path.join(state, 'server.json'), JSON.stringify(value))
    },
    running() {
      return execFileSync('ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' })
        .split('\n')
        .filter(l => l.includes(dir))
    },
    remove() {
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** A free port on 127.0.0.1, as the system hands one out. */
export async function freePort(): Promise<number> {
  const server = http.createServer()
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  await new Promise(r => server.close(r))
  return port
}

/** A stand-in for the remote's workpad server: its health, and what `routes` answer, as JSON. */
export async function fakeServer(routes: Record<string, () => unknown> = {}) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname
    const answer = p === '/api/wp/health' ? () => ({ ok: true, hub: true }) : routes[p]
    if (!answer) {
      res.writeHead(404)
      return void res.end()
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer()))
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise(r => {
        server.closeAllConnections()
        server.close(r)
      }),
  }
}
