/**
 * The server's side of a WebSocket: the page's live channel and plugin routes' sockets.
 *
 * The server's side of a WebSocket: the page's live channel (/api/wp/live, live.ts), and a plugin route's socket
 * (upgradeWebSocket, see upgrade.ts). Not a server-sent event stream because a browser keeps at most
 * six HTTP/1.1 connections to one origin, and every workpad tab is on the same one (the shared
 * server): six open tabs, each holding its stream, left no connection for a seventh tab to load, nor
 * for a form's answer to be sent. WebSockets don't count towards that limit.
 *
 * Enough of RFC 6455 for that: the handshake, text frames out, and of what comes in, text messages
 * (masked, of any length up to MAX_MESSAGE, in one frame or several), close and ping (answered).
 * Binary messages and pongs are read and dropped: workpad speaks text. A message above MAX_MESSAGE
 * closes the connection with 1009, a frame out of order with 1002. A ping goes out every 25 s, so a
 * connection that went away without closing is found and let go.
 */
import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const PING_EVERY = 25_000
/** The longest message the server reads, whole: 1 MiB. */
export const MAX_MESSAGE = 1 << 20

export interface Socket {
  /** send one text message; nothing once closed */
  send(text: string): void
  /** close it: a close frame (1000 unless given), then the connection ends */
  close(code?: number, reason?: string): void
  /** called with each text message the other side sends */
  onMessage(fn: (text: string) => void): void
  /** called once, when it closed (either side, or the connection broke: 1006), with the code and reason */
  onClose(fn: (code: number, reason: string) => void): void
}

/** Is this request asking to become a WebSocket? */
export const isUpgrade = (req: IncomingMessage) =>
  (req.headers.upgrade ?? '').toLowerCase() === 'websocket' && !!req.headers['sec-websocket-key']

/** Answer the handshake and give the socket; null (and the connection refused) if it isn't one. */
export function accept(req: IncomingMessage, conn: Duplex): Socket | null {
  const key = req.headers['sec-websocket-key']
  if (!isUpgrade(req) || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') {
    refuse(conn, 400, 'Bad Request')
    return null
  }
  const hash = crypto
    .createHash('sha1')
    .update(key + GUID)
    .digest('base64')
  conn.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${hash}\r\n\r\n`,
  )
  if ('setNoDelay' in conn && typeof conn.setNoDelay === 'function') conn.setNoDelay(true)

  let open = true
  // how it closed: the other side's close frame, ours, or neither (the connection broke)
  let closed: [number, string] = [1006, '']
  const closers: ((code: number, reason: string) => void)[] = []
  const listeners: ((text: string) => void)[] = []
  const ended = () => {
    if (!open) return
    open = false
    clearInterval(ping)
    for (const fn of closers.splice(0)) fn(...closed)
  }
  const write = (opcode: number, payload: Buffer) => {
    if (!open || conn.destroyed) return
    conn.write(Buffer.concat([header(opcode, payload.length), payload]))
  }
  const shut = (code: number, reason = '') => {
    if (!open) return
    closed = [code, reason]
    write(0x8, closePayload(code, reason))
    ended()
    conn.end()
    // a peer that never closes its side
    setTimeout(() => conn.destroy(), 1000).unref?.()
  }
  let alive = true
  const ping = setInterval(() => {
    // no pong since the last ping: it went away without closing
    if (!alive) return void conn.destroy()
    alive = false
    write(0x9, Buffer.alloc(0))
  }, PING_EVERY)
  ping.unref?.()

  const read = reader()
  conn.on('data', (chunk: Buffer) => {
    for (const m of read(chunk)) {
      alive = true
      if (m.type === 'text') {
        for (const fn of listeners)
          try {
            fn(m.text)
          } catch (err) {
            console.error('websocket message:', err)
          }
      } else if (m.type === 'ping') write(0xa, m.payload)
      else if (m.type === 'close') {
        closed = [m.code, m.reason]
        // its code echoed: the closing handshake
        write(0x8, m.payload.subarray(0, 2))
        ended()
        conn.end()
        return
      } else if (m.type === 'fail') return shut(m.code, m.reason)
      // a binary message or a pong: nothing to do
    }
  })
  conn.on('close', ended)
  conn.on('error', () => conn.destroy())

  return {
    send: text => write(0x1, Buffer.from(text, 'utf8')),
    close: (code = 1000, reason = '') => shut(code, reason),
    onMessage(fn) {
      listeners.push(fn)
    },
    onClose(fn) {
      if (open) closers.push(fn)
      else fn(...closed)
    },
  }
}

/** Turn an upgrade down with a plain HTTP response. */
export function refuse(conn: Duplex, status: number, text: string) {
  if (conn.destroyed) return
  conn.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** What the other side said, a message at a time. */
export type Incoming =
  | { type: 'text'; text: string }
  | { type: 'binary'; data: Buffer }
  | { type: 'ping'; payload: Buffer }
  | { type: 'pong' }
  | { type: 'close'; code: number; reason: string; payload: Buffer }
  /** it broke the protocol or the size limit: close with this */
  | { type: 'fail'; code: number; reason: string }

/**
 * Read frames from the bytes as they come, a chunk at a time: each call gives the messages the chunk
 * completed. A message in several frames (a first frame, then continuations) comes whole; ping,
 * pong and close may come between its frames. After a close or a `fail` it reads nothing more.
 */
export function reader(limit = MAX_MESSAGE): (chunk: Buffer) => Incoming[] {
  let buf: Buffer = Buffer.alloc(0)
  let done = false
  // a fragmented message under way: its opcode and its parts so far
  let partial: { opcode: number; parts: Buffer[]; size: number } | null = null
  return chunk => {
    if (done) return []
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    const out: Incoming[] = []
    const fail = (code: number, reason: string) => {
      done = true
      buf = Buffer.alloc(0)
      out.push({ type: 'fail', code, reason })
      return out
    }
    for (;;) {
      const head = frameHeader(buf)
      if (!head) break
      const { fin, opcode, length, at, mask } = head
      const control = opcode >= 0x8
      if (control && (!fin || length > 125)) return fail(1002, 'a control frame is short and whole')
      // told by the header: a message too big is refused before its bytes arrive
      if (!control && length + (partial?.size ?? 0) > limit) return fail(1009, 'message too big')
      if (buf.length < at + length) break
      const payload = Buffer.from(buf.subarray(at, at + length))
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!
      buf = buf.subarray(at + length)
      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005
        out.push({ type: 'close', code, reason: payload.subarray(2).toString('utf8'), payload })
        // nothing comes after a close
        done = true
        return out
      }
      if (opcode === 0x9) out.push({ type: 'ping', payload })
      else if (opcode === 0xa) out.push({ type: 'pong' })
      else if (opcode === 0x0 || opcode === 0x1 || opcode === 0x2) {
        if (opcode === 0x0 && !partial) return fail(1002, 'a continuation of no message')
        if (opcode !== 0x0 && partial) return fail(1002, 'a new message before the last one ended')
        partial ??= { opcode, parts: [], size: 0 }
        partial.parts.push(payload)
        partial.size += payload.length
        if (fin) {
          const whole = Buffer.concat(partial.parts)
          out.push(
            partial.opcode === 0x1 ? { type: 'text', text: whole.toString('utf8') } : { type: 'binary', data: whole },
          )
          partial = null
        }
      } else return fail(1002, `unknown opcode ${opcode}`)
    }
    return out
  }
}

/** A frame's header at the start of `buf`, or null while it hasn't all arrived. */
function frameHeader(
  buf: Buffer,
): { fin: boolean; opcode: number; length: number; at: number; mask: Buffer | null } | null {
  if (buf.length < 2) return null
  const fin = (buf[0]! & 0x80) !== 0
  const opcode = buf[0]! & 0x0f
  const masked = (buf[1]! & 0x80) !== 0
  let length = buf[1]! & 0x7f
  let at = 2
  if (length === 126) {
    if (buf.length < 4) return null
    length = buf.readUInt16BE(2)
    at = 4
  } else if (length === 127) {
    if (buf.length < 10) return null
    const big = buf.readBigUInt64BE(2)
    // past what a number holds exactly: past any limit too
    length = big > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(big)
    at = 10
  }
  if (masked && buf.length < at + 4) return null
  const mask = masked ? buf.subarray(at, at + 4) : null
  return { fin, opcode, length, at: masked ? at + 4 : at, mask }
}

/** A frame's header, unmasked as the server sends them, FIN set. */
function header(opcode: number, length: number): Buffer {
  if (length < 126) return Buffer.from([0x80 | opcode, length])
  if (length < 1 << 16) {
    const h = Buffer.alloc(4)
    h[0] = 0x80 | opcode
    h[1] = 126
    h.writeUInt16BE(length, 2)
    return h
  }
  const h = Buffer.alloc(10)
  h[0] = 0x80 | opcode
  h[1] = 127
  h.writeBigUInt64BE(BigInt(length), 2)
  return h
}

/** A close frame's payload: the code, then the reason (cut to fit a control frame's 125 bytes). */
function closePayload(code: number, reason: string): Buffer {
  const p = Buffer.alloc(2)
  p.writeUInt16BE(code)
  return Buffer.concat([p, Buffer.from(reason, 'utf8').subarray(0, 123)])
}
