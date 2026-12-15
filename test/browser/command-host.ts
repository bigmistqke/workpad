// The process a browser test file runs its commands in (project.ts, hostRun), and its servers
// (server-host.ts, asked over the IPC channel): it loads the command line once, then runs each
// command it is sent with run() (src/cli.ts), one at a time, and sends back what it printed and its
// exit code (or, for a batch of commands, each one's). Commands come as JSON lines on one named
// pipe, answers go back the same way on the other: the test waits for its answer synchronously, as
// it did for a process of its own. The servers answer meanwhile, on the event loop.
import fs from 'node:fs'
import readline from 'node:readline'
import { Writable } from 'node:stream'
import type { Answer, Request } from './server-host.ts'

const [requests, answers] = process.argv.slice(2)
// opened before the modules load, in the order the test opens them: it waits on these opens
const input = fs.openSync(requests!, 'r')
const output = fs.openSync(answers!, 'w')

const { run } = await import('../../src/cli.ts')

// what a command or a project's server leaves behind (a callback that fails after its test) must
// not end the host, nor the servers of the other tests
process.on('uncaughtException', err => console.error('command host:', err))
process.on('unhandledRejection', err => console.error('command host:', err))
// the test file is done (or gone): so is this
process.on('disconnect', () => process.exit(0))

// the servers' requests: their module loads at the first, as a file's unit tests ask none
let servers: Promise<typeof import('./server-host.ts')> | undefined
process.on('message', (req: Request) => {
  ;(servers ??= import('./server-host.ts'))
    .then(s => s.answer(req))
    .then(
      a => process.send!({ id: req.id, ...a } satisfies Answer),
      (err: Error) => process.send!({ id: req.id, error: err?.stack ?? String(err) } satisfies Answer),
    )
})

const sink = () => {
  const chunks: Buffer[] = []
  const stream = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk))
      done()
    },
  })
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') }
}

/** Run one command: what it printed, and how it exited. */
async function runOne(args: string[], cwd: string, env: NodeJS.ProcessEnv, stdin?: string) {
  const [stdout, stderr] = [sink(), sink()]
  let status: number
  try {
    status = await run(args, { cwd, env, stdin, stdout: stdout.stream, stderr: stderr.stream })
  } catch (err) {
    stderr.stream.write(`command host: ${(err as Error)?.stack ?? err}\n`)
    status = 1
  }
  return { stdout: stdout.text(), stderr: stderr.text(), status }
}

for await (const line of readline.createInterface({ input: fs.createReadStream('', { fd: input }) })) {
  const { args, batch, cwd, env, stdin } = JSON.parse(line) as {
    args?: string[]
    // several commands, run one after the other until one fails: one answer for them all
    batch?: string[][]
    cwd: string
    env: NodeJS.ProcessEnv
    stdin?: string
  }
  let answer: object
  if (batch) {
    const results = []
    for (const a of batch) {
      const r = await runOne(a, cwd, env)
      results.push(r)
      if (r.status !== 0) break
    }
    answer = { results }
  } else answer = await runOne(args!, cwd, env, stdin)
  fs.writeSync(output, `${JSON.stringify(answer)}\n`)
}
