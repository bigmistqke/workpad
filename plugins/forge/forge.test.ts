import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { detect, forgeLinks, gitConfigFile, kindOf, parseRemote, prefixedLinks } from './index.ts'
import { renderMarkdown } from '../../src/pages/markdown.ts'

test('forge: a remote URL gives its host and repository, https or ssh', () => {
  assert.deepEqual(parseRemote('https://github.com/bigmistqke/workpad.git'), {
    host: 'github.com',
    repo: 'bigmistqke/workpad',
  })
  assert.deepEqual(parseRemote('git@gitlab.example.com:group/sub/project.git\n'), {
    host: 'gitlab.example.com',
    repo: 'group/sub/project',
  })
  assert.deepEqual(parseRemote('ssh://git@gitlab.com:2222/group/project'), {
    host: 'gitlab.com',
    repo: 'group/project',
  })
  assert.equal(parseRemote('not a url'), null)
  assert.equal(kindOf('github.com'), 'github')
  assert.equal(kindOf('gitlab.example.com'), 'gitlab')
  assert.equal(kindOf('codeberg.org'), 'forgejo')
  assert.equal(kindOf('git.example.org'), null)
})

const hosts = { github: 'github.com', gitlab: 'gitlab.example.com', forgejo: 'git.example.org' }
const render = async (md: string, kind: keyof typeof hosts = 'github') =>
  (
    await renderMarkdown(md, {
      page: 'p',
      file: '',
      resolve: () => null,
      textLinks: forgeLinks({ kind, host: hosts[kind], repo: 'o/r' }),
    })
  ).html

test('forge: #n is an issue and !n a pull or merge request, here or in another repository', async () => {
  const gh = await render('Fixed in !34, closes #12, see a/b#3.')
  assert.match(gh, /<a href="https:\/\/github.com\/o\/r\/pull\/34" title="pull request o\/r!34">!34<\/a>/)
  assert.match(gh, /<a href="https:\/\/github.com\/o\/r\/issues\/12" title="issue o\/r#12">#12<\/a>/)
  assert.match(gh, /<a href="https:\/\/github.com\/a\/b\/issues\/3"[^>]*>a\/b#3<\/a>/)
  const gl = await render('!34 and #12', 'gitlab')
  assert.match(gl, /href="https:\/\/gitlab.example.com\/o\/r\/-\/merge_requests\/34"/)
  assert.match(gl, /href="https:\/\/gitlab.example.com\/o\/r\/-\/issues\/12"/)
  const fj = await render('!34 and #12, see a/b#3', 'forgejo')
  assert.match(fj, /<a href="https:\/\/git.example.org\/o\/r\/pulls\/34" title="pull request o\/r!34">!34<\/a>/)
  assert.match(fj, /href="https:\/\/git.example.org\/o\/r\/issues\/12"/)
  assert.match(fj, /href="https:\/\/git.example.org\/a\/b\/issues\/3"/)
})

test('forge: github:, gitlab: and codeberg: in front point to that forge, whichever forge the project is on', async () => {
  const on = async (md: string, kind: keyof typeof hosts) =>
    (
      await renderMarkdown(md, {
        page: 'p',
        file: '',
        resolve: () => null,
        textLinks: [...prefixedLinks(), ...forgeLinks({ kind, host: hosts[kind], repo: 'o/r' })],
      })
    ).html
  // a project on a self-hosted Forgejo linking out
  const html = await on('see github:a/b#3, gitlab:g/sub/p!4 and codeberg:c/d#5; ours #6', 'forgejo')
  assert.match(html, /<a href="https:\/\/github.com\/a\/b\/issues\/3" title="issue github:a\/b#3">github:a\/b#3<\/a>/)
  assert.match(html, /<a href="https:\/\/gitlab.com\/g\/sub\/p\/-\/merge_requests\/4" title="merge request gitlab:g\/sub\/p!4">gitlab:g\/sub\/p!4<\/a>/)
  assert.match(html, /<a href="https:\/\/codeberg.org\/c\/d\/issues\/5"[^>]*>codeberg:c\/d#5<\/a>/)
  assert.match(html, /<a href="https:\/\/git.example.org\/o\/r\/issues\/6"/)
  // the repository after the forge, never left out; not glued to a word
  const plain = await on('github:#7 and xgithub:a/b#8 and `github:a/b#9`', 'github')
  assert.doesNotMatch(plain, /issues\/[789]/)
  // without a forge of its own, the prefixed ones still link
  const alone = (await renderMarkdown('github:a/b#3', { page: 'p', file: '', resolve: () => null, textLinks: prefixedLinks() })).html
  assert.match(alone, /href="https:\/\/github.com\/a\/b\/issues\/3"/)
})

test('forge: not in code, links or inline directives, nor glued to a word', async () => {
  const html = await render(
    '`#12` and [see #13](https://x.test) and C#1 and x!3 and file.md#14 and :button[Do #15]{name=go}\n\n```\n#16\n```',
  )
  assert.doesNotMatch(html, /issues\/1[2-6]|pull\/3|issues\/1"/)
})

test('forge: the origin remote found as git finds it, asked again only when the git config changed', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-forge-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  const env = { ...process.env }
  delete process.env.GIT_DIR
  t.after(() => Object.assign(process.env, env))
  // not a repository: nothing, and git isn't asked
  assert.equal(gitConfigFile(dir), null)
  assert.equal(detect(dir), null)
  git('init', '-q')
  assert.equal(gitConfigFile(path.join(dir, 'a', 'b')), path.join(dir, '.git', 'config'))
  assert.equal(detect(dir), null)
  git('remote', 'add', 'origin', 'git@github.com:o/r.git')
  assert.deepEqual(detect(dir), { kind: 'github', host: 'github.com', repo: 'o/r' })
  git('remote', 'set-url', 'origin', 'https://gitlab.com/g/p.git')
  assert.deepEqual(detect(dir), { kind: 'gitlab', host: 'gitlab.com', repo: 'g/p' })
  // a linked worktree's .git is a file naming its folder, whose commondir has the config
  const wt = path.join(dir, 'wt')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x')
  git('worktree', 'add', '-q', wt)
  assert.equal(gitConfigFile(wt), path.join(dir, '.git', 'config'))
  assert.deepEqual(detect(wt), { kind: 'gitlab', host: 'gitlab.com', repo: 'g/p' })
})
