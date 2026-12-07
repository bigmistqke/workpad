// Actions: buttons that have the agent do something now. Never a question of the page, so never
// open; each press an event with its data and where it was pressed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import action from './index.ts'
import form from '../form/index.ts'
import timeline from '../timeline/index.ts'
import chat from '../chat/index.ts'
import { pageAsks, renderMarkdown } from '../../src/pages/markdown.ts'
import { isAction, projectStatus } from '../../src/status.ts'
import { appendEvent, readEvents } from '../../src/events.ts'
import { thread } from '../../src/thread.ts'
import { describe } from '../../src/agents.ts'
import type { WpEvent } from '../../src/define.ts'

const blocks = { ...action().blocks, ...form().blocks, ...timeline().blocks, ...chat().blocks } as Record<
  string,
  { html: (ctx: any) => unknown }
>
const resolve = (name: string) =>
  blocks[name]
    ? ({
        name,
        code: false,
        fences: false,
        alerts: false,
        attrs: null,
        props: null,
        html: blocks[name].html,
        open: null,
        client: null,
        style: null,
        // the inputs are the form plugin's: a survey tells them apart by it
        source: ['action', 'timeline', 'when', 'chat', 'chat-thread'].includes(name) ? name : 'form',
      } as any)
    : null
const render = (source: string) => renderMarkdown(source, { page: 'p', file: '', resolve })

/** Five calls in a timeline, each with the same action. */
const DASHBOARD = `# Calls

## Calls today

::::timeline
${[1, 2, 3, 4, 5].map(n => `:::item[Call ${n}]\nRang.\n\n:action[Investigate]{name=investigate call=c-${n}}\n:::`).join('\n\n')}
::::

:::form{name=keep}
Keep the log?
:::
`

test('action: inline, a button whose attributes besides its name are its data', async () => {
  const { html, problems } = await render('See :action[Investigate]{name=investigate call=c-8812 kind=missed}.\n')
  assert.deepEqual(problems, [])
  assert.match(html, /<button type="button" class="wp-action" data-wp-action="investigate"/)
  const data = /data-wp-data="([^"]*)"/.exec(html)![1].replace(/&quot;/g, '"')
  assert.deepEqual(JSON.parse(data), { call: 'c-8812', kind: 'missed' })
  assert.match(html, /value="Investigate">Investigate<\/button>/)
  assert.doesNotMatch(html, /<form/, 'no form: it sits in its paragraph')
})

test('action: five of one name in a timeline render without a problem, each with its own data', async () => {
  const { html, problems } = await render(DASHBOARD)
  assert.deepEqual(problems, [])
  const sent = [...html.matchAll(/data-wp-data="([^"]*)"/g)].map(m => JSON.parse(m[1].replace(/&quot;/g, '"')).call)
  assert.deepEqual(sent, ['c-1', 'c-2', 'c-3', 'c-4', 'c-5'])
  assert.doesNotMatch(html, /wp-error/, 'no complaint about the name taken')
})

test('action: the container is a form without a name around inputs, and reads no other attribute', async () => {
  const { html, problems } = await render(
    ':::action{name=redeploy env=prod}\n:select[Environment]{name=env options="staging, production"}\n:button[Redeploy]\n:::\n',
  )
  assert.match(html, /<form class="wp-form wp-action" data-wp-action="redeploy">/)
  assert.doesNotMatch(html, /<form[^>]*\sname=/, "no name: it is none of the page's questions")
  assert.match(html, /<button class="wp-primary" name="action" value="Redeploy">/)
  assert.equal(problems.length, 1, 'its inputs are not outside any form; only the attribute is a problem')
  assert.match(problems[0], /`:::action` doesn't read `env`/)
})

test('action: a name is needed, without a colon or a slash', async () => {
  for (const [written, said] of [
    [':action[Go]', /needs a name/],
    [':action[Go]{name=a:b}', /has a colon/],
    [':action[Go]{name=a/b}', /has a slash/],
  ] as const) {
    const { html } = await render(`${written}\n`)
    assert.match(html, said, written)
  }
})

test('action: never a question of the page, so status never has it open', () => {
  const asks = pageAsks(DASHBOARD)
  assert.deepEqual(asks.questions, ['keep'], 'only the form')
  const press = (id: string, call: string): WpEvent => ({
    id,
    ts: '2026-12-03T10:00:00Z',
    page: 'p',
    type: 'investigate',
    action: 'Investigate',
    data: { call },
    at: { item: `Call ${call}`, heading: 'Calls today', anchor: '#calls-today' },
  })
  const events = [press('e1', 'c-1'), press('e2', 'c-1')]
  const { pages } = projectStatus({
    pages: [{ id: 'p', file: 'p.md', title: 'Calls', asks: asks.questions }],
    events,
    listeners: () => [],
    forAgent: type => !type.includes(':'),
    forReader: new Map(),
  })
  assert.deepEqual(pages[0].open, ['keep'])
  assert.deepEqual(
    pages[0].questions.map(q => q.name),
    ['keep'],
  )
  // each press is for an agent, as an answer is: two presses, two events
  assert.deepEqual(
    pages[0].forAgent.filter(i => i.kind === 'answer' && i.state === 'unreceived').map(i => i.id),
    ['e1', 'e2'],
  )
})

test("action: a press keeps where it was pressed in the log, and only an action's press has it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-action-'))
  const file = path.join(dir, 'events.ndjson')
  appendEvent(file, {
    page: 'p',
    type: 'investigate',
    action: 'Investigate',
    data: { call: 'c-1' },
    at: { item: 'Call 1', heading: 'Calls today', anchor: '#calls-today', extra: 'dropped' },
  })
  appendEvent(file, { page: 'p', type: 'keep', action: null, data: {} })
  const [pressed, answered] = readEvents(file)
  assert.deepEqual(pressed.at, { anchor: '#calls-today', heading: 'Calls today', item: 'Call 1' })
  assert.equal(isAction(pressed), true)
  assert.equal(answered.at, undefined)
  assert.equal(isAction(answered), false)
  fs.rmSync(dir, { recursive: true })
})

test('action: a press as the agent reads it, and its thread: where it was pressed and the action as written', () => {
  const press: WpEvent = {
    id: 'e3',
    ts: '2026-12-03T10:00:00Z',
    page: 'p',
    type: 'investigate',
    action: 'Investigate',
    data: { call: 'c-3' },
    at: { item: 'Call 3', heading: 'Calls today', anchor: '#calls-today' },
  }
  assert.equal(
    describe(press),
    'action investigate: pressed Investigate, call: "c-3", at "Call 3" under "Calls today" (#calls-today)',
  )
  const out = thread('e3', [press], DASHBOARD)
  assert.match(out, /action investigate, pressed Investigate/)
  assert.match(out, /at: "Call 3" under "Calls today" \(#calls-today\)/)
  assert.match(
    out,
    /as written, under "Calls today":\n {2}:::item\[Call 3\]\n {2}Rang\.\n {0,2}\n {2}:action\[Investigate\]\{name=investigate call=c-3\}/,
  )
  assert.doesNotMatch(out, /form investigate/)
})
