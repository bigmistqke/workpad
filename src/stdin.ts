/** Reads all of standard input synchronously, without failing on an empty pipe. */

import fs from 'node:fs'

/**
 * All of standard input, read synchronously. `fs.readFileSync(0)` throws EAGAIN when fd 0 is
 * non-blocking and nothing has arrived yet: Node makes it non-blocking as soon as anything touches
 * `process.stdin`, and a writer that is slow to start (`workpad get … | sed … | workpad set …
 * --file -`) leaves the pipe empty for a moment, so that failed at random. This reads in a loop and
 * waits a moment whenever nothing is there yet.
 */
export function readStdin(): Buffer {
  const given = givenNow()
  if (given !== undefined) return Buffer.from(given)
  const chunks: Buffer[] = []
  const buf = Buffer.alloc(64 * 1024)
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    let n: number
    try {
      n = fs.readSync(0, buf, 0, buf.length, null)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error
      Atomics.wait(pause, 0, 0, 10)
      continue
    }
    if (n === 0) return Buffer.concat(chunks)
    chunks.push(Buffer.from(buf.subarray(0, n)))
  }
}

/**
 * The standard input of the command run() runs in-process right now, when it was given one
 * (Io.stdin): what readStdin() returns while it runs, in place of the process's. A plugin's command
 * (a Claude Code hook) reads its input with readStdin() and so runs in-process as it does in a
 * process of its own. run() sets it for the command, and puts it back after, as it does the
 * process's environment and console. Kept on the global object, as those are: a config's plugins
 * load their own copy of this module (src/load.ts versions what a config imports), and theirs
 * must read what run() gave.
 */
const GIVEN = Symbol.for('workpad.stdin')
type WithStdin = { [GIVEN]?: string | Uint8Array }
const givenNow = () => (globalThis as WithStdin)[GIVEN]

/** Have readStdin() return `input` (undefined: the process's again); what it returned before. */
export function giveStdin(input: string | Uint8Array | undefined): string | Uint8Array | undefined {
  const before = givenNow()
  ;(globalThis as WithStdin)[GIVEN] = input
  return before
}

/** Whether standard input is a terminal: never when the command was given its input (giveStdin). */
export const stdinIsTerminal = (): boolean => givenNow() === undefined && !!process.stdin.isTTY
