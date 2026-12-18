/**
 * Looks a server's name up once per process, so a slow mDNS name is not asked again per connection.
 *
 * A server's name looked up once per process. Node looks a name up again for every new connection,
 * and a command that runs for long (a channel) makes one every few seconds: for a server reached by
 * an mDNS name (`https://workpad.local`, a server in a container) each is a question to the
 * machine's mDNS responder, which can take seconds to answer. So the name of a server the command
 * line asks for (`serverName`, before its health check) keeps its addresses for as long as the
 * process runs, and is looked up again only after a connection to it failed (refused, unreachable,
 * timed out connecting): the server may have moved. Other names are looked up as Node does.
 *
 * Node's fetch takes its connections from undici's global dispatcher, which this replaces with one
 * of the same kind that looks names up here (`connect.lookup`, given to net.connect and
 * tls.connect: TLS still checks the certificate against the name). Node doesn't export that kind
 * (undici's Agent); it is taken from the dispatcher Node made. Node 26 keeps that Agent under
 * `undici.globalDispatcher.2` and, under `.1`, a wrapper of it for older undici code, whose
 * constructor takes a dispatcher, not options: there the new Agent goes under `.2` and a new
 * wrapper of it under `.1`, as undici's own setGlobalDispatcher does. The listens' http.get takes
 * `lookup` itself.
 */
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
const GLOBAL_DISPATCHER_2 = Symbol.for('undici.globalDispatcher.2')
let installed = false

type Made = new (arg: object) => object

/**
 * Put a dispatcher that connects with `connect` in place of the one fetch uses, in `g` (globalThis):
 * under `.2` and a wrapper of it under `.1` where there is a `.2` (Node 26), else under `.1`.
 * False when there is none to take the kind from.
 */
export function replaceDispatcher(g: Record<symbol, unknown>, connect: object): boolean {
  const kind = (key: symbol) => (g[key] as { constructor: Made } | undefined)?.constructor
  const Agent = kind(GLOBAL_DISPATCHER_2)
  if (Agent) {
    const agent = new Agent({ connect })
    const Wrapper = kind(GLOBAL_DISPATCHER)
    g[GLOBAL_DISPATCHER_2] = agent
    if (Wrapper) g[GLOBAL_DISPATCHER] = new Wrapper(agent)
    return true
  }
  const Old = kind(GLOBAL_DISPATCHER)
  if (!Old) return false
  g[GLOBAL_DISPATCHER] = new Old({ connect })
  return true
}

/** fetch's connections, from now on, look names up here; a failed connection forgets its name. */
function install() {
  if (installed) return
  installed = true
  // reading the global loads Node's fetch, which makes the global dispatcher
  void Response
  // a Node whose dispatcher can't be replaced looks names up as it does: slower, but it connects
  try {
    if (!replaceDispatcher(globalThis as Record<symbol, unknown>, { lookup })) return
  } catch {
    return
  }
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
