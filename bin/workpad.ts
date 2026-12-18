#!/usr/bin/env node
/**
 * The command line program: the process that runs one command and exits with its code.
 *
 * The command line program: the process around run() (src/cli.ts), which does the work. A command
 * that keeps running (a wait, the server) exits from where it ends, as a process does.
 */
import { run } from '../src/cli.ts'

// a failing command prints its message, not a stack trace, also from a callback of a wait
const fail = (err: unknown) => {
  console.error(`workpad: ${(err as Error)?.message ?? err}`)
  process.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  exit: code => process.exit(code),
})
