// A markdown file of the project served at /-/<path> (a job's file, outside the pages folder) is a page
// like those in .workpad/pages once the log names it: `workpad status` lists its open forms and
// `workpad thread` shows an answer with its form.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendEvent } from './events.ts'
import { run as workpad } from './cli.ts'

const JOB = `# Job

:::form{name=go}
:radio[Yes]{name=x value=yes} :radio[No]{name=x value=no}
:::
`

const sink = () => {
  const chunks: Buffer[] = []
  const stream = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk))
      done()
    },
  })
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') }
}

/** A project with a page and a job file outside the pages folder; `run` is the command line in it. */
function project(t: { after(fn: () => void): void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-served-')))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-served-home-'))
  fs.mkdirSync(path.join(dir, '.workpad', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.workpad', 'pages', 'plan.md'), '# Plan\n')
  fs.mkdirSync(path.join(dir, 'job'))
  fs.writeFileSync(path.join(dir, 'job', 'job.md'), JOB)
  const env: NodeJS.ProcessEnv = { ...process.env, WORKPAD_HOME: home, WORKPAD_STATE: path.join(home, 'state'), WORKPAD_AGENT: 'tester' }
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.OPENCODE_SESSION_ID
  delete env.WORKPAD_URL
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  })
  const run = async (args: string[]) => {
    const [stdout, stderr] = [sink(), sink()]
    const status = await workpad(args, { cwd: dir, env, stdout: stdout.stream, stderr: stderr.stream })
    return { status, stdout: stdout.text(), stderr: stderr.text() }
  }
  return { dir, run, eventsFile: path.join(dir, '.workpad', 'events.ndjson') }
}

test("a served file's answer: status lists it as not received, and thread shows it with its form", async t => {
  const p = project(t)
  // the reader answers the job file's form, as its page in the browser sends it
  const answer = appendEvent(p.eventsFile, { page: '-/job/job.md', type: 'go', data: { x: 'yes' } })
  const status = await p.run(['status'])
  assert.equal(status.status, 0, status.stderr)
  assert.match(status.stdout, /-\/job\/job\.md/, `status names the job file:\n${status.stdout}`)
  assert.match(status.stdout, /go/, `and its form:\n${status.stdout}`)
  const thread = await p.run(['thread', answer.id])
  assert.equal(thread.status, 0, thread.stderr)
  assert.doesNotMatch(thread.stdout, /no longer on the page/, thread.stdout)
  assert.match(thread.stdout, /Yes/, `the form as written, its choice marked:\n${thread.stdout}`)
})

test('in a project with no page of its own, status still asks about a served file the log names', async t => {
  const p = project(t)
  fs.rmSync(path.join(p.dir, '.workpad', 'pages', 'plan.md'))
  appendEvent(p.eventsFile, { page: '-/job/job.md', type: 'go', data: { x: 'no' } })
  const status = await p.run(['status'])
  assert.equal(status.status, 0, status.stderr)
  assert.match(status.stdout, /-\/job\/job\.md/, status.stdout)
})

test('a served file the log never named is no page: status leaves it out', async t => {
  const p = project(t)
  appendEvent(p.eventsFile, { page: 'plan', type: 'chat:message', data: { chat: 'page', text: 'hi' } })
  const status = await p.run(['status'])
  assert.equal(status.status, 0, status.stderr)
  assert.doesNotMatch(status.stdout, /job\.md/, status.stdout)
})
