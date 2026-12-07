import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { accept, reader, MAX_MESSAGE } from './ws.ts'

/** A frame as a browser sends it: masked, the length in 7, 16 or 64 bits. */
function frame(opcode: number, payload: Buffer | string, { fin = true, mask = true } = {}): Buffer {
  const data = Buffer.from(payload)
  const n = data.length
  const len =
    n < 126
      ? Buffer.from([(mask ? 0x80 : 0) | n])
      : n < 1 << 16
        ? Buffer.from([(mask ? 0x80 : 0) | 126, n >> 8, n & 0xff])
        : Buffer.concat([Buffer.from([(mask ? 0x80 : 0) | 127]), bigLength(n)])
  const key = Buffer.from([0x12, 0x34, 0x56, 0x78])
  const body = Buffer.from(data)
  if (mask) for (let i = 0; i < body.length; i++) body[i] = body[i]! ^ key[i % 4]!
  return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode]), len, mask ? key : Buffer.alloc(0), body])
}
const bigLength = (n: number) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64BE(BigInt(n))
  return b
}

test('reader: a masked text frame, and one unmasked', () => {
  const read = reader()
  assert.deepEqual(read(frame(0x1, 'hé there')), [{ type: 'text', text: 'hé there' }])
  assert.deepEqual(read(frame(0x1, 'plain', { mask: false })), [{ type: 'text', text: 'plain' }])
})

test('reader: the 16- and 64-bit lengths, and a frame that comes in pieces', () => {
  const read = reader()
  const mid = 'm'.repeat(300)
  const long = 'l'.repeat(70_000)
  assert.deepEqual(read(frame(0x1, mid)), [{ type: 'text', text: mid }])
  const bytes = frame(0x1, long)
  // a byte at a time through the header, then the rest in two
  for (let i = 0; i < 14; i++) assert.deepEqual(read(bytes.subarray(i, i + 1)), [])
  assert.deepEqual(read(bytes.subarray(14, 40_000)), [])
  assert.deepEqual(read(bytes.subarray(40_000)), [{ type: 'text', text: long }])
})

test('reader: a fragmented message comes whole; a ping between its frames is answered on its own', () => {
  const read = reader()
  const out = read(
    Buffer.concat([
      frame(0x1, 'one ', { fin: false }),
      frame(0x9, 'p'),
      frame(0x0, 'two ', { fin: false }),
      frame(0x0, 'three'),
      frame(0x1, 'next'),
    ]),
  )
  assert.deepEqual(
    out.map(m => (m.type === 'text' ? m.text : m.type)),
    ['ping', 'one two three', 'next'],
  )
})

test('reader: binary and pong are read; close ends the reading', () => {
  const read = reader()
  const out = read(
    Buffer.concat([frame(0x2, Buffer.from([1, 2])), frame(0xa, ''), frame(0x8, Buffer.from([0x03, 0xe8, 0x68]))]),
  )
  assert.deepEqual(
    out.map(m => m.type),
    ['binary', 'pong', 'close'],
  )
  const close = out[2] as { code: number; reason: string }
  assert.equal(close.code, 1000)
  assert.equal(close.reason, 'h')
  assert.deepEqual(read(frame(0x1, 'after')), [])
})

test('reader: above the limit fails with 1009, told by the header or by the fragments together', () => {
  // the header alone is enough: the bytes needn't arrive
  const huge = Buffer.concat([Buffer.from([0x81, 0x80 | 127]), bigLength(MAX_MESSAGE + 1), Buffer.alloc(4)])
  assert.deepEqual(reader()(huge), [{ type: 'fail', code: 1009, reason: 'message too big' }])
  const small = reader(10)
  assert.deepEqual(small(frame(0x1, '123456', { fin: false })), [])
  assert.equal(small(frame(0x0, '78901'))[0]!.type, 'fail')
  assert.deepEqual(small(frame(0x1, 'more')), [], 'nothing read after it failed')
})

test('reader: a continuation of nothing, or a new message inside one, fails with 1002', () => {
  assert.equal((reader()(frame(0x0, 'x'))[0] as { code: number }).code, 1002)
  const out = reader()(Buffer.concat([frame(0x1, 'a', { fin: false }), frame(0x1, 'b')]))
  assert.equal((out[0] as { code: number }).code, 1002)
})

/** A server that accepts every upgrade, its sockets in `sockets`. */
async function serving(onSocket: (s: NonNullable<ReturnType<typeof accept>>) => void) {
  const server = http.createServer()
  server.on('upgrade', (req, conn) => {
    const s = accept(req, conn)
    if (s) onSocket(s)
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const at = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return {
    at,
    close: () => {
      server.closeAllConnections()
      return new Promise(r => server.close(r))
    },
  }
}

test('accept: messages from a real client of each length are read, and answered', async t => {
  const s = await serving(socket => socket.onMessage(text => socket.send(`${text.length}:${text.slice(0, 3)}`)))
  t.after(s.close)
  const ws = new WebSocket(s.at)
  const got: string[] = []
  ws.onmessage = e => got.push(String(e.data))
  await new Promise(r => (ws.onopen = r))
  ws.send('abc')
  ws.send('m'.repeat(300))
  ws.send('l'.repeat(70_000))
  const end = Date.now() + 3000
  while (got.length < 3 && Date.now() < end) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(got, ['3:abc', '300:mmm', '70000:lll'])
  ws.close()
})

test('accept: a message above the limit closes with 1009; a close gives its code to onClose', async t => {
  let closedWith: [number, string] | null = null
  const s = await serving(socket => socket.onClose((code, reason) => (closedWith = [code, reason])))
  t.after(s.close)
  const big = new WebSocket(s.at)
  await new Promise(r => (big.onopen = r))
  const code = new Promise<number>(r => (big.onclose = e => r(e.code)))
  big.send('x'.repeat(MAX_MESSAGE + 1))
  assert.equal(await code, 1009)
  assert.deepEqual(closedWith, [1009, 'message too big'])

  closedWith = null
  const ws = new WebSocket(s.at)
  await new Promise(r => (ws.onopen = r))
  ws.close(4001, 'bye')
  const end = Date.now() + 3000
  while (!closedWith && Date.now() < end) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(closedWith, [4001, 'bye'])
})
