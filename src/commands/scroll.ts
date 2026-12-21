/** The `workpad scroll` command: scrolls the reader's page to an anchor. */
import { matches } from '../events.ts'
import { projectToken } from '../auth.ts'
import { pageNow } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const { positionals, needProject, needServer, api } = c

  // show the reader a place on a page they have open: every tab with it scrolls there
  const [target, ...where] = positionals
  const to = where.join(' ').trim()
  if (!target || !to) throw new Error('usage: workpad scroll <page|file> <heading, form name or text>')
  const proj = needProject()
  const id = pageNow(proj, target)
  const base = await needServer()
  // what the page shows, to say now when nothing on it matches
  const rendered = (await (
    await fetch(`${base}/api/wp/render?page=${encodeURIComponent(id)}`, {
      headers: { 'x-workpad-token': projectToken(proj.wp) },
    })
  )
    .json()
    .catch(() => null)) as { html?: string; data?: unknown } | null
  const text = (rendered?.html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
  const named = new RegExp(`<form[^>]*\\bname="${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(
    rendered?.html ?? '',
  )
  if (rendered && !named && !text.includes(to.replace(/\s+/g, ' ').toLowerCase())) {
    console.error(
      `workpad: nothing on ${id} matches ${JSON.stringify(to)} (a heading's text, a form's name, or text on the page)`,
    )
    exit(1)
  }
  const res = await fetch(`${base}/api/wp/scroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: id, to }),
  })
  const { tabs } = (await res.json()) as { tabs: number }
  if (!tabs) {
    // a tab may be open but not connected: a background tab connects again when it is shown, and
    // then scrolls there (the scroll is in the log)
    console.error(
      `workpad: no tab of ${id} is connected now; one that is open scrolls there once it is back (a background tab connects again when it is shown). \`workpad show ${target}\` prints its URL`,
    )
    exit(1)
  }
  console.log(`scrolled ${tabs} tab${tabs > 1 ? 's' : ''} of ${id} to ${JSON.stringify(to)}`)
  return
}
