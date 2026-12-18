/**
 * `workpad fetch <url>`: a request to a plugin's or the core's route from the command line.
 *
 * `workpad fetch <url>`: a request to a plugin's route (`feed/latest?n=5`, /api/feed/latest) or to
 * the core's routes (`wp/forms`), from the command line. It takes curl's flags, which are fetch's options by
 * another name: -X is the method, -d the body (`-d @file`, `-d @-` for standard input), -H a header
 * (as often as needed). The body is printed as it comes;
 * server-sent events one event's data per line; an answer that isn't 2xx goes to standard error,
 * and the command exits 1.
 */
import fs from 'node:fs'
import { reach } from './reach.ts'
import { readStdin } from './stdin.ts'

export interface FetchArgs {
  url: string
  method: string
  headers: [string, string][]
  /** the body as given: text, `@file`, or `@-` for standard input; null for none */
  data: string | null
  help: boolean
}

export const FETCH_USAGE = `<url> [-X <method>] [-d <body> | -d @<file> | -d @-] [-H '<name>: <value>']…`

/** Parse `workpad fetch`'s arguments, as curl takes them. */
export function parseFetchArgs(args: string[]): FetchArgs {
  let url: string | null = null
  let method: string | null = null
  const headers: [string, string][] = []
  const data: string[] = []
  let help = false
  const value = (i: number, flag: string): string => {
    const v = args[i]
    if (v === undefined) throw new Error(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    // -XPOST, -d'x', -H'k: v': curl takes a short flag's value joined to it too
    const short = /^-([XdH])(.+)$/.exec(a)
    const flag = short ? `-${short[1]}` : a
    const next = () => (short ? short[2]! : value(++i, flag))
    if (flag === '-h' || flag === '--help') help = true
    else if (flag === '-X' || flag === '--request') method = next().toUpperCase()
    else if (flag === '-d' || flag === '--data' || flag === '--data-binary') data.push(next())
    else if (flag === '-H' || flag === '--header') {
      const h = next()
      const colon = h.indexOf(':')
      if (colon <= 0) throw new Error(`-H ${JSON.stringify(h)}: a header is 'name: value'`)
      headers.push([h.slice(0, colon).trim(), h.slice(colon + 1).trim()])
    } else if (a.startsWith('-') && a !== '-') throw new Error(`unknown option ${a} (it takes -X, -d and -H)`)
    else if (url === null) url = a
    else throw new Error(`one URL at a time: ${url}, then ${a}`)
  }
  if (url === null && !help) throw new Error(`usage: workpad fetch ${FETCH_USAGE}`)
  if (data.length > 1 && data.some(d => d.startsWith('@')))
    throw new Error('-d @file or -d @- is the whole body: give it once')
  return {
    url: url ?? '',
    // a body without a method is a POST, as with curl
    method: method ?? (data.length ? 'POST' : 'GET'),
    headers,
    // more than one -d: joined with &, as curl does
    data: data.length ? data.join('&') : null,
    help,
  }
}

/** The body `-d` names: the text, a file's content, or standard input's. */
export function bodyOf(
  data: string | null,
  stdin: () => Uint8Array = readStdin,
): Uint8Array<ArrayBuffer> | string | null {
  if (data === null) return null
  if (data === '@-') return Uint8Array.from(stdin())
  if (data.startsWith('@')) return Uint8Array.from(fs.readFileSync(data.slice(1)))
  return data
}

/** The address a URL of `workpad fetch` reaches on the project's server at `base`; throws for one it doesn't. */
export function fetchTarget(url: string, base: string): string {
  const to = reach(url)
  if (to.kind === 'refused') throw new Error(`workpad fetch ${to.why}`)
  return `${base}${to.path}`
}

/** The events of a stream of server-sent events, as they come: their type and data. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ type: string; data: string }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  let type = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r\n|\r|\n/)
      buffer = lines.pop()!
      for (const line of lines) {
        if (line === '') {
          if (data.length) yield { type: type || 'message', data: data.join('\n') }
          data = []
          type = ''
        } else if (!line.startsWith(':')) {
          const colon = line.indexOf(':')
          const field = colon < 0 ? line : line.slice(0, colon)
          const val = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
          if (field === 'data') data.push(val)
          else if (field === 'event') type = val
        }
      }
    }
  } finally {
    // left early: the stream is let go
    void reader.cancel().catch(() => {})
  }
}

interface Out {
  write(chunk: string | Uint8Array): unknown
  isTTY?: boolean
}

/**
 * Print a response as `workpad fetch` does: its body to `out` as it comes (server-sent events one
 * event's data per line), or, when it isn't 2xx, to `err`. @returns the exit code
 */
export async function printResponse(res: Response, out: Out, err: Out): Promise<number> {
  if (!res.ok) {
    const text = await res.text()
    err.write(`${res.status} ${res.statusText}${text ? `: ${text}` : ''}${text.endsWith('\n') ? '' : '\n'}`)
    return 1
  }
  if (!res.body) return 0
  if (/^text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
    for await (const e of sseEvents(res.body)) {
      // what sse() sends when its function throws
      if (e.type === 'error') {
        let why = e.data
        try {
          why = JSON.parse(e.data)
        } catch {
          /* as sent */
        }
        err.write(`${why}\n`)
        return 1
      }
      out.write(`${e.data}\n`)
    }
    return 0
  }
  let last = 10
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if (chunk.length) last = chunk[chunk.length - 1]!
    out.write(chunk)
  }
  // a terminal's prompt starts on a line of its own
  if (out.isTTY && last !== 10) out.write('\n')
  return 0
}
