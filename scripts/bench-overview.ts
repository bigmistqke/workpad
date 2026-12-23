/**
 * Measures what one render of the shared server's overview costs with many projects; not part of the test suites.
 *
 *   node scripts/bench-overview.ts [--projects 40] [--pads 10] [--events 3000] [--rounds 5] [--from <project dir>]
 *
 * Makes a throwaway machine whose root has `--projects` projects, each with `--pads` pads and a log
 * of `--events` events, copied from a real project (`--from`, default this repository): its pads
 * with the most events, and the last events of its log with their pads mapped onto those. Starts
 * the shared server in this process (createHub) and times `GET /api/wp/render?pad=` (the overview):
 * the first render, then each round one render alone and three at once (three open tabs after one
 * change), after an event is appended to one project's log, as a job session's would be.
 * Run it with `node --cpu-prof` to see where a render spends its time.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { AddressInfo } from 'node:net'
import { createHub } from '../src/hub.ts'
import { appendEvent } from '../src/events.ts'
import { padsFolder } from '../test/fixture.ts'

const { values: args } = parseArgs({
  options: {
    projects: { type: 'string', default: '40' },
    pads: { type: 'string', default: '10' },
    events: { type: 'string', default: '3000' },
    rounds: { type: 'string', default: '5' },
    from: { type: 'string', default: path.resolve(import.meta.dirname, '..') },
  },
})
const nProjects = Number(args.projects)
const nPads = Number(args.pads)
const nEvents = Number(args.events)

const fromWp = path.join(args.from!, '.workpad')
const lines = fs.readFileSync(path.join(fromWp, 'events.ndjson'), 'utf8').split('\n').filter(Boolean)
const tail = lines.slice(-nEvents).map(l => JSON.parse(l) as { pad: string })
// the pads with the most events in that tail, that are there as files
const counts = new Map<string, number>()
for (const e of tail) if (e.pad) counts.set(e.pad, (counts.get(e.pad) ?? 0) + 1)
const pads = [...counts]
  .toSorted((a, b) => b[1] - a[1])
  .map(([p]) => p)
  .filter(p => fs.existsSync(path.join(fromWp, 'pads', `${p}.md`)))
  .slice(0, nPads)
const onto = (p: string) => (!p || pads.includes(p) ? p : pads[[...p].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % pads.length]!)
const log = tail.map(e => JSON.stringify({ ...e, pad: onto(e.pad) })).join('\n') + '\n'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-bench-overview-')))
const dirs: string[] = []
for (let i = 0; i < nProjects; i++) {
  const dir = path.join(root, 'p', `p${String(i).padStart(2, '0')}`)
  const padsDir = padsFolder(dir)
  for (const p of pads) {
    fs.mkdirSync(path.dirname(path.join(padsDir, `${p}.md`)), { recursive: true })
    fs.copyFileSync(path.join(fromWp, 'pads', `${p}.md`), path.join(padsDir, `${p}.md`))
  }
  fs.writeFileSync(path.join(dir, '.workpad', 'events.ndjson'), log)
  dirs.push(dir)
}
const machine = path.join(root, 'machine')
fs.mkdirSync(machine)
fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/p/*'] } }))
console.log(`${nProjects} projects, ${pads.length} pads each, ${tail.length} events each (${(log.length / 1e6).toFixed(2)} MB), in ${root}`)

const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 600_000 })
const server = http.createServer((req, res) => void hub.handle(req, res))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
await hub.ready()

const render = async () => {
  const t = performance.now()
  const res = await fetch(`${base}/api/wp/render?pad=`)
  const body = (await res.json()) as { html: string }
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(body)}`)
  return { ms: performance.now() - t, size: body.html.length }
}
const fmt = (ms: number) => `${Math.round(ms)} ms`
const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!

const first = await render()
console.log(`first render: ${fmt(first.ms)} (${first.size} bytes of HTML)`)
const one: number[] = []
const three: number[] = []
for (let r = 0; r < Number(args.rounds); r++) {
  appendEvent(path.join(dirs[r % dirs.length]!, '.workpad', 'events.ndjson'), { pad: pads[0]!, type: 'bench:tick', data: { r } }, 'cli', 'bench')
  const a = await render()
  one.push(a.ms)
  appendEvent(path.join(dirs[(r + 1) % dirs.length]!, '.workpad', 'events.ndjson'), { pad: pads[0]!, type: 'bench:tick', data: { r } }, 'cli', 'bench')
  const t = performance.now()
  await Promise.all([render(), render(), render()])
  three.push(performance.now() - t)
  console.log(`round ${r + 1}: one tab ${fmt(a.ms)}, three tabs at once ${fmt(three.at(-1)!)}`)
}
console.log(`median: one tab ${fmt(median(one))}, three tabs at once ${fmt(median(three))}`)

hub.close()
server.closeAllConnections()
server.close()
fs.rmSync(root, { recursive: true, force: true })
