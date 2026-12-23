/**
 * Measures what a project's status costs with many pads, and the server's CPU while clients poll it; not part of the test suites.
 *
 *   node scripts/bench-status.ts [--rounds 10] [--clients 3] [--every 5000] [--seconds 30] [--churn] [--from <project dir>]
 *
 * Copies a real project's pads and log (`--from`, default this repository) into a throwaway
 * project, starts its server in this process (createHub, as `workpad serve` does) and times
 * `GET /api/wp/status`: the first, then `--rounds` more with nothing changed, then one after a pad's
 * file changed. Then `--clients` clients poll it every `--every` ms for `--seconds`, as channels do,
 * and the process's CPU over that time is printed (the clients' own share is small: a fetch each).
 * `--churn` writes and removes a file in `.workpad/tunnels/` every 3 s meanwhile, as a tunnel to a
 * remote that keeps dropping does. Run it with `node --cpu-prof` to see where a status goes.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { AddressInfo } from 'node:net'
import { createHub } from '../src/hub.ts'
import { project as projectAt } from '../src/config.ts'
import { upToDate } from '../test/fixture.ts'

const { values: args } = parseArgs({
  options: {
    rounds: { type: 'string', default: '10' },
    clients: { type: 'string', default: '3' },
    every: { type: 'string', default: '5000' },
    seconds: { type: 'string', default: '30' },
    churn: { type: 'boolean', default: false },
    from: { type: 'string', default: path.resolve(import.meta.dirname, '..') },
  },
})

const fromWp = path.join(args.from!, '.workpad')
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-bench-status-')))
const wp = upToDate(root)
fs.cpSync(path.join(fromWp, 'pads'), path.join(wp, 'pads'), { recursive: true })
fs.copyFileSync(path.join(fromWp, 'events.ndjson'), path.join(wp, 'events.ndjson'))
const mds: string[] = []
const walk = (dir: string) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }))
    if (e.isDirectory()) walk(path.join(dir, e.name))
    else if (e.name.endsWith('.md')) mds.push(path.join(dir, e.name))
}
walk(path.join(wp, 'pads'))
const log = fs.statSync(path.join(wp, 'events.ndjson')).size
console.log(`${mds.length} pads, a log of ${(log / 1e6).toFixed(2)} MB, in ${root}`)

const hub = createHub({ project: projectAt(root)!, dir: root, state: wp, interval: 600_000 })
const server = http.createServer((req, res) => void hub.handle(req, res))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
await hub.ready()

const status = async () => {
  const t = performance.now()
  const res = await fetch(`${base}/api/wp/status`)
  const body = (await res.json()) as unknown[]
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(body)}`)
  return { ms: performance.now() - t, pads: body.length }
}
const fmt = (ms: number) => `${Math.round(ms)} ms`
const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!

const first = await status()
console.log(`first status: ${fmt(first.ms)} (${first.pads} pads)`)
const again: number[] = []
for (let r = 0; r < Number(args.rounds); r++) again.push((await status()).ms)
console.log(`status, nothing changed: median ${fmt(median(again))} of ${again.length}`)
fs.appendFileSync(mds[0]!, '\nA line added by the bench.\n')
console.log(`status after one pad changed: ${fmt((await status()).ms)}`)

// clients polling, as channels do; and, with --churn, a tunnel's file coming and going
const tunnels = path.join(wp, 'tunnels')
const churn = args.churn
  ? setInterval(() => {
      const f = path.join(tunnels, 'bench.json')
      if (fs.existsSync(f)) fs.rmSync(f)
      else fs.mkdirSync(tunnels, { recursive: true }), fs.writeFileSync(f, '{}\n')
    }, 3000)
  : undefined
const polled: number[] = []
const pollers = Array.from({ length: Number(args.clients) }, (_, i) => {
  let timer: ReturnType<typeof setInterval> | undefined
  // spread over the interval, as clients started at different times are
  const start = setTimeout(
    () => (timer = setInterval(() => void status().then(s => polled.push(s.ms)), Number(args.every))),
    (i * Number(args.every)) / Number(args.clients),
  )
  return () => (clearTimeout(start), clearInterval(timer))
})
const cpu0 = process.cpuUsage()
const t0 = performance.now()
await new Promise(r => setTimeout(r, Number(args.seconds) * 1000))
const cpu = process.cpuUsage(cpu0)
const wall = performance.now() - t0
for (const stop of pollers) stop()
clearInterval(churn)
console.log(
  `${args.clients} clients every ${args.every} ms for ${args.seconds} s${args.churn ? ', tunnel file churning' : ''}: ` +
    `CPU ${(((cpu.user + cpu.system) / 1000 / wall) * 100).toFixed(1)}%, ${polled.length} statuses, median ${fmt(median(polled))}, ` +
    `longest ${fmt(Math.max(...polled))}`,
)

hub.close()
server.closeAllConnections()
server.close()
fs.rmSync(root, { recursive: true, force: true })
process.exit(0)
