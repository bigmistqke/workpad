// The process a browser test file runs its commands in (project.ts, hostRun): it loads the command
// line once, then runs each command it is sent with run() (src/cli.ts), one at a time, and sends
// back what it printed and its exit code. Commands come as JSON lines on one named pipe, answers go
// back the same way on the other: the test waits for its answer synchronously, as it did for a
// process of its own.
import fs from 'node:fs'
import readline from 'node:readline'
import { Writable } from 'node:stream'

const [requests, answers] = process.argv.slice(2)
// opened before the modules load, in the order the test opens them: it waits on these opens
const input = fs.openSync(requests!, 'r')
const output = fs.openSync(answers!, 'w')

const { run } = await import('../../src/cli.ts')

// what a command leaves behind (a callback that fails after it ended) must not end the host
process.on('uncaughtException', err => console.error('command host:', err))
process.on('unhandledRejection', err => console.error('command host:', err))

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

for await (const line of readline.createInterface({ input: fs.createReadStream('', { fd: input }) })) {
  const { args, cwd, env, stdin } = JSON.parse(line) as {
    args: string[]
    cwd: string
    env: NodeJS.ProcessEnv
    stdin?: string
  }
  const [stdout, stderr] = [sink(), sink()]
  let status: number
  try {
    status = await run(args, { cwd, env, stdin, stdout: stdout.stream, stderr: stderr.stream })
  } catch (err) {
    stderr.stream.write(`command host: ${(err as Error)?.stack ?? err}\n`)
    status = 1
  }
  fs.writeSync(output, `${JSON.stringify({ stdout: stdout.text(), stderr: stderr.text(), status })}\n`)
}
