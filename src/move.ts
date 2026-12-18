/**
 * Moves a page (`workpad mv`): its file goes to its new id and the log records it.
 *
 * Moving a page (`workpad mv <from> <to>`, POST /api/wp/move): its file goes to its new id and the log
 * says so, one `workpad:moved` event; what the log holds of the page follows it as it is read
 * (src/moves.ts says how).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { WpEvent } from './define.ts'
import { appendEvent, read } from './events.ts'
import { MOVED } from './moves.ts'
import { CHAT_MESSAGE, fromReader, isQuestionName } from './status.ts'

/** What follows a moved page: its comments, its chats with messages, the reader's answers to its forms. */
export interface Followed {
  comments: number
  chats: number
  answers: number
}

/** `moved a → b: 3 comments, 1 chat, 2 answers follow it` */
export function movedLine(from: string, to: string, f: Followed): string {
  const n = (count: number, one: string) => (count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : [])
  const parts = [...n(f.comments, 'comment'), ...n(f.chats, 'chat'), ...n(f.answers, 'answer')]
  if (!parts.length) return `moved ${from} → ${to}: nothing was said on it yet`
  const one = parts.length === 1 && parts[0]!.startsWith('1 ')
  return `moved ${from} → ${to}: ${parts.join(', ')} follow${one ? 's' : ''} it`
}

/** A page id a page can be made at: `plan`, `task/plan`; no empty, `.`, `..`, `-` or `_` part. */
export const isPageName = (id: string): boolean =>
  !!id && !id.split('/').some(part => !part || part === '.' || part === '..' || part === '-' || part === '_')

/**
 * Move page `from` to `to` in a project's pages (`pagesDir`): its file only, nothing beside it, the
 * folders `to` needs made; refused when `to` is a page already. Appends the move to the log (`by`
 * who moved it) and says what follows the page.
 */
export function movePage(
  proj: { pagesDir: string; eventsFile: string },
  from: string,
  to: string,
  by: string | null = null,
): { from: string; to: string; event: WpEvent; follows: Followed } {
  const repo = [from, to].find(id => id === '-' || id.startsWith('-/'))
  if (repo)
    throw new Error(
      `${repo} is a file of the repository, not a page: mv moves the pages in .workpad/pages (a repository file moves with git mv; its events stay on its old path)`,
    )
  if (!isPageName(from)) throw new Error(`no page ${from}`)
  if (!isPageName(to)) throw new Error(`${to}: a page is named like plan or task/plan`)
  if (from === to) throw new Error(`${from} is already there`)
  const source = path.join(proj.pagesDir, `${from}.md`)
  const target = path.join(proj.pagesDir, `${to}.md`)
  if (!fs.existsSync(source)) throw new Error(`there is no page ${from}`)
  if (fs.existsSync(target)) throw new Error(`there is a page ${to} already: nothing was moved`)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(source, target)
  const event = appendEvent(proj.eventsFile, { page: to, type: MOVED, data: { from } }, 'cli', by)
  const on = read(proj.eventsFile).events.filter(e => e.page === to)
  const chats = new Set(on.filter(e => e.type === CHAT_MESSAGE && typeof e.data?.chat === 'string').map(e => e.data.chat))
  return {
    from,
    to,
    event,
    follows: {
      comments: on.filter(e => e.type === 'comments:new').length,
      chats: chats.size,
      answers: on.filter(e => fromReader(e) && isQuestionName(e.type)).length,
    },
  }
}
