// A chat's pictures go with its messages (uploads.ts removePictures, the plugin's `removed`): when
// they leave the log for good, by `workpad prune`, `destroy`, `chat prune` or a chat taken off its
// page with --drop-answers, the uuid-named pictures they name are removed, and only those. `archive`
// keeps them, and a picture kept under its content's name before is never removed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostRun } from '../../test/host-run.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendEvent } from '../../src/events.ts'
import { removable, storeUpload, uploadUrl } from './uploads.ts'
import { padsFolder } from '../../test/fixture.ts'


/** A 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
/** A name a picture was kept under before pictures had a uuid: its content's. */
const OLD = '0123456789abcdef.png'

/**
 * A project with pages `p` (chats `talk` and `other`) and `r` (chat `talk`), a message with a
 * picture of its own in each of those chats, the same picture sent twice in `talk` on `p` (two
 * files), and an old content-named picture named in `talk` on `p` and in `talk` on `r`.
 */
function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pictures-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pictures-home-'))
  const wp = path.join(dir, '.workpad')
  padsFolder(path.dirname(wp))
  fs.writeFileSync(path.join(wp, 'pads', 'p.md'), '# P\n\n:::chat{name=talk}\n:::\n\n:::chat{name=other}\n:::\n')
  fs.writeFileSync(path.join(wp, 'pads', 'r.md'), '# R\n\n:::chat{name=talk}\n:::\n')
  const assets = path.join(wp, 'assets', 'chat')
  const file = path.join(wp, 'events.ndjson')
  const say = (page: string, chat: string, ...names: string[]) => {
    appendEvent(file, {
      pad: page,
      type: 'chat:message',
      data: { chat, text: `look ${names.map(n => `![](/rg/x${uploadUrl(n)})`).join(' ')}` },
    })
    return names
  }
  const keep = () => storeUpload(wp, PNG, 'image/png').file
  const pTalk = say('p', 'talk', keep(), keep(), OLD)
  const pOther = say('p', 'other', keep())
  const rTalk = say('r', 'talk', keep(), OLD)
  fs.writeFileSync(path.join(assets, OLD), PNG)
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  const run = (args: string[], input?: string) => {
    const out = hostRun(args, dir, env, input)
    assert.equal(out.status, 0, `workpad ${args.join(' ')}: ${out.stderr}`)
    return out.stdout
  }
  const kept = () =>
    fs
      .readdirSync(assets)
      .filter(f => !f.startsWith('.'))
      .sort()
  const close = () => {
    // none of these commands starts the project's server; one that did is stopped
    try {
      process.kill(JSON.parse(fs.readFileSync(path.join(wp, 'server.json'), 'utf8')).pid)
    } catch {
      /* none started */
    }
    // the server may still write as it stops: retry while the folder fills again
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
  return { run, kept, close, pTalk, pOther, rTalk }
}

const without = (all: string[], gone: string[]) => all.filter(n => !gone.includes(n)).sort()

test('only a uuid-named picture is removable', () => {
  assert.equal(removable('3f9a2b1c-0d4e-4f5a-8b6c-7d8e9f0a1b2c.png'), true)
  assert.equal(removable(OLD), false)
  assert.equal(removable('../token'), false)
})

test("workpad chat prune removes that chat's pictures, and no other chat's", () => {
  const p = project()
  try {
    const before = p.kept()
    p.run(['chat', 'prune', 'p', 'talk'])
    // the two files of the same picture both go; the old one, named on r too, stays
    assert.deepEqual(p.kept(), without(before, p.pTalk.filter(removable)))
    assert.ok(p.kept().includes(OLD))
  } finally {
    p.close()
  }
})

test("workpad prune removes the pictures of the messages it removes, and only those", () => {
  const p = project()
  try {
    const before = p.kept()
    p.run(['prune', 'p', '--type', 'chat:message'])
    assert.deepEqual(p.kept(), without(before, [...p.pTalk, ...p.pOther].filter(removable)))
    // a type that names no picture removes none
    p.run(['prune', 'r', '--type', 'workpad:read'])
    assert.ok(p.kept().includes(p.rTalk[0]!))
  } finally {
    p.close()
  }
})

test("workpad destroy removes the page's pictures; workpad archive keeps them", () => {
  const p = project()
  try {
    const before = p.kept()
    p.run(['archive', 'r'])
    assert.deepEqual(p.kept(), before, 'an archived page keeps its pictures')
    p.run(['destroy', 'p'])
    assert.deepEqual(p.kept(), without(before, [...p.pTalk, ...p.pOther].filter(removable)))
    assert.ok(p.kept().includes(OLD), 'never one named by its content')
  } finally {
    p.close()
  }
})

test("a chat taken off its page with --drop-answers takes its pictures along", () => {
  const p = project()
  try {
    const before = p.kept()
    p.run(['set', 'p', '#chat:other', '--file', '-', '--drop-answers'], '\n')
    assert.deepEqual(p.kept(), without(before, p.pOther))
  } finally {
    p.close()
  }
})
