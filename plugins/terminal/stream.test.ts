// The terminal's stream route as a Response of server-sent events: with no host, `none` and a retry;
// with one (a stand-in on the host's socket), its messages as events of their names, and the
// connection to it let go once the reader goes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createTerminal, hostSocket } from './server.ts'

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wp-term-stream-'))

test('the stream with no host says none, asks to retry, and ends', async () => {
  const term = createTerminal({ dir: os.tmpdir(), home: home() })
  const res = term.stream('t1')
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  assert.equal(await res.text(), ': terminal\n\nretry: 2000\nevent: none\ndata: {}\n\n')
})

test("the stream with a host: its messages as events; the host's connection closed once the reader goes", async t => {
  const dir = home()
  const attached: unknown[] = []
  let closed!: () => void
  const gone = new Promise<void>(r => (closed = r))
  const host = net.createServer(conn => {
    conn.setEncoding('utf8')
    conn.on('data', (line: string) => {
      attached.push(JSON.parse(line))
      const data = JSON.stringify({ t: 'data', data: 'x' }) + '\n'
      conn.write(JSON.stringify({ t: 'screen', text: 'hello' }) + '\n' + data.slice(0, 10))
      setTimeout(() => conn.write(data.slice(10)), 20)
    })
    conn.on('close', () => closed())
  })
  try {
    await new Promise<void>((resolve, reject) => {
      host.once('error', reject)
      host.listen(hostSocket(dir), resolve)
    })
  } catch (err) {
    // a sandbox that lets no process listen on a Unix socket runs no terminal host either
    if ((err as NodeJS.ErrnoException).code === 'EPERM') return t.skip('no Unix socket may listen here')
    throw err
  }
  t.after(() => host.close())
  const term = createTerminal({ dir: os.tmpdir(), home: dir })
  const reader = term.stream('t1', 'v1').body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  while (!text.includes('event: data')) text += (await reader.read()).value
  assert.equal(
    text,
    ': terminal\n\nevent: screen\ndata: {"text":"hello"}\n\nevent: data\ndata: {"data":"x"}\n\n',
    'a message split across writes comes whole',
  )
  assert.deepEqual(attached, [{ t: 'attach', id: 't1', viewer: 'v1' }])
  await reader.cancel()
  await gone
})
