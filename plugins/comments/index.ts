// Comments, as a workpad plugin: on every page the reader selects a passage and comments on it,
// and the agent replies in the thread or edits the page. Built in: every project has it.
//
// A thread is events on the page (see client.ts), so the server has nothing to do but serve the
// browser module and the styles, and tell agents how to answer (`workpad docs`).
import fs from 'node:fs'
import { builtinPublic } from '../../src/package.ts'
import type { Plugin, WpEvent } from '../../src/define.ts'
import { item, when } from '../../src/archive.ts'

export default function comments(): Plugin {
  return {
    name: 'comments',
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    archive: archiveComments,
    events: {
      'comments:new': {
        handOut: true,
        requires: ['text'],
        description:
          "a comment on a passage or lines of code: `{ quote, before, after, block, at?, text }`; its id is the thread's",
      },
      'comments:reply': {
        handOut: true,
        forReader: true,
        // its thread's badge in the text, there while the thread is closed (client.ts)
        anchor: d => `comment:${d.replyTo}`,
        requires: ['replyTo', 'text'],
        description: 'a reply in a thread: `{ replyTo, text }`',
      },
      'comments:resolve': { description: 'the reader closed a thread: `{ replyTo }`' },
    },
    public: builtinPublic('comments'),
    style: 'style.css',
    setup: () => ({ client: 'client.js' }),
  }
}

/** An archived page's comments: each thread, the passage it is on, its replies, and whether it was closed. */
function archiveComments(events: WpEvent[]) {
  const threads = events.filter(e => e.type === 'comments:new')
  if (!threads.length) return
  const who = (e: WpEvent) => (e.from === 'cli' ? 'agent' : 'you')
  return [
    '## Comments',
    ...threads.map(c => {
      const replies = events.filter(e => e.type === 'comments:reply' && e.data.replyTo === c.id)
      const closed = events.some(e => e.type === 'comments:resolve' && e.data.replyTo === c.id)
      const on = String(c.data.quote ?? c.data.at ?? '').trim()
      return [
        `### On ${on ? `“${on.length > 80 ? on.slice(0, 80) + '…' : on}”` : 'the page'}${closed ? ' (closed)' : ''}`,
        [c, ...replies].map(e => item(`${who(e)}, ${when(e)}`, String(e.data.text ?? ''))).join('\n'),
      ].join('\n\n')
    }),
  ].join('\n\n')
}
