// `workpad mv`: a page moves to another id with everything said on it. Its file moves and the log
// says so in one event; what was answered, commented and chatted on it shows on the new page, the
// old address redirects (an open tab follows), an agent listening on the old id goes on hearing it,
// the overview lists it once, and archive and destroy take all of it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { browser, project, until, type Project } from './project.ts'

const CLI = fileURLToPath(new URL('../../bin/workpad.ts', import.meta.url))

const PAGE = `# Notes

Intro paragraph with some words to select here.

:::form{name=quick}
:text[Why]{name=why}
:::

:::chat{name=talk}
:::
`

/** The reader's answer, chat message and comment on `page`, in the log as the browser appends them. */
function said(proj: Project, page: string) {
  const ts = new Date().toISOString()
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    [
      { id: 'a1', type: 'quick', action: 'Send', data: { why: 'because it ships' } },
      { id: 'c1', type: 'chat:message', action: null, data: { chat: 'talk', text: 'a word from the reader' } },
      { id: 'k1', type: 'comments:new', action: null, data: { quote: 'some words', text: 'which words?' } },
    ]
      .map(e => JSON.stringify({ ts, page, ...e }))
      .join('\n') + '\n',
  )
}

test(
  'mv: the answer, the chat and the comment show on the new page; the old address redirects, an open tab follows',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { 'scratch/notes': PAGE, other: '# Other\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    said(proj, 'scratch/notes')
    // an agent listens on the old id, from before the move
    const listen = proj.spawnWith({ WORKPAD_AGENT: 'lead' }, 'listen', '--page', 'scratch/notes')
    await until('the listen had the backlog', () => listen.output().includes('because it ships') || null)
    // the tab open on the page as it moves
    await page.goto(proj.url('scratch/notes') + '#chat:talk')
    await page.waitForSelector('[data-chat=talk] .wp-chat-message')
    const before = fs.readFileSync(path.join(proj.dir, '.workpad', 'events.ndjson'), 'utf8')

    const out = proj.cli('mv', 'scratch/notes', 'docs/notes')
    assert.equal(out.trim(), 'moved scratch/notes → docs/notes: 1 comment, 1 chat, 1 answer follow it')
    assert.ok(fs.existsSync(path.join(proj.dir, '.workpad/pages/docs/notes.md')))
    assert.ok(!fs.existsSync(path.join(proj.dir, '.workpad/pages/scratch/notes.md')))
    const after = fs.readFileSync(path.join(proj.dir, '.workpad', 'events.ndjson'), 'utf8')
    assert.ok(after.startsWith(before), 'the log only grew')
    assert.deepEqual(
      proj.events().filter(e => e.type === 'workpad:moved').map(e => [e.page, e.data]),
      [['docs/notes', { from: 'scratch/notes' }]],
    )

    // the open tab follows the page to its new address
    await page.waitForURL(proj.url('docs/notes') + '#chat:talk')
    for (const p of [page]) {
      await p.waitForSelector('[data-chat=talk] .wp-chat-message:has-text("a word from the reader")')
      await until('the comment shows', () => p.locator('.wp-comment-badge').count())
      await until('the answer is in its form', async () =>
        (await p.locator('form[name=quick] input[name=why]').inputValue()) === 'because it ships' || null,
      )
    }

    // the old address redirects, its query kept; another missing page doesn't
    const old = await fetch(proj.url('scratch/notes') + '?x=1', { redirect: 'manual' })
    assert.equal(old.status, 302)
    assert.equal(old.headers.get('location'), '/docs/notes?x=1')
    assert.equal((await fetch(proj.url('scratch/none'), { redirect: 'manual' })).status, 404)

    // the agent listening on the old id hears a new message on the moved page
    await page.locator('[data-chat=talk] textarea').fill('after the move')
    await page.locator('[data-chat=talk] textarea').press('Enter')
    await until('the listen heard it', () => listen.output().includes('after the move') || null)
    const heard = listen
      .output()
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
      .find(e => e.data?.text === 'after the move')
    assert.equal(heard.page, 'docs/notes')
    listen.kill()
    // it stays subscribed: the page is its, under its new id
    const status = (await (await fetch(proj.url('api/workpad/status'))).json()) as { page: string; subscribers: string[] }[]
    assert.deepEqual(status.find(s => s.page === 'docs/notes')?.subscribers, ['lead'])
    assert.ok(!status.some(s => s.page === 'scratch/notes'))

    // the overview lists it once, under its new id, with its chat
    const chats = (await (await fetch(proj.url('api/workpad/chats'))).json()) as { page: string; chat: string }[]
    assert.deepEqual(
      chats.map(c => [c.page, c.chat]),
      [['docs/notes', 'talk']],
    )
    await page.goto(proj.url(''))
    await page.waitForSelector('[data-board=state] .wp-convos .wp-convo')
    assert.deepEqual(
      await page.$$eval('[data-board=state] .wp-convos .wp-convo .wp-board-title', ts => ts.map(t => t.textContent!.trim())),
      ['Notes'],
    )
    const pages = (await (await fetch(proj.url('api/workpad/pages'))).json()) as { page?: string; id?: string }[]
    assert.deepEqual(pages.map(p => p.page ?? p.id).sort(), ['docs/notes', 'other'])

    // a page made again at the old id is a new page: nothing of the moved one's, no redirect
    proj.page('scratch/notes', '# Notes again\n')
    assert.equal((await fetch(proj.url('scratch/notes'), { redirect: 'manual' })).status, 200)
    // its own chat's birth, written as it was drawn the first time: nothing else
    const fresh = (await (await fetch(proj.url('api/workpad/events?page=scratch/notes'))).json()) as { type: string; data: unknown }[]
    assert.deepEqual(
      fresh.map(e => [e.type, e.data]),
      [['chat:new', { chat: 'page', source: 'document' }]],
    )
    assert.deepEqual(
      errors.filter(e => !/404/.test(e)),
      [],
    )
  },
)

test('mv: refused onto a page that is there, and for a repository file', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { a: '# A\n', b: '# B\n' }, files: { 'README.md': '# Read me\n' } })
  t.after(() => proj.close())
  const taken = proj.run(['mv', 'a', 'b'])
  assert.equal(taken.status, 1)
  assert.match(taken.stderr, /there is a page b already: nothing was moved/)
  const repo = proj.run(['mv', 'README.md', 'readme'])
  assert.equal(repo.status, 1)
  assert.match(repo.stderr, /-\/README\.md is a file of the repository, not a page/)
  assert.ok(fs.existsSync(path.join(proj.dir, '.workpad/pages/a.md')))
})

test('destroy and archive after a move take everything the page had, from before the move too', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { 'scratch/gone': PAGE, 'scratch/kept': PAGE } })
  t.after(() => proj.close())
  said(proj, 'scratch/gone')
  proj.cli('mv', 'scratch/gone', 'docs/gone')
  const out = proj.cli('destroy', 'docs/gone')
  assert.match(out, /destroyed docs\/gone: removed its file, and 4 events from the log/)
  assert.deepEqual(proj.events(), [], 'nothing of it is left: its answer, chat, comment, and its move')

  // archived: kept with what was said on it before it moved
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    JSON.stringify({ id: 'x1', ts: new Date().toISOString(), page: 'scratch/kept', type: 'quick', action: 'Send', data: { why: 'kept it' } }) + '\n',
  )
  proj.cli('mv', 'scratch/kept', 'docs/kept')
  const archived = /kept with its answers in (\S+),/.exec(proj.cli('archive', 'docs/kept'))?.[1]
  assert.ok(archived)
  assert.ok(fs.readFileSync(path.join(proj.dir, archived), 'utf8').includes('why: kept it'))
  assert.deepEqual(proj.events(), [])
})

test('workpad -C <folder> mv moves a page of that project, from anywhere', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { a: '# A\n' } })
  t.after(() => proj.close())
  const out = execFileSync(process.execPath, [CLI, '-C', proj.dir, 'mv', 'a', 'x/a'], {
    cwd: os.tmpdir(),
    env: proj.env,
    encoding: 'utf8',
  })
  assert.equal(out.trim(), 'moved a → x/a: nothing was said on it yet')
  assert.ok(fs.existsSync(path.join(proj.dir, '.workpad/pages/x/a.md')))
})
