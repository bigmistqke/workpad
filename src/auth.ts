/**
 * The project's token: what a browser or command needs for anything that runs code.
 *
 * The project's token: what a browser or command needs for anything that runs code, such as an
 * plugin that starts a process. Pages and events don't need it.
 *
 *   /_/auth?token=…&to=/page   sets the token as a cookie in this browser, then goes to `to`
 *
 * The token is made on first use and kept in `.workpad/token`, readable by its owner only. The
 * command line sends it as a header; a browser gets it once through the link above (a command
 * prints it). The cookie is HttpOnly and SameSite=Lax, and a request from another site is refused
 * even with it, so a website open in the same browser can't use it. One kind is let through: opening
 * a page as the tab's document, as a link from another app or a reload of such a tab does. Then the
 * page shows what needs the token (the terminal drawer) to the reader alone: the site that sent them
 * there can't read it, and the page's own requests come from its own origin.
 *
 * The cookie is Lax, not Strict, for that same case: a browser sends no Strict cookie on a
 * navigation from outside, and a reload of that tab doesn't either, so such a tab never had the
 * drawer until a link inside the page was followed.
 *
 * What a page writes without the token (an answer, a chat message: POST /api/wp/events) is refused
 * when another site sends it (crossSite): any tab of the browser could, since a form or a no-cors
 * fetch needs no CORS. And a server answers only the names it is known by (ownHost), so a site
 * whose name points at 127.0.0.1 doesn't become its origin.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

/** The name the cookie had before it was told apart per project: still accepted, no longer set. */
const LEGACY_COOKIE = 'wp-token'

/**
 * The project's cookie: named from its token, since a browser keeps one jar for every port of a host
 * (`localhost`), so servers that set the same name overwrite each other's token (a branch's server
 * signed out each time its shared one was visited). Another project has another name.
 */
export const cookieName = (token: string): string =>
  `wp-token-${crypto.createHash('sha256').update(token).digest('hex').slice(0, 8)}`

/** The project's token, made on first use. */
export function projectToken(wp: string): string {
  const file = path.join(wp, 'token')
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {}
  const token = crypto.randomBytes(24).toString('base64url')
  fs.writeFileSync(file, token + '\n', { mode: 0o600 })
  return token
}

/**
 * From a page of this server, or from no page at all (the command line)? A page's Origin is its
 * own when it names the host the request was sent to (the Host header): a page of another server
 * on this machine, at another port, is another origin, as the browser counts them. `origins`: the
 * others a page may be at, as the machine config names them (a server in a container, reached at
 * an address of its own: `https://workpad.local`).
 */
export const sameSite = (req: IncomingMessage, origins: readonly string[] = []): boolean => {
  const origin = req.headers.origin
  if (!origin || origins.includes(origin)) return true
  const host = req.headers.host?.toLowerCase()
  return !!host && (origin === `http://${host}` || origin === `https://${host}`)
}

/**
 * Sent by a page of another site, or of another origin of this machine? For a request that changes
 * something without the token (an event the page appends): its Origin isn't this server's, or the
 * browser says it comes from elsewhere (Sec-Fetch-Site). A browser sends Origin with every POST; the
 * command line sends neither header.
 */
export const crossSite = (req: IncomingMessage, origins: readonly string[] = []): boolean => {
  if (!sameSite(req, origins)) return true
  const site = req.headers['sec-fetch-site']
  return !!site && site !== 'same-origin' && site !== 'none'
}

/** The names a server on this machine is always reached at. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Was the request sent to a name this server is known by: localhost, the address it came in at,
 * or the host of one of `origins` (the machine config's, and where it says the server is reached)?
 * A site whose name was made to point at 127.0.0.1 (DNS rebinding) sends its own name, and is
 * refused: its pages would otherwise be this server's origin. A request without a Host (HTTP/1.0)
 * is no browser's.
 */
export function ownHost(req: IncomingMessage, origins: readonly string[] = []): boolean {
  const host = req.headers.host
  if (!host) return true
  let name: string
  try {
    name = new URL(`http://${host}`).hostname
  } catch {
    return false
  }
  if (LOOPBACK.has(name)) return true
  // an address is never rebound: the one the request came in at (a server listening on the network)
  const at = req.socket?.localAddress?.replace(/^::ffff:/, '')
  if (at && (name === at || name === `[${at}]`)) return true
  return origins.some(o => {
    try {
      return new URL(o).hostname === name
    } catch {
      return false
    }
  })
}

/**
 * `base`: the path the project is served under (see ServerOptions), which its cookie is kept to.
 * `origins`: the other origins its pages may be at (see sameSite), asked for each request.
 */
export function createAuth(wp: string, base = '', origins: () => readonly string[] = () => []) {
  const token = projectToken(wp)
  const COOKIE = cookieName(token)
  const same = (a: unknown, b: string): boolean =>
    typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const cookies = (req: IncomingMessage): Record<string, string | undefined> =>
    Object.fromEntries(
      (req.headers.cookie ?? '')
        .split(';')
        .map(c => c.trim().split('='))
        .filter(([k]) => k),
    )

  /** Has this request the token, from this origin? No request (a page being built) has none. */
  function authorized(req: IncomingMessage | null): boolean {
    if (!req) return false
    const jar = cookies(req)
    const has = same(jar[COOKIE], token) || same(jar[LEGACY_COOKIE], token) || same(req.headers['x-workpad-token'], token)
    if (!has) return false
    if (!sameSite(req, origins())) return false
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none' && !opensPage(req)) return false
    return true
  }

  /** Opening a page as the tab's document: no frame, no fetch, and not an API route. */
  const opensPage = (req: IncomingMessage) =>
    req.method === 'GET' &&
    req.headers['sec-fetch-mode'] === 'navigate' &&
    req.headers['sec-fetch-dest'] === 'document' &&
    !(req.url ?? '').startsWith('/api/')

  /**
   * Did this request come over https? Directly (TLS on its socket), or through what serves it at
   * https: a proxy saying so, or its host one of the https origins the machine config names
   * (`https://workpad.local`). Then the cookie is Secure, never sent over plain http; over http on
   * localhost it is not, as a browser would not keep a Secure cookie that came over http.
   */
  const overHttps = (req: IncomingMessage) =>
    !!(req.socket as { encrypted?: boolean } | undefined)?.encrypted ||
    String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https' ||
    (!!req.headers.host && origins().includes(`https://${req.headers.host}`))

  /** The /_/auth route; false for any other path. */
  function handle(req: IncomingMessage, res: ServerResponse, p: string, q: Record<string, unknown>): boolean {
    if (p !== '/_/auth') return false
    if (!same(q.token, token)) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('wrong token')
      return true
    }
    const to = typeof q.to === 'string' && q.to.startsWith('/') && !q.to.startsWith('//') ? q.to : '/'
    res.writeHead(302, {
      // under a server of the root, each project's token is sent only to its own path; Secure over https
      'set-cookie': `${COOKIE}=${token}; Path=${base || '/'}; HttpOnly; SameSite=Lax; Max-Age=31536000${overHttps(req) ? '; Secure' : ''}`,
      location: base + to,
    })
    res.end()
    return true
  }

  return { authorized, handle, token }
}
