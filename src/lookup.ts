// A server's name looked up once per process. Node looks a name up again for every new connection,
// and a command that runs for long (a channel) makes one every few seconds: for a server reached by
// an mDNS name (`https://workpad.local`, a server in a container) each is a question to the
// machine's mDNS responder, which can take seconds to answer. So the name of a server the command
// line asks for (`serverName`, before its health check) keeps its addresses for as long as the
// process runs, and is looked up again only after a connection to it failed (refused, unreachable,
// timed out connecting): the server may have moved. Other names are looked up as Node does.
//
// Node's fetch takes its connections from undici's global dispatcher, which this replaces with one
// of the same kind that looks names up here (`connect.lookup`, given to net.connect and
// tls.connect: TLS still checks the certificate against the name). Node doesn't export that kind
// (undici's Agent); it is taken from the dispatcher Node made. The listens' http.get takes `lookup`
// itself.
import dns from 'node:dns'
import dc from 'node:diagnostics_channel'
import net from 'node:net'

interface Address {
  address: string
  family: number
}

/** What is known of a name: its addresses, once looked up; when it was asked for, and how long that took. */
interface Name {
  addresses: Promise<Address[]>
  started: number
  took: number | null
}

const names = new Map<string, Name>()

const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1')
let installed = false

/** fetch's connections, from now on, look names up here; a failed connection forgets its name. */
function install() {
  if (installed) return
  installed = true
  // reading the global loads Node's fetch, which makes the global dispatcher
  void Response
  const g = globalThis as Record<symbol, unknown>
  const Agent = (g[GLOBAL_DISPATCHER] as { constructor: new (options: object) => unknown } | undefined)?.constructor
  if (!Agent) return
  g[GLOBAL_DISPATCHER] = new Agent({ connect: { lookup } })
  dc.subscribe('undici:client:connectError', message =>
    forget((message as { connectParams: { hostname: string } }).connectParams.hostname),
  )
}

const bare = (host: string) => host.replace(/^\[|\]$/g, '')

/**
 * Look up the name of a server (a URL's hostname) and keep its addresses for the process: looked up
 * once, however many ask, until a connection to it fails. Resolves when its addresses are known;
 * rejects as dns.lookup does (no such name). An IP address resolves at once.
 */
export function serverName(host: string): Promise<void> {
  install()
  const name = bare(host)
  if (net.isIP(name)) return Promise.resolve()
  let known = names.get(name)
  if (!known) {
    const started = Date.now()
    const entry: Name = {
      started,
      took: null,
      addresses: new Promise((resolve, reject) =>
        // dns.lookup as it is when asked (a test stands in for it)
        dns.lookup(name, { all: true }, (err, addresses) => {
          entry.took = Date.now() - started
          if (err) {
            if (names.get(name) === entry) names.delete(name)
            reject(err)
          } else resolve(addresses)
        }),
      ),
    }
    names.set(name, (known = entry))
  }
  return known.addresses.then(() => {})
}

/** Look `host` up again at its next connection: one to it failed. */
export function forget(host: string) {
  names.delete(bare(host))
}

/**
 * How the lookup of a server's name went: still going (`took` null) since `started`, or done in
 * `took` ms. Null for a name not looked up here, or forgotten.
 */
export function lookupOf(host: string): { started: number; took: number | null } | null {
  const known = names.get(bare(host))
  return known ? { started: known.started, took: known.took } : null
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | Address[], family?: number) => void

/**
 * A lookup for net.connect, tls.connect and http.get: a server's name from what serverName looked
 * up, any other as dns.lookup does it.
 */
export function lookup(host: string, options: dns.LookupOptions, callback: LookupCallback): void {
  const known = names.get(bare(host))
  if (!known) return void dns.lookup(host, options, callback as never)
  known.addresses.then(
    all => {
      const fit = options.family ? all.filter(a => a.family === options.family) : all
      if (!fit.length) return void dns.lookup(host, options, callback as never)
      if (options.all) callback(null, fit)
      else callback(null, fit[0]!.address, fit[0]!.family)
    },
    err => callback(err, []),
  )
}
