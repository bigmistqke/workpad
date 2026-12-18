/**
 * Serves the HTML documents a block shows in a frame, each at its own address with a sandbox policy.
 *
 * HTML documents a block shows in a frame, each at an address of its own (BaseContext.sandboxUrl):
 * a sketch (plugins/iframe). Served at `<base>/_/sandbox/<hash>.html` with a sandbox in their own
 * Content-Security-Policy, so their scripts run without any origin: they reach nothing of the page
 * (its document, its cookies, the project's token) nor of another project, also when opened on their
 * own, outside the frame. A frame's `srcdoc` would take on the page's own policy, which runs no
 * inline script (src/document.ts), so a sketch's scripts would not run there.
 *
 * Kept in memory by the hash of their content, as the pages render them: the last KEPT of them, so
 * a page open long ago shows them again once it renders again (a reload). A build writes them as
 * files beside its pages instead (src/build.ts).
 */
import crypto from 'node:crypto'

/** What a document served here may do: scripts, popups and forms, never an origin (no allow-same-origin). */
export const SANDBOX = 'allow-scripts allow-popups allow-forms'

/** Its header: the sandbox, and nothing else of the pages' policy (its scripts are its own, inline too). */
export const SANDBOX_POLICY = `sandbox ${SANDBOX}`

const KEPT = 1000
const kept = new Map<string, string>()

/** The id a document is kept and served under: the hash of its content. */
export const documentId = (doc: string): string => crypto.createHash('sha256').update(doc).digest('hex').slice(0, 32)

/** Keep `doc` to serve; its id. Kept again, it is the newest. */
export function keepDocument(doc: string): string {
  const id = documentId(doc)
  kept.delete(id)
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value!)
  kept.set(id, doc)
  return id
}

/** The document kept under `id`, or undefined. */
export const keptDocument = (id: string): string | undefined => kept.get(id)

/** The path a kept document is served at, under the project's base. */
export const SANDBOX_PATH = /^\/_\/sandbox\/([0-9a-f]{32})\.html$/

// a doctype, and comments before it: what has to stay first (else the document is in quirks mode)
const PROLOGUE = /^\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\b[^>]*>)?/i

/**
 * `doc` with its relative addresses resolving from `href` (the page's folder), as they did in the
 * page: a `<base>` before anything but its doctype. The parser puts it in the head, also before a
 * document's own `<html>`.
 */
export function withBase(doc: string, href: string): string {
  const at = PROLOGUE.exec(doc)![0].length
  const quoted = href.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return `${doc.slice(0, at)}<base href="${quoted}">${doc.slice(at)}`
}

/** The folder of page `id` as a path of its URL (`design/x` → `design/`), each part encoded. */
export function pageFolder(id: string): string {
  const at = id.lastIndexOf('/')
  return at < 0 ? '' : id.slice(0, at + 1).split('/').map(encodeURIComponent).join('/')
}

/**
 * The address the server serves a document of page `page` at, under `base`: kept, its relative
 * addresses resolving from the page's folder.
 */
export const serveSandboxed = (doc: string, page: string, base = ''): string =>
  `${base}/_/sandbox/${keepDocument(withBase(doc, `${base}/${pageFolder(page)}`))}.html`
