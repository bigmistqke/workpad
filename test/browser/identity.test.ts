// Who runs a command: `--as`, else `WHITEBOARD_AS`, else the session an agent plugin names, else
// nobody. What an agent appends records it (`by`), from any harness, a shell or a script.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

const CONFIG = `import claude from '@bigmistqke/whiteboard/claude'\nexport default { plugins: [claude()] }\n`

test('identity: --as, then WHITEBOARD_AS, then a plugin’s session, else none', { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { p: '# P\n' } })
  t.after(() => proj.close())
  const append = (args: string[], env: Record<string, string> = {}) =>
    JSON.parse(
      proj.run(['append', '--page', 'p', '--type', 'chat:message', '--data', '{"chat":"c","text":"hi"}', ...args], {
        env: { CLAUDE_CODE_SESSION_ID: '', WHITEBOARD_AS: '', ...env },
      }).stdout,
    )
  assert.equal(append(['--as', 'reviewer'], { WHITEBOARD_AS: 'other', CLAUDE_CODE_SESSION_ID: 's1' }).by, 'reviewer')
  assert.equal(append([], { WHITEBOARD_AS: 'other', CLAUDE_CODE_SESSION_ID: 's1' }).by, 'other')
  assert.equal(append([], { CLAUDE_CODE_SESSION_ID: 's1' }).by, 's1')
  assert.equal(append([]).by, undefined, 'nobody said who')

  const answer = append(['--as', 'reviewer'])
  const handled = JSON.parse(proj.run(['handled', answer.id], { env: { WHITEBOARD_AS: 'lead' } }).stdout)
  assert.equal(handled.by, 'lead', 'handled says by whom')
})
