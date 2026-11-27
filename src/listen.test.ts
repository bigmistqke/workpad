// A listen over the projects a server names (a listen without a page over a whole entry): what the
// server would send is given by hand.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { everyProject } from './listen.ts'

test('a listen over an entry starts on each project as it appears, and stops one that goes', () => {
  const started: string[] = []
  const stopped: string[] = []
  const update = everyProject((p, signal) => {
    started.push(p.dir)
    signal.addEventListener('abort', () => stopped.push(p.dir))
  })
  update({ projects: [{ dir: 'a', base: '/x/a' }] })
  update({ projects: [{ dir: 'a', base: '/x/a' }, { dir: 'b', base: '/x/b' }] })
  assert.deepEqual(started, ['a', 'b'], 'each once')
  update({ projects: [{ dir: 'b', base: '/x/b' }] })
  assert.deepEqual(stopped, ['a'])
  update({ projects: [{ dir: 'a', base: '/x/a' }, { dir: 'b', base: '/x/b' }] })
  assert.deepEqual(started, ['a', 'b', 'a'], 'one that comes back is started again')
})
