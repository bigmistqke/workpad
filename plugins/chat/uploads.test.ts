// Pictures kept for a chat (uploads.ts): which are taken, how large, each under a uuid of its own;
// the routes that keep and serve them; and the paths an agent is handed.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { project as projectAt } from '../../src/config.ts'
import { createServer } from '../../src/server.ts'
import type { WpEvent } from '../../src/define.ts'
import {
  MAX_UPLOAD,
  MAX_UPLOADS_TOTAL,
  imagePaths,
  keepLocalImages,
  sniff,
  storeUpload,
  uploadedFile,
  withImagePaths,
  UploadError,
} from './uploads.ts'

/** A 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46])
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 ')])

const tmp = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('the types a chat takes are known by their bytes', () => {
  assert.equal(sniff(PNG), 'image/png')
  assert.equal(sniff(JPEG), 'image/jpeg')
  assert.equal(sniff(GIF), 'image/gif')
  assert.equal(sniff(WEBP), 'image/webp')
  assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
  assert.equal(sniff(Buffer.from('RIFF\0\0\0\0WAVE')), null)
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/
const kept = (wp: string) => fs.readdirSync(path.join(wp, 'assets', 'chat')).filter(f => !f.startsWith('.'))

test("a picture is kept under a uuid in the chat's assets: the same picture twice is two files", () => {
  const wp = tmp('wp-uploads-')
  const a = storeUpload(wp, PNG, 'image/png')
  assert.match(a.file, UUID)
  assert.equal(a.path, path.join(wp, 'assets', 'chat', a.file))
  assert.equal(a.url, `/api/chat/upload?file=${a.file}`)
  assert.deepEqual(fs.readFileSync(a.path), PNG)
  assert.match(fs.readFileSync(path.join(wp, 'assets', 'chat', '.gitignore'), 'utf8'), /^\*$/m)
  const again = storeUpload(wp, Buffer.from(PNG), 'image/png')
  assert.match(again.file, UUID)
  assert.notEqual(again.file, a.file)
  assert.deepEqual(fs.readFileSync(again.path), PNG)
  assert.deepEqual(kept(wp).sort(), [a.file, again.file].sort())
  // another picture, another name; each under its own extension
  assert.match(storeUpload(wp, JPEG, 'image/jpeg').file, /\.jpg$/)
  assert.match(storeUpload(wp, GIF).file, /\.gif$/)
  assert.match(storeUpload(wp, WEBP).file, /\.webp$/)
  assert.equal(uploadedFile(wp, a.file), a.path)
  // only a name it gave: never a path out of the folder
  assert.equal(uploadedFile(wp, '../token'), null)
  assert.equal(uploadedFile(wp, '0000000000000000.png'), null)
})

test('a picture of another type, mislabelled, empty or too large is refused', () => {
  const wp = tmp('wp-uploads-')
  const refused = (fn: () => unknown, status: number, message: RegExp) =>
    assert.throws(fn, (err: unknown) => err instanceof UploadError && err.status === status && message.test(err.message))
  refused(() => storeUpload(wp, Buffer.from('<svg/>'), 'image/svg+xml'), 415, /png, jpeg, gif or webp.*not image\/svg\+xml/)
  refused(() => storeUpload(wp, Buffer.from('hello'), 'text/plain'), 415, /not text\/plain/)
  refused(() => storeUpload(wp, Buffer.from('hello'), 'image/png'), 415, /these bytes are none/)
  refused(() => storeUpload(wp, JPEG, 'image/png'), 415, /sent as image\/png, but the bytes are image\/jpeg/)
  refused(() => storeUpload(wp, Buffer.alloc(0), 'image/png'), 400, /empty/)
  const huge = Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD)])
  refused(() => storeUpload(wp, huge, 'image/png'), 413, /larger than 20 MB/)
  assert.equal(fs.existsSync(path.join(wp, 'assets', 'chat')), false, 'nothing kept')
})

test("an agent is handed a message's pictures with their paths on disk; the text stays as written", () => {
  const wp = tmp('wp-uploads-')
  const a = storeUpload(wp, PNG)
  const b = storeUpload(wp, JPEG)
  const text = `look ![](/rg/develop${a.url}) and ![x](${b.url})\n\n![](${a.url}) again, ![](https://example.com/c.png)`
  assert.deepEqual(imagePaths(text, wp), [a.path, b.path])
  const e = { id: '1', page: 'p', type: 'chat:message', ts: '', data: { chat: 'page', text } } as unknown as WpEvent
  const handed = withImagePaths(e, wp)
  assert.equal(handed.data.text, `${text}\n\nimages: ${a.path}, ${b.path}`)
  assert.equal(e.data.text, text, 'the event itself unchanged')
  // none kept: the event as it is
  const plain = { ...e, data: { chat: 'page', text: 'no pictures ![](x.png)' } } as WpEvent
  assert.equal(withImagePaths(plain, wp), plain)
})

test("an agent's message keeps the pictures it names on disk, and leaves the rest as written", () => {
  const wp = tmp('wp-uploads-')
  const cwd = tmp('wp-cwd-')
  fs.mkdirSync(path.join(cwd, 'shots'))
  fs.writeFileSync(path.join(cwd, 'shots', 'a b.png'), PNG)
  fs.writeFileSync(path.join(cwd, 'b.jpg'), JPEG)
  fs.writeFileSync(path.join(cwd, 'c.svg'), '<svg/>')
  const text = [
    '![a](<shots/a b.png>)',
    `![b](${path.join(cwd, 'b.jpg')} "the title")`,
    '![c](c.svg)',
    '![d](missing.png)',
    '![e](https://example.com/e.png)',
    '![f](/api/chat/upload?file=0123456789abcdef.png)',
  ].join('\n')
  const out = keepLocalImages(text, { cwd, wp, base: '/rg/x' }).split('\n')
  const [a, b] = kept(wp).sort((x, y) => (x.endsWith('.png') ? -1 : y.endsWith('.png') ? 1 : 0))
  assert.match(a!, UUID)
  assert.deepEqual(fs.readFileSync(path.join(wp, 'assets', 'chat', b!)), JPEG)
  assert.deepEqual(out, [
    `![a](/rg/x/api/chat/upload?file=${a})`,
    `![b](/rg/x/api/chat/upload?file=${b} "the title")`,
    '![c](c.svg)',
    '![d](missing.png)',
    '![e](https://example.com/e.png)',
    '![f](/api/chat/upload?file=0123456789abcdef.png)',
  ])
  fs.writeFileSync(path.join(cwd, 'big.png'), Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD)]))
  assert.throws(() => keepLocalImages('![](big.png)', { cwd, wp, base: '' }), /big\.png: the picture is larger than 20 MB/)
})

test("a project's chat pictures take MAX_UPLOADS_TOTAL at most: one that would pass it is refused, with why", () => {
  const wp = tmp('wp-uploads-cap-')
  const dir = path.join(wp, 'assets', 'chat')
  fs.mkdirSync(dir, { recursive: true })
  // pictures kept before, all but a few bytes of the room (a sparse file: no disk taken)
  const filler = path.join(dir, '0123456789abcdef.png')
  fs.writeFileSync(filler, '')
  fs.truncateSync(filler, MAX_UPLOADS_TOTAL - PNG.length)
  const fits = storeUpload(wp, PNG, 'image/png')
  assert.ok(fs.existsSync(fits.path), 'one that fills it exactly is kept')
  assert.throws(
    () => storeUpload(wp, PNG, 'image/png'),
    (err: UploadError) => err.status === 413 && /at their limit of 256 MB/.test(err.message),
  )
  assert.equal(kept(wp).length, 2, 'nothing more kept')
  // an agent's picture on disk is refused the same way, saying which
  const cwd = tmp('wp-uploads-cap-cwd-')
  fs.writeFileSync(path.join(cwd, 'shot.png'), PNG)
  assert.throws(() => keepLocalImages('![](shot.png)', { cwd, wp, base: '' }), /shot\.png: the chat's pictures .* at their limit/)
  // room made (a chat's pictures removed): taken again
  fs.rmSync(fits.path)
  assert.ok(storeUpload(wp, PNG, 'image/png').file)
})

test('the chat plugin keeps a picture without the project token, as a chat message, and serves it to anyone', async () => {
  const dir = tmp('wp-upload-server-')
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.workpad', 'pages', 'q.md'), '# Q\n')
  // a picture named by its content, from before each had a uuid, kept in the chat's assets
  fs.mkdirSync(path.join(dir, '.workpad', 'assets', 'chat'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.workpad', 'assets', 'chat', '0123456789abcdef.png'), PNG)
  const project = projectAt(dir)!
  const server = createServer(project)
  const http_ = http.createServer((req, res) => void server.handle(req, res))
  await new Promise<void>(r => http_.listen(0, '127.0.0.1', r))
  after(() => {
    server.close()
    http_.closeAllConnections()
    http_.close()
  })
  const base = `http://127.0.0.1:${(http_.address() as AddressInfo).port}`
  const upload = (body: Buffer, type: string) =>
    fetch(`${base}/api/chat/upload`, { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(body) })

  const res = await upload(PNG, 'image/png')
  assert.equal(res.status, 200)
  const out = (await res.json()) as { file: string; path: string; url: string }
  assert.equal(out.path, path.join(dir, '.workpad', 'assets', 'chat', out.file))
  assert.equal(out.url, `/api/chat/upload?file=${out.file}`)

  // from a page of another site: refused before it is read (the core, src/plugins.ts)
  const theirs = await fetch(`${base}/api/chat/upload`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', origin: 'https://example.com' },
    body: new Uint8Array(PNG),
  })
  assert.equal(theirs.status, 403)

  const refused = await upload(Buffer.from('<svg/>'), 'image/svg+xml')
  assert.equal(refused.status, 415)
  assert.match(((await refused.json()) as { error: string }).error, /png, jpeg, gif or webp/)

  const huge = await upload(Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD)]), 'image/png')
  assert.equal(huge.status, 413)
  assert.match(((await huge.json()) as { error: string }).error, /larger than 20 MB/)

  const got = await fetch(base + out.url)
  assert.equal(got.status, 200)
  assert.equal(got.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG)
  assert.equal((await fetch(`${base}/api/chat/upload?file=../token`)).status, 404)
  const old = await fetch(`${base}/api/chat/upload?file=0123456789abcdef.png`)
  assert.equal(old.status, 200)
  assert.deepEqual(Buffer.from(await old.arrayBuffer()), PNG)

  // the project's pictures at their limit: refused (413), saying so, and nothing kept
  const filler = path.join(dir, '.workpad', 'assets', 'chat', 'fedcba9876543210.png')
  fs.writeFileSync(filler, '')
  fs.truncateSync(filler, MAX_UPLOADS_TOTAL)
  const before = fs.readdirSync(path.join(dir, '.workpad', 'assets', 'chat')).length
  const full = await upload(PNG, 'image/png')
  assert.equal(full.status, 413)
  assert.match(((await full.json()) as { error: string }).error, /chat's pictures in this project are at their limit of 256 MB/)
  assert.equal(fs.readdirSync(path.join(dir, '.workpad', 'assets', 'chat')).length, before)
})
