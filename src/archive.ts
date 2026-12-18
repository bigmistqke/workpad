/**
 * Archives a page that did its job, keeping what was answered on it readable without a server.
 *
 * An archived page (`workpad archive`): a page that did its job leaves the live pages, and what
 * was answered on it stays readable without a server. Its file goes to `.workpad/archive/`, as
 * the page's markdown with what happened on it written after: each form's answers with when they
 * came (forms are the core's), then what each plugin makes of its own events there (a chat's
 * messages, the comments: `Plugin.archive`). Then its events leave the log, as `destroy` does.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin, WpEvent } from './define.ts'
import { isQuestionName } from './status.ts'
import { pruneWithRaw, readEvents } from './events.ts'
import { climbs, within } from './paths.ts'

/** When it came, to the minute, in UTC: `2026-11-26 10:14`. */
export const when = (e: WpEvent) => e.ts.slice(0, 16).replace('T', ' ')

/** A list item: its head, then text on the lines under it, indented to stay in the item. */
export const item = (head: string, text = '') =>
  `- ${head}${text.trim() ? `\n\n${text.trim().replace(/^/gm, '  ')}` : ''}`

/** One answer to a form: when it came, then a list of its fields as given, and the button when it was another than Send. */
function answer(e: WpEvent) {
  // a key with a colon is no field's (field names have none): something workpad or a plugin added
  const own = Object.entries(e.data).filter(([k]) => !k.includes(':'))
  const fields = own
    .filter(([, v]) => v != null && v !== '' && v !== false && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => {
      const value = Array.isArray(v) ? v.join(', ') : v === true ? 'yes' : String(v)
      return value.includes('\n') ? null : `${k}: ${value}`
    })
    .filter((f): f is string => f != null)
  const long = own.filter(([, v]) => typeof v === 'string' && v.includes('\n'))
  const button = e.action && !['Send', 'Submit'].includes(e.action) ? [`(${e.action})`] : []
  const lines = [...fields, ...button].map(f => item(f))
  const longs = long.map(([k, v]) => `${k}:\n\n${v}`)
  if (!lines.length && !longs.length) return item(`${when(e)}: sent`)
  return item(when(e), [lines.join('\n'), ...longs].filter(Boolean).join('\n\n'))
}

/** The forms' answers: the reader's events of a question's type, by form, in the order they came. */
function answers(events: WpEvent[]) {
  const byForm = new Map<string, WpEvent[]>()
  for (const e of events)
    if (isQuestionName(e.type) && e.from !== 'cli') byForm.set(e.type, [...(byForm.get(e.type) ?? []), e])
  if (!byForm.size) return ''
  return ['## Answers', ...[...byForm].map(([form, list]) => `### ${form}\n\n${list.map(answer).join('\n')}`)].join(
    '\n\n',
  )
}

/**
 * The archived page: its markdown, then what was answered on it. `source` null: its file was gone
 * and its text not known (a page removed by hand, gone.ts), so a heading stands in for it.
 */
export async function archived(options: {
  page: string
  source: string | null
  events: WpEvent[]
  plugins: Plugin[]
  at?: Date
}): Promise<string> {
  const { page, source, events, plugins, at = new Date() } = options
  const parts = [answers(events)]
  for (const p of plugins) if (p.archive) parts.push((await p.archive(events))?.trim() ?? '')
  const said = parts.filter(Boolean)
  return [
    source?.trim()
      ? source.trimEnd()
      : `# ${page}\n\nIts file was gone when it was archived: what was answered on it is kept, its text is not.`,
    '---',
    `# Archived`,
    `The page \`${page}\`, archived ${at.toISOString().slice(0, 16).replace('T', ' ')} (UTC), with what was answered on it.`,
    ...(said.length ? said : ['Nothing was answered on it.']),
  ]
    .filter(Boolean)
    .join('\n\n')
    .concat('\n')
}

/**
 * Where an archived page goes: `.workpad/archive/<page>-<date>.md`, `-2` and on for another that
 * day. Never outside that folder: a page id with `..` (refused where pages are named, but a log can
 * be written by hand) is an error, not a file elsewhere.
 */
export function archiveFile(wp: string, page: string, at = new Date()) {
  const dir = path.join(wp, 'archive')
  const base = path.join(dir, `${page}-${at.toISOString().slice(0, 10)}`)
  if (climbs(page) || !within(base, dir)) throw new Error(`${JSON.stringify(page)} is no page id: it would be archived outside ${dir}`)
  let file = `${base}.md`
  for (let n = 2; fs.existsSync(file); n++) file = `${base}-${n}.md`
  return file
}

/**
 * Archive page `page` (`workpad archive`, and a page whose file went: gone.ts): written to
 * `.workpad/archive/` with what was answered on it, then its events taken out of the log. The
 * page's file is the caller's: this neither reads nor removes it. `source` null: its text isn't
 * known. Returns the archive's file, and the events taken out, as on the page now and as written.
 */
export async function archivePage(options: {
  wp: string
  eventsFile: string
  page: string
  source: string | null
  plugins: Plugin[]
  at?: Date
}): Promise<{ file: string; events: WpEvent[]; raw: WpEvent[] }> {
  const { wp, eventsFile, page, source, plugins, at = new Date() } = options
  const file = archiveFile(wp, page, at)
  const events = readEvents(eventsFile).filter(e => e.page === page)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, await archived({ page, source, events, plugins, at }))
  return { file, ...pruneWithRaw(eventsFile, page) }
}
