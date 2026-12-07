import fs from 'node:fs'

/**
 * All of standard input, read synchronously. `fs.readFileSync(0)` throws EAGAIN when fd 0 is
 * non-blocking and nothing has arrived yet: Node makes it non-blocking as soon as anything touches
 * `process.stdin`, and a writer that is slow to start (`workpad get … | sed … | workpad set …
 * --file -`) leaves the pipe empty for a moment, so that failed at random. This reads in a loop and
 * waits a moment whenever nothing is there yet.
 */
export function readStdin(): Buffer {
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
