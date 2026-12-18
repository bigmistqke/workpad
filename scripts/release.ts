/**
 * `npm run release`: releases the version at the top of CHANGELOG.md to npm and GitHub.
 *
 * `npm run release`, after the checks, the unit tests, a build and the browser tests: releases the version at the top of CHANGELOG.md.
 * The changelog leads: its first `## x.y.z` section is the version to release and its notes, so a
 * release without notes can't happen. Bumps package.json to it (bumpp commits only that file, tags
 * and pushes), publishes to npm, then makes the GitHub release with that section as its notes.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
const { version: current } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

const head = /^## (\d+\.\d+\.\d+)\s*$/m.exec(changelog)
if (!head) throw new Error('CHANGELOG.md has no "## x.y.z" section to release')
const version = head[1]!
const rest = changelog.slice(head.index + head[0].length)
const next = rest.search(/^## /m)
const notes = (next === -1 ? rest : rest.slice(0, next)).trim()

const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! > y![i]!
  return false
}
if (!newer(version, current))
  throw new Error(`CHANGELOG.md's top section is ${version}, not newer than package.json's ${current}: write the notes first`)
if (!notes) throw new Error(`CHANGELOG.md's ${version} section is empty`)

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
run('npx', ['bumpp', version, '--yes', '--commit', 'Release v%s'])
run('npm', ['publish', '--access', 'public'])
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'workpad-release-')), 'notes.md')
fs.writeFileSync(file, notes + '\n')
run('gh', ['release', 'create', `v${version}`, '--title', `v${version}`, '--notes-file', file, '--verify-tag'])
