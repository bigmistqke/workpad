// Images in a chat: a picture the reader pastes or drops into a chat's box, or one an agent names
// in its message, is kept in the project's `.workpad/uploads/`, named by its content (the same
// picture twice is one file), and the message names it as a markdown image: `![](<its URL>)`. The
// chat plugin serves them at that URL (`GET /api/chat/upload?file=<name>`), whatever the config's
// `files` shows of the project. An agent is handed the file's path on disk with the message
// (`withImagePaths`), so it can read the picture.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { WpEvent } from '../../src/define.ts'

/** The pictures a chat takes, by content type: the extension each is kept under. */
export const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** The largest picture a chat takes: 20 MB. */
export const MAX_UPLOAD = 20 * 1024 * 1024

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

/** The folder the pictures are kept in, in the project's `.workpad/`. */
export const uploadsDir = (wp: string) => path.join(wp, 'uploads')

/** A kept picture's name: the start of its content's sha256, and its extension. */
const NAME = /^[0-9a-f]{16}\.(?:png|jpg|gif|webp)$/

/** The address of a kept picture under the project's server (a page puts its base before it). */
export const uploadUrl = (name: string) => `/api/chat/upload?file=${name}`

/** A kept picture named in a message, under any base: its name is the match's first group. */
const UPLOAD_REF = /\/api\/chat\/upload\?file=([0-9a-f]{16}\.(?:png|jpg|gif|webp))/g

/** What `storeUpload` kept: the picture's name, its path on disk, and its address (`uploadUrl`). */
export interface Upload {
  file: string
  path: string
  url: string
}

/**
 * Keep a picture: refused unless it is one of IMAGE_TYPES (by its bytes; `declared`, the type it
 * was sent as, must say the same), not empty and at most MAX_UPLOAD. Named by its content, so the
 * same picture again is the file there already.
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
  const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  const file = `${hash}.${IMAGE_TYPES[type]}`
  const dir = uploadsDir(wp)
  const to = path.join(dir, file)
  if (!fs.existsSync(to)) {
    fs.mkdirSync(dir, { recursive: true })
    // kept with the log, which git leaves out too: the messages naming them are in it
    const ignore = path.join(dir, '.gitignore')
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# pictures pasted into chats, kept with the log; not for git\n*\n')
    // whole or not at all: a reader never gets half a picture
    const tmp = `${to}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, bytes)
    fs.renameSync(tmp, to)
  }
  return { file, path: to, url: uploadUrl(file) }
}

/** A kept picture's path on disk by its name, or null: no such name, or not there. */
export function uploadedFile(wp: string, name: unknown): string | null {
  if (typeof name !== 'string' || !NAME.test(name)) return null
  const file = path.join(uploadsDir(wp), name)
  return fs.existsSync(file) ? file : null
}

/** The body of an upload request, refused once it is larger than MAX_UPLOAD. */
export function readUpload(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooLarge = () => {
      // the rest is read and dropped, so the browser hears why rather than a broken connection
      req.removeAllListeners('data')
      req.resume()
      reject(new UploadError(`the picture is larger than ${MAX_UPLOAD / 1024 / 1024} MB`, 413))
    }
    if (Number(req.headers['content-length']) > MAX_UPLOAD) return tooLarge()
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_UPLOAD) tooLarge()
      else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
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
 * disk, in a line after its text (`images: /…/.workpad/uploads/3f9a….png, …`), so the agent can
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
