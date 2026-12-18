// `workpad claude install`: what it writes, and the facts it ends with.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CommandContext } from '../../src/define.ts'
import claude from './index.ts'

const run = (dir: string) => {
  const out: string[] = []
  const log = console.log
  console.log = (...a: unknown[]) => void out.push(a.join(' '))
  try {
    const ctx = { options: {}, positionals: [], project: { dir } } as unknown as CommandContext
    claude().commands!.install.run(ctx)
  } finally {
    console.log = log
  }
  return out
}

test('install ends with what it cannot know, the command that starts a session with the channel and the one that checks it', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-install-')))
  const facts = [
    'workpad cannot tell whether this session loaded the server it wrote. Start a session with the channel: claude --dangerously-load-development-channels server:workpad',
    'Check it: workpad claude doctor',
  ].join('\n')
  // the same on a first run and when everything is there already
  for (const lines of [run(dir), run(dir)]) assert.equal(lines.at(-1), facts)
  const first = fs.readdirSync(dir)
  assert.ok(first.includes('.mcp.json'))
  const again = run(dir)
  assert.match(again.join('\n'), /channel already installed/)
  // no cause, no alias, and the flag is said once
  assert.doesNotMatch(again.join('\n'), /restart|alias/i)
  assert.equal(again.join('\n').split('--dangerously-load-development-channels').length, 2)
})
