import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const reader = path.join(import.meta.dirname, 'stdin.ts')

// Touching process.stdin makes fd 0 non-blocking; with a writer slow to start, the pipe is empty but
// open when it's read, and fs.readFileSync(0) threw EAGAIN there.
test('standard input is read whole once process.stdin made it non-blocking, from a slow writer', () => {
  const out = execFileSync(
    'sh',
    ['-c', `(sleep 0.3; printf 'one '; sleep 0.2; printf two) | node -e 'process.stdin; import(process.argv[1]).then(m => process.stdout.write(m.readStdin()))' ${JSON.stringify(reader)}`],
    { encoding: 'utf8' },
  )
  assert.equal(out, 'one two')
})

test('given standard input (a command run in-process) is what readStdin returns, until put back', async () => {
  const { giveStdin, readStdin, stdinIsTerminal } = await import('./stdin.ts')
  const before = giveStdin('{"session_id":"s1"}')
  try {
    assert.equal(readStdin().toString('utf8'), '{"session_id":"s1"}')
    assert.equal(readStdin().toString('utf8'), '{"session_id":"s1"}', 'again, for a second reader')
    assert.equal(stdinIsTerminal(), false)
  } finally {
    giveStdin(before)
  }
  assert.equal(giveStdin(undefined), undefined, 'put back')
})
