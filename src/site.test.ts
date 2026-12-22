// The served site on a project in a temporary folder: ids, files and addresses, without a server.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { project as projectAt } from './config.ts'
import { labelsOf, pageSource, parseFrontmatter, servedSite } from './site.ts'

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-site-')))
after(() => fs.rmSync(dir, { recursive: true, force: true }))
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  fs.writeFileSync(path.join(dir, rel), text)
}
write('.workpad/pages/plan.md', '---\ntoc: true\n---\n# Plan\n')
write('.workpad/pages/notes/a.md', '# A\n')
write('.workpad/pages/guide/index.md', '# Guide\n')
write('.workpad/pages/shots.md', '# Shots\n\n![one](shots/one.png)\n')
write('.workpad/pages/shots/one.png', '\0binary')
write('README.md', '# Readme\n')
write('docs/shot.png', '\0binary')
write('node_modules/x/index.js', '')
const project = projectAt(dir)!
let files = true
const site = servedSite(project, { base: '/rg/dev', files: () => files })

test('a page by its id: its file, its body without the frontmatter, the frontmatter parsed', () => {
  const page = site.page('plan')
  assert.ok(page && 'kind' in page && page.kind === 'page')
  assert.equal(page.file, path.join(dir, '.workpad/pages/plan.md'))
  assert.equal(page.body, '# Plan\n')
  assert.deepEqual(page.frontmatter, { toc: true })
  assert.equal(site.page('nothing'), null)
  assert.equal(site.page('../../etc/passwd'), null, 'nothing outside the pages folder')
})

test('a folder: its index page, or its pages listed', () => {
  const guide = site.page('guide')
  assert.ok(guide && 'kind' in guide && guide.kind === 'page' && guide.file.endsWith('guide/index.md'))
  const notes = site.page('notes')
  assert.ok(notes && 'kind' in notes && notes.kind === 'pages')
  assert.deepEqual(
    notes.pages.map(p => p.id),
    ['notes/a'],
  )
  const top = site.page('')
  assert.ok(top && 'kind' in top && top.kind === 'pages')
  assert.deepEqual(top.pages.map(p => p.id).toSorted(), ['guide/index', 'notes/a', 'plan', 'shots'])
})

test('a page next to a folder of its name (its images, say): the page, and the files in the folder', () => {
  const shots = site.page('shots')
  assert.ok(
    shots && 'kind' in shots && shots.kind === 'page' && shots.file.endsWith('pages/shots.md'),
    'the page, not the folder',
  )
  assert.deepEqual(site.page('shots/one.png'), { raw: path.join(dir, '.workpad/pages/shots/one.png') })
})

test("the project's files under -/: markdown as a page, text as a file, binary as bytes, a folder listed", () => {
  const readme = site.page('-/README.md')
  assert.ok(readme && 'kind' in readme && readme.kind === 'page')
  assert.deepEqual(site.page('-/docs/shot.png'), { raw: path.join(dir, 'docs/shot.png') })
  const root = site.page('-')
  assert.ok(root && 'kind' in root && root.kind === 'folder')
  assert.ok(!root.entries.some(e => e.name === 'node_modules'), 'node_modules is never shown')
  assert.equal(site.page('-/.git/config'), null)
})

test('addresses: pages and files below the base; the files only while served; links find .md', () => {
  assert.equal(site.urlOf(path.join(dir, '.workpad/pages/notes/a.md')), '/rg/dev/notes/a')
  assert.equal(site.urlOf(path.join(dir, 'docs/shot.png')), '/rg/dev/-/docs/shot.png')
  assert.equal(site.urlOf(path.join(dir, 'node_modules/x/index.js')), null)
  assert.equal(site.urlFor(path.join(dir, '.workpad/pages/plan')), '/rg/dev/plan', 'plan.md, for a link to plan')
  assert.equal(site.urlFor(path.join(dir, 'docs')), '/rg/dev/-/docs/', 'a folder, with its slash')
  assert.equal(site.urlFor(path.join(dir, 'missing.png')), null)
  files = false
  assert.equal(site.urlOf(path.join(dir, 'docs/shot.png')), null, 'files not served: no address')
  files = true
})

test('frontmatter that is not fields says why, and is read as none', () => {
  assert.deepEqual(parseFrontmatter('---\n- a\n- b\n---\nx'), {
    data: {},
    error: 'it must be fields (`key: value` lines), not a single value or a list',
  })
  assert.match(parseFrontmatter('---\nkey: [unclosed\n---\nx').error ?? '', /./)
  write('.workpad/pages/bare.md', 'No frontmatter.\n')
  assert.equal(pageSource('bare', path.join(dir, '.workpad/pages/bare.md')).body, 'No frontmatter.\n')
})

test("a page's labels: its frontmatter's list, or one word, each trimmed and once", () => {
  const labels = (yaml: string) => labelsOf(parseFrontmatter(`---\n${yaml}\n---\n# X\n`).data)
  assert.deepEqual(labels('labels: [design, chat]'), ['design', 'chat'])
  assert.deepEqual(labels('labels:\n  - design\n  - " chat "\n  - design'), ['design', 'chat'])
  assert.deepEqual(labels('labels: design'), ['design'])
  assert.deepEqual(labels('labels: [2026, done]'), ['2026', 'done'])
  assert.deepEqual(labels('labels: [{ a: 1 }, "", design]'), ['design'], 'what is not a word is left out')
  assert.deepEqual(labels('labels: ["(none)", design]'), ['design'], 'the name Labels ▾ keeps for pads without one')
  assert.deepEqual(labels('style: x.css'), [])
  assert.deepEqual(labels('labels:'), [])
})

test('a symlink is followed to where it points: nothing outside the project, nor workpad’s own state, is served or listed', () => {
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-site-outside-')))
  after(() => fs.rmSync(outside, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside\n')
  fs.writeFileSync(path.join(outside, 'secret.md'), '# Outside\n')
  write('.workpad/token', 'the-token\n')
  const link = (rel: string, to: string) => fs.symlinkSync(to, path.join(dir, rel))
  link('linked-token', path.join(dir, '.workpad/token'))
  link('linked-out.txt', path.join(outside, 'secret.txt'))
  link('linked-dir', outside)
  write('.workpad/archive/old-2026-01-01.md', '# Archived\n')
  link('.workpad/pages/leak.md', path.join(dir, '.workpad/archive/old-2026-01-01.md'))
  link('.workpad/pages/out.txt', path.join(outside, 'secret.txt'))
  link('.workpad/pages/token.txt', path.join(dir, '.workpad/token'))
  link('docs/readme-link.md', path.join(dir, 'README.md'))
  try {
    assert.equal(site.page('-/linked-token'), null, 'the token, through a link in the project')
    assert.equal(site.page('-/linked-out.txt'), null, 'a file outside, through a link')
    assert.equal(site.page('-/linked-dir'), null, 'a folder outside, through a link')
    assert.equal(site.page('-/linked-dir/secret.txt'), null, 'a file in a folder outside')
    assert.equal(site.page('leak'), null, 'a page that links into workpad’s own state')
    assert.equal(site.page('out.txt'), null, 'a file beside the pages that links outside the project')
    assert.equal(site.page('token.txt'), null, 'a file beside the pages that links to the token')
    const root = site.page('-')
    assert.ok(root && 'kind' in root && root.kind === 'folder')
    for (const name of ['linked-token', 'linked-out.txt', 'linked-dir'])
      assert.ok(!root.entries.some(e => e.name === name), `${name} is not listed`)
    // a link that stays inside, to what is shown, is followed
    const kept = site.page('-/docs/readme-link.md')
    assert.ok(kept && 'kind' in kept && kept.kind === 'page')
  } finally {
    for (const rel of ['linked-token', 'linked-out.txt', 'linked-dir', '.workpad/pages/leak.md', '.workpad/pages/out.txt', '.workpad/pages/token.txt', 'docs/readme-link.md'])
      fs.unlinkSync(path.join(dir, rel))
  }
})

test('credentials in the project are neither served under -/ nor listed', () => {
  write('.env', 'SECRET=1\n')
  write('deploy/id_ed25519', 'key\n')
  try {
    assert.equal(site.page('-/.env'), null)
    assert.equal(site.page('-/deploy/id_ed25519'), null)
    const root = site.page('-')
    assert.ok(root && 'kind' in root && root.kind === 'folder')
    assert.ok(!root.entries.some(e => e.name === '.env'), '.env is not listed')
    assert.equal(site.urlOf(path.join(dir, '.env')), null, 'nor linked to')
  } finally {
    fs.rmSync(path.join(dir, '.env'))
    fs.rmSync(path.join(dir, 'deploy'), { recursive: true })
  }
})

test('a pages folder linked in from outside the project, whole or a folder in it, holds no page', () => {
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-site-pages-')))
  after(() => fs.rmSync(outside, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outside, 'a.md'), '# Outside\n')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret\n')
  fs.symlinkSync(outside, path.join(dir, '.workpad/pages/linked'))
  try {
    assert.equal(site.page('linked/a'), null)
    assert.equal(site.page('linked/secret.txt'), null)
    const top = site.page('')
    assert.ok(top && 'kind' in top && top.kind === 'pages')
    assert.ok(!top.pages.some(p => p.id.startsWith('linked/')), 'not listed')
  } finally {
    fs.unlinkSync(path.join(dir, '.workpad/pages/linked'))
  }
  // the whole pages folder a link to elsewhere
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-site-other-')))
  after(() => fs.rmSync(other, { recursive: true, force: true }))
  fs.mkdirSync(path.join(other, '.workpad/pages'), { recursive: true })
  fs.writeFileSync(path.join(outside, 'plan.md'), '# Plan\n')
  fs.rmSync(path.join(other, '.workpad/pages'), { recursive: true })
  fs.symlinkSync(outside, path.join(other, '.workpad/pages'))
  const linked = servedSite(projectAt(other)!, { base: '', files: () => true })
  assert.equal(linked.page('plan'), null)
  const none = linked.page('')
  assert.ok(none && 'kind' in none && none.kind === 'pages')
  assert.deepEqual(none.pages, [])
})
