// A server that runs but doesn't answer yet (starting, or busy as every client reconnects to it) is
// waited for, never a second one started beside it: a second took another port, the first left for
// it, and whatever was connected followed it around.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { project, until } from './project.ts'

test("show waits for a server that runs but doesn't answer, and starts none beside it", { timeout: 60000 }, async t => {
  // its server a process of its own: the test ends it, and puts a stuck one in its place
  const proj = await project({ pages: { p: '# P\n' }, ownServer: true })
  const file = path.join(proj.dir, '.workpad', 'server.json')
  // the project's server stops; in its place a process that runs and never answers
  const { pid, port } = JSON.parse(fs.readFileSync(file, 'utf8'))
  process.kill(pid)
  // gone, and done with its files
  await until('the server gone', () => {
    try {
      process.kill(pid, 0)
      return null
    } catch {
      return true
    }
  })
  const busy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
  t.after(async () => {
    busy.kill()
    await proj.close()
  })
  fs.writeFileSync(file, JSON.stringify({ port, pid: busy.pid }))
  const log = path.join(proj.dir, '.workpad', 'server.log')
  const startsBefore = (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split(' at http').length

  // waited for 2 s here, not 15: what is checked is that it waits and then gives up, starting none
  const waited = proj.run(['show', 'p'], { env: { WORKPAD_TIMERS: `${process.env.WORKPAD_TIMERS},serverAnswer=2000` } })
  assert.equal(waited.status, 1)
  assert.match(waited.stderr, new RegExp(`the server \\(pid ${busy.pid}\\) runs but doesn't answer`))
  const startsAfter = fs.readFileSync(log, 'utf8').split(' at http').length
  assert.equal(startsAfter, startsBefore, 'no second server started')

  // that process gone: a server starts as ever
  await new Promise(r => (busy.kill(), busy.on('exit', r)))
  const started = proj.run(['show', 'p'])
  assert.equal(started.status, 0, started.stderr)
  assert.match(started.stdout, /^http:\/\/localhost:\d+\/p/)
})
