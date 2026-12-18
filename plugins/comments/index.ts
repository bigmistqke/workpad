/**
 * The comments plugin: the reader comments on a passage and the agent replies in the thread.
 *
 * Comments, as a workpad plugin: on every page the reader selects a passage and comments on it,
 * and the agent replies in the thread or edits the page. Built in: every project has it.
 *
 * A thread is events on the page (see client.ts): the comment, and a chat of its own,
 * `comment-<id>`, whose messages are the chat plugin's. So the server has nothing to do but serve
 * the browser module and the styles, and tell agents how to answer (`workpad docs`).
 */
import fs from 'node:fs'
import { builtinPublic } from '../../src/package.ts'
import type { Plugin, WpEvent } from '../../src/define.ts'

export default function comments(): Plugin {
  return {
    name: 'comments',
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    archive: archiveComments,
    events: {
      'comments:new': {
        handOut: true,
        requires: ['text'],
        // a reply goes in the thread, a chat of its own (client.ts chatOf)
        replyIn: e => `comment-${e.id}`,
        description:
          "a comment on a passage or lines of code: `{ quote, before, after, block, at?, text }`; its id is the thread's, whose chat is `comment-<id>`",
      },
      'comments:resolve': { description: 'the reader closed a thread: `{ replyTo }`' },
    },
    public: builtinPublic('comments'),
    style: 'style.css',
    setup: () => ({ client: 'client.js' }),
  }
}

/**
 * An archived page's comments: each thread, the passage it is on and whether it was closed. What was
 * said in it is its chat's, archived with the chats (`comment-<id>`, opening with the comment).
 */
function archiveComments(events: WpEvent[]) {
  const threads = events.filter(e => e.type === 'comments:new')
  if (!threads.length) return
  return [
    '## Comments',
    ...threads.map(c => {
      const closed = events.some(e => e.type === 'comments:resolve' && e.data.replyTo === c.id)
      const on = String(c.data.quote ?? c.data.at ?? '').trim()
      return [
        `### On ${on ? `“${on.length > 80 ? on.slice(0, 80) + '…' : on}”` : 'the page'}${closed ? ' (closed)' : ''}`,
        `Its thread is the chat \`comment-${c.id}\`, under Chats.`,
      ].join('\n\n')
    }),
  ].join('\n\n')
}
