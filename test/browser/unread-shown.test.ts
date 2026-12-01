// An event of a type that requires data (a chat message's chat and text) is refused without it, by
// `workpad append` and the API.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

// the chat far below the top, so a message in it is out of view (and stays unread) until gone to
const PAGE = `# P\n\n${Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join('\n\n')}\n\n:::chat{name=talk}\n:::\n`

test('append refuses a chat message or a comment without its text, and nothing is appended', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: PAGE } })
  t.after(() => proj.close())
  const append = (type: string, data?: string) =>
    proj.run(['append', '--page', 'p', '--type', type, ...(data === undefined ? [] : ['--data', data])])

  for (const [type, data, missing] of [
    ['chat:message', '{}', /chat and text are missing/],
    ['chat:message', undefined, /chat and text are missing/],
    ['chat:message', '{"chat":"talk","text":"  "}', /; text is missing/],
    ['chat:message', '{"text":"hi"}', /; chat is missing/],
    ['comments:reply', '{"replyTo":"x"}', /; text is missing/],
    ['comments:new', '{"quote":"Paragraph 1"}', /; text is missing/],
  ] as const) {
    const r = append(type, data)
    assert.equal(r.status, 1, `${type} ${data}: refused`)
    assert.match(r.stderr, missing)
    assert.match(r.stderr, new RegExp(`a ${type} needs`))
    assert.match(r.stderr, /Its data: \{/, 'the shape it needs')
    assert.match(r.stderr, /Build the JSON in a file/)
  }
  assert.deepEqual(
    proj.events().filter(e => e.type.includes(':message') || e.type.startsWith('comments:')),
    [],
    'nothing appended',
  )
  assert.equal(append('chat:message', '{"chat":"talk","text":"hi"}').status, 0, 'a whole one goes in')
})
