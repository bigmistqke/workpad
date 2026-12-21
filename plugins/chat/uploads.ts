/**
 * Keeps the pictures a reader pastes or drops into a chat, or an agent names in a message.
 *
 * Images in a chat: a picture the reader pastes or drops into a chat's box, or one an agent names
 * in its message, is kept in the chat's folder for its files, `.workpad/assets/chat/` (the core's
 * `assetsDir`), under a name of its own, a uuid: each paste or drop is its own file, the same
 * picture twice two files, so a picture belongs to the one message that names it. The message
 * names it as a markdown image: `![](<its URL>)`. The chat plugin serves them at that URL (`GET
 * /api/chat/upload?file=<name>`), whatever the config's `files` shows of the project. An agent is
 * handed the file's path on disk with the message (`withImagePaths`), so it can read the picture.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { WpEvent } from '../../src/define.ts'
import { assetsDir, assetsPath } from '../../src/assets.ts'

/** The pictures a chat takes, by content type: the extension each is kept under. */
export const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** The largest picture a chat takes: 20 MB. */
export const MAX_UPLOAD = 20 * 1024 * 1024

/**
 * The most the chat's pictures of a project take together, in its folder for them: 256 MB. A picture
 * that would pass it is refused, so no process of the machine fills the disk through the chat.
 */
export const MAX_UPLOADS_TOTAL = 256 * 1024 * 1024

/** An upload refused: why, and the HTTP status that says so. */
export class UploadError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** The content type the bytes are, by how each format starts; null for none a chat takes. */
export function sniff(bytes: Uint8Array): string | null {
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  // RIFF, its size, then WEBP
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

/** The folder the pictures are kept in, the chat's in `.workpad/assets/` (the path; nothing made). */
export const uploadsDir = (wp: string) => assetsPath(wp, 'chat')

/**
 * A kept picture's name, and its extension: a uuid; or, kept before pictures had one, the start of
 * its content's sha256.
 */
const NAME_SOURCE = '(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16})\\.(?:png|jpg|gif|webp)'
const NAME = new RegExp(`^${NAME_SOURCE}$`)

/** The address of a kept picture under the project's server (a page puts its base before it). */
export const uploadUrl = (name: string) => `/api/chat/upload?file=${name}`

/** A kept picture named in a message, under any base: its name is the match's first group. */
const UPLOAD_REF = new RegExp(`/api/chat/upload\\?file=(${NAME_SOURCE})`, 'g')

/** What `storeUpload` kept: the picture's name, its path on disk, and its address (`uploadUrl`). */
export interface Upload {
  file: string
  path: string
  url: string
}

/** How many bytes the pictures kept in `dir` take together (its other files not counted): 0 while there is no such folder. */
function keptBytes(dir: string): number {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const e of entries)
    if (e.isFile() && NAME.test(e.name)) total += fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false })?.size ?? 0
  return total
}

/**
 * Keep a picture: refused unless it is one of IMAGE_TYPES (by its bytes; `declared`, the type it
 * was sent as, must say the same), not empty, at most MAX_UPLOAD, and with room for it under
 * MAX_UPLOADS_TOTAL. Named by a new uuid, so the same picture again is another file.
 */
export function storeUpload(wp: string, bytes: Uint8Array, declared?: string | null): Upload {
  const kinds = 'a png, jpeg, gif or webp picture'
  if (declared != null && !(declared in IMAGE_TYPES))
    throw new UploadError(`a chat takes ${kinds}, not ${declared || 'something without a type'}`, 415)
  if (!bytes.length) throw new UploadError('the picture is empty', 400)
  if (bytes.length > MAX_UPLOAD)
    throw new UploadError(`the picture is larger than ${MAX_UPLOAD / 1024 / 1024} MB`, 413)
  const type = sniff(bytes)
  if (!type) throw new UploadError(`a chat takes ${kinds}: these bytes are none`, 415)
  if (declared != null && declared !== type) throw new UploadError(`sent as ${declared}, but the bytes are ${type}`, 415)
  if (keptBytes(uploadsDir(wp)) + bytes.length > MAX_UPLOADS_TOTAL)
    throw new UploadError(
      `the chat's pictures in this project are at their limit of ${MAX_UPLOADS_TOTAL / 1024 / 1024} MB: remove chats with pictures (\`workpad chat prune\`) to make room`,
      413,
    )
  const file = `${crypto.randomUUID()}.${IMAGE_TYPES[type]}`
  // made with a .gitignore: kept with the log, which git leaves out too, as the messages naming them are in it
  const to = path.join(assetsDir(wp, 'chat'), file)
  // whole or not at all: a reader never gets half a picture
  const tmp = `${to}.${process.pid}.tmp`
  fs.writeFileSync(tmp, bytes)
  fs.renameSync(tmp, to)
  return { file, path: to, url: uploadUrl(file) }
}

/** A kept picture's path on disk by its name, or null: no such name, or not there. */
export function uploadedFile(wp: string, name: unknown): string | null {
  if (typeof name !== 'string' || !NAME.test(name)) return null
  const file = path.join(uploadsDir(wp), name)
  return fs.existsSync(file) ? file : null
}

/**
 * Whether a kept picture goes with the message that names it: one named by a uuid belongs to that
 * message alone. One kept before pictures had a uuid is named by its content, and may be named by
 * messages in other chats too: never removed (an open question on the page design/chat-images).
 */
export function removable(name: string): boolean {
  return UUID_NAME.test(name)
}
const UUID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|gif|webp)$/

/**
 * Messages gone from the log for good (`workpad prune`, `destroy`, `workpad chat prune`): the
 * pictures they name go with them, those `removable` says, from `dir()`, the chat's folder for its
 * files. No other message is asked: a picture is its message's. Returns the names removed.
 */
export function removePictures(events: WpEvent[], dir: () => string): string[] {
  const names = new Set<string>()
  for (const e of events) {
    const text = e.data?.text
    if (e.type !== 'chat:message' || typeof text !== 'string') continue
    for (const m of text.matchAll(UPLOAD_REF)) if (removable(m[1]!)) names.add(m[1]!)
  }
  if (!names.size) return []
  const folder = dir()
  for (const name of names) fs.rmSync(path.join(folder, name), { force: true })
  return [...names]
}

/**
 * The body of an upload request, refused once it is larger than MAX_UPLOAD. What is beyond that is
 * read and dropped, so the browser hears why rather than a broken connection.
 */
export async function readUpload(req: Request): Promise<Uint8Array> {
  const tooLarge = () => new UploadError(`the picture is larger than ${MAX_UPLOAD / 1024 / 1024} MB`, 413)
  const declared = Number(req.headers.get('content-length'))
  const chunks: Uint8Array[] = []
  let size = 0
  if (req.body)
    for await (const c of req.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.length
      if (size <= MAX_UPLOAD && !(declared > MAX_UPLOAD)) chunks.push(c)
    }
  if (size > MAX_UPLOAD || declared > MAX_UPLOAD) throw tooLarge()
  return Buffer.concat(chunks)
}

/** The paths on disk of the kept pictures `text` names, each once, those that are there. */
export function imagePaths(text: string, wp: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(UPLOAD_REF)) {
    const file = uploadedFile(wp, m[1])
    if (file) found.add(file)
  }
  return [...found]
}

/**
 * An event as an agent is handed it: a message that names kept pictures says where each is on
 * disk, in a line after its text (`images: /…/.workpad/assets/chat/3f9a….png, …`), so the agent can
 * read them. The log keeps the text as written.
 */
export function withImagePaths(e: WpEvent, wp: string): WpEvent {
  const text = e.data?.text
  if (typeof text !== 'string' || !text.includes('/api/chat/upload?file=')) return e
  const paths = imagePaths(text, wp)
  if (!paths.length) return e
  return { ...e, data: { ...e.data, text: `${text}\n\nimages: ${paths.join(', ')}` } }
}

/** A markdown image: its alt text, where it points (`<…>` or bare), and a title after it. */
const IMAGE = /!\[([^\]]*)\]\(\s*(<[^>\n]*>|[^\s)]+)(\s+"[^"\n]*")?\s*\)/g

/**
 * An agent's message with the pictures it names on disk kept: `![](shot.png)`, relative to `cwd`,
 * or `![](/abs/shot.png)`, becomes `![](<base>/api/chat/upload?file=…)`, so it shows wherever the
 * page is read, and stays when the file goes. One that is no file here, or no picture a chat takes,
 * stays as written (a page's own pictures beside it still show). A picture larger than MAX_UPLOAD
 * throws.
 */
export function keepLocalImages(text: string, { cwd, wp, base }: { cwd: string; wp: string; base: string }): string {
  return text.replace(IMAGE, (whole, alt: string, target: string, title = '') => {
    const ref = target.startsWith('<') ? target.slice(1, -1) : target
    // a URL, an anchor, or a picture kept already
    if (!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || /^[#?]/.test(ref) || ref.includes('/api/chat/upload?')) return whole
    let decoded = ref
    try {
      decoded = decodeURIComponent(ref)
    } catch {
      /* as written */
    }
    const file = path.resolve(cwd, decoded)
    let bytes: Buffer
    try {
      if (!fs.statSync(file).isFile()) return whole
      bytes = fs.readFileSync(file)
    } catch {
      return whole
    }
    if (!sniff(bytes)) return whole
    try {
      return `![${alt}](${base}${storeUpload(wp, bytes).url}${title})`
    } catch (err) {
      throw new Error(`${path.relative(cwd, file) || file}: ${(err as Error).message}`)
    }
  })
}
