/** The `workpad agent` command: how an agent session connects to the board and hears its answers. */
import { appendEvent, readEvents, NAME, namesOf, rewrite, subscriptions, UNSUBSCRIBE } from '../events.ts'
import { checkRole, hearing, heardText, parseValues } from '../roles.ts'
import { projectToken } from '../auth.ts'
import { answersFor, waitingOpen, whose } from '../status.ts'
import { listen } from '../listen.ts'
import { lastTurnEnd } from '../turns.ts'
import { backlogText } from '../agents.ts'
import { channelOf, requestMove } from '../channel-moves.ts'
import { timer } from '../timers.ts'
import type { Listener, PageStatus } from '../define.ts'
import { pageNow, running } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const exit: (code: number) => never = c.exit
  const {
    first,
    opts,
    positionals,
    start,
    pagesGiven,
    needProject,
    ensureServer,
    api,
    projectConfig,
    rolesOf,
    hearingIn,
    whoAmI,
  } = c

  /** The longest `workpad agent ping --wait` waits, turn or no turn: a background process never lingers. */
  const MAX_WAIT = 30 * 60_000

  /** How long a channel asked to move to a board has to come there, in seconds (the server pings it then). */
  const MOVE_WITHIN = 60

  /** What `workpad agent ping` says it did: pinged the session's channel, which moves here from `from`. */
  const pingedText = (from: string | null) =>
    from
      ? `pinged this session’s channel, which moves to this board from the one of ${from}: that board's answers no longer come to you`
      : 'pinged this session’s channel'

  // Who you are on the boards (your id: --agent, WORKPAD_AGENT, or the session a plugin names),
  // and what goes with it: the name you give yourself, who else is around, and whether a plugin's
  // channel reaches you.
  const proj = needProject()
  const [sub, arg] = positionals
  const me = await whoAmI(proj)
  const nobody = () =>
    new Error(
      'nobody here: say who with --agent or WORKPAD_AGENT (or a plugin of the config names the session: claude(), opencode())',
    )
  if (!sub) {
    // who you are
    if (!me) throw nobody()
    const name = namesOf(readEvents(proj.eventsFile)).get(me)
    console.log(name ? `${name} (${me})` : `${me} (no name: workpad agent name <name>)`)
    return
  }
  if (sub === 'name') {
    // One name per agent, on no page: the one before goes, so they don't pile up; --clear drops it
    if (!me) throw nobody()
    if (!arg && !opts.clear) throw new Error('usage: workpad agent name <name> | --clear')
    rewrite(proj.eventsFile, e => (e.type === NAME && e.by === me ? null : e))
    if (opts.clear) console.log(`${me} has no name now`)
    else {
      appendEvent(proj.eventsFile, { page: '', type: NAME, data: { name: arg } }, 'cli', me)
      console.log(`${me} is ${arg} now`)
    }
    return
  }
  if (sub === 'list') {
    // everyone the board knows: who named itself, is subscribed to a page, wrote something, or
    // listens now
    const events = readEvents(proj.eventsFile)
    const names = namesOf(events)
    const heard = hearing(events, await rolesOf(proj))
    const subscribed = new Map<string, string[]>()
    const seen = new Set<string>()
    for (const e of events) if (e.by) seen.add(e.by)
    for (const e of subscriptions(events))
      subscribed.set(e.by!, [
        ...(subscribed.get(e.by!) ?? []),
        e.data?.unfollowed ? 'the pages no one follows (through its channel)' : e.page || 'every page',
      ])
    const listening = new Map<string, string[]>()
    const base = await running(proj)
    if (base)
      for (const l of (await (await fetch(`${base}/api/wp/listeners`)).json()) as Listener[])
        if (l.agent) {
          seen.add(l.agent)
          listening.set(l.agent, [...(listening.get(l.agent) ?? []), l.page || 'every page'])
        }
    if (!seen.size) {
      console.log('no agents on this board yet')
      return
    }
    for (const id of seen) {
      const who = `${names.get(id) ?? id}${names.has(id) ? ` (${id})` : ''}${id === me ? ' · you' : ''}`
      console.log(who)
      const r = heard.role(id)
      if (r)
        console.log(
          r.role === null
            ? '  no role: hears every page, also those made later'
            : `  role ${r.role}${
                Object.keys(r.values).length
                  ? ` (${Object.entries(r.values)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ')})`
                  : ''
              }: hears ${heardText(heard.entries(id) ?? [])}`,
        )
      if (subscribed.has(id)) console.log(`  subscribed: ${[...new Set(subscribed.get(id))].join(', ')}`)
      if (listening.has(id)) console.log(`  listening: ${[...new Set(listening.get(id))].join(', ')}`)
      // subscribed and not listening: gone, or between turns; one that is gone is taken off with unsubscribe
      else if (subscribed.has(id) && base)
        console.log(`  not listening now (gone? \`workpad agent unsubscribe ${id}\` takes it off its pages)`)
    }
    return
  }
  if (sub === 'unsubscribe') {
    // An agent's subscriptions, taken off: one gone for good (a relay that stopped) stays a
    // subscriber of its pages otherwise. By its id or its name; the pages named, else all
    if (!arg) throw new Error('usage: workpad agent unsubscribe <agent> [--page <page>…]')
    const events = readEvents(proj.eventsFile)
    const byName = [...namesOf(events)].find(([, name]) => name === arg)?.[0]
    const agent = subscriptions(events).some(e => e.by === arg) ? arg : (byName ?? arg)
    const mine = subscriptions(events).filter(e => e.by === agent)
    const role = hearing(events).role(agent)
    if (!mine.length && (pagesGiven.length || !role)) throw new Error(`${arg} is subscribed to no page here`)
    const pages = [...new Set(pagesGiven.map(p => pageNow(proj, p)))]
    for (const page of pages)
      if (!mine.some(e => e.page === page))
        throw new Error(
          `${arg} isn't subscribed to ${page}: its pages are ${mine.map(e => e.page || 'every page').join(', ')}`,
        )
    if (pages.length)
      for (const page of pages)
        appendEvent(proj.eventsFile, { page: '', type: UNSUBSCRIBE, data: { agent, page } }, 'cli', me)
    else appendEvent(proj.eventsFile, { page: '', type: UNSUBSCRIBE, data: { agent } }, 'cli', me)
    const off = pages.length ? pages : [...new Set(mine.map(e => e.page || 'every page'))]
    if (off.length) console.log(`${arg} is off ${off.length === 1 ? off[0] : `${off.length} pages: ${off.join(', ')}`}`)
    // its role goes with all of them: it hears nothing more here until its next ping
    if (!pages.length && role) console.log(`${arg} has no role now${role.role ? ` (was ${role.role})` : ''}`)
    return
  }
  if (sub === 'ping') {
    // Does what a plugin pushes reach you? Without a code: ping your channels, which push a pong
    // with a code into the session; with the code from the pong: confirm it came
    // With --role (or WORKPAD_ROLE), and its values (--set name=value, WORKPAD_SET): what you hear
    // from now on (roles.ts). Without, a confirmed channel hears every page
    const code = arg
    if (!code && !me) throw nobody()
    const role = (opts.role as string | undefined) || process.env.WORKPAD_ROLE || null
    const values = parseValues((opts.set as string[] | undefined) ?? [], process.env.WORKPAD_SET)
    if (role) {
      // a config that fails to load names no roles: say why, not that there are none
      const { roles, errors } = await projectConfig(proj)
      if (errors.length) throw new Error(`the config failed to load: ${(errors[0] as Error)?.message ?? errors[0]}`)
      checkRole(roles, role, values)
    } else checkRole(new Map(), null, values)
    const base = await ensureServer()
    const pinged = Date.now()
    const ask = (extra: object = {}) =>
      fetch(`${base}/api/wp/ping`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-workpad-token': projectToken(proj.wp) },
        body: JSON.stringify({ ...(code ? { code } : { session: me }), ...(role && { role, values }), ...extra }),
      })
    let res = await ask()
    let body = (await res.json()) as {
      sent?: number
      awaited?: boolean
      confirmed?: boolean
      error?: string
      agent?: string
    }
    // No channel of this session's here, and one serving another board (`workpad -C <folder>
    // agent ping`, or back home): it is asked to move here (src/channel-moves.ts), and pinged once
    // its line comes, as the session start's ping is
    const away = !code && res.ok && !body.sent && !body.confirmed ? channelOf(me!) : null
    const moving = away && away.dir !== proj.dir ? away.dir : null
    if (away) {
      // one on its way here already (a ping before this one moved it) is waited for too
      if (moving) requestMove(me!, proj.dir)
      res = await ask({ within: MOVE_WITHIN })
      body = await res.json()
    }
    // a code no ping waits for any more, on a session whose channel is confirmed: the Stop hook
    // confirmed it already, by the pong in the conversation (plugins/claude)
    if (!res.ok && code && me) {
      const channels = (await api('/api/wp/channels')) as { session: string; confirmed: boolean }[]
      if (channels.some(c => c.session === me && c.confirmed)) {
        console.log('confirmed already: answers on your pages come to you, as the pong did.')
        return
      }
    }
    if (!res.ok)
      throw new Error(
        code
          ? `${body.error ?? res.statusText}: \`workpad agent ping\` sends a new one`
          : (body.error ?? res.statusText),
      )
    const who = body.agent ?? me
    // which pages that covers: what the agent hears (its role, or every page), the pages heard
    // now, and those with something waiting it doesn't hear, so "your pages" isn't taken for every page
    const covers = async () => {
      if (!who) return ''
      const pages = (await api('/api/wp/status')) as PageStatus[]
      const heard = await hearingIn(proj)
      const r = heard.role(who)
      const mine = pages.filter(p => p.subscribers.includes(who)).map(p => p.page)
      const others = pages
        .filter(p => !p.subscribers.includes(who) && (waitingOpen(p).length || answersFor(p, 'unreceived').length))
        .map(p => p.page)
      const what = !r
        ? 'the pages you made, showed, checked or listened on'
        : r.role === null
          ? 'every page, also those made later'
          : `what your role ${r.role}${
              Object.keys(r.values).length
                ? ` (${Object.entries(r.values)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(', ')})`
                : ''
            } hears: ${heardText(heard.entries(who) ?? [])}`
      // what earlier sessions left waiting on the pages it hears only from now on: said, not pushed
      const backlog = backlogText(pages, readEvents(proj.eventsFile), heard, who)
      return [
        ` You hear ${what}: ${mine.length} page${mine.length === 1 ? '' : 's'} now${mine.length ? `: ${mine.join(', ')}` : ''}.`,
        others.length
          ? ` Not yours, with questions waiting: ${others.join(', ')}. \`workpad listen --channel --page <page>\` takes one on.`
          : '',
        backlog ? `\n${backlog}` : '',
      ].join('')
    }
    if (code) console.log(`confirmed: answers on your pages come to you now, as the pong did.${await covers()}`)
    else if (body.confirmed)
      console.log(`answers on your pages come to you already, through this session’s channel.${await covers()}`)
    else if ((body.sent || body.awaited) && opts.wait) {
      // run in the background: it ends, and so wakes the agent, when the pong it pushed is confirmed,
      // or when none came in time: then nothing brings answers here, and the agent listens instead.
      // The pong can't come before the session's turn ends, and the agent works on meanwhile: so
      // the timeout counts from the first turn end after the ping, as its plugin's hook records it
      // (turns.ts). A session whose turn ends aren't recorded counts from the ping. Either way it
      // gives up after MAX_WAIT, so it never lingers.
      console.log(`${pingedText(moving)}: a pong comes to you as a message; confirm it with the command it names`)
      const timeout = opts.timeout ? Number(opts.timeout) * 1000 : 120_000
      const giveUp = pinged + MAX_WAIT
      const secs = `${Math.round(timeout / 1000)} s`
      /** the first turn end after the ping, once seen: the one a pong would have come at */
      let ended: number | null = null
      const poll = timer('pingPoll')
      for (;;) {
        await new Promise(r => setTimeout(r, poll))
        const channels = (await api('/api/wp/channels')) as { session: string | null; confirmed: boolean }[]
        if (channels.some(c => c.session === me && c.confirmed)) {
          console.log(`confirmed: answers on your pages come to you now.${await covers()}`)
          exit(0)
        }
        const turns = lastTurnEnd(proj.wp, me!)
        if (ended === null && turns?.ended != null && turns.ended >= pinged) ended = turns.ended
        const why =
          Date.now() >= giveUp
            ? `no pong came within ${MAX_WAIT / 60_000} minutes`
            : ended !== null && Date.now() >= ended + timeout
              ? `no pong came within ${secs} after your turn ended`
              : !turns && Date.now() >= pinged + timeout
                ? `no pong came within ${secs}`
                : null
        if (why) {
          console.log(
            `${why}: nothing brings answers here. Listen for them (\`workpad listen --wait --page <file>\` in the background), and in Claude Code tell the user what \`workpad claude doctor\` says is wrong`,
          )
          exit(1)
        }
      }
    } else if (body.sent || body.awaited)
      console.log(
        `${pingedText(moving)}: a pong comes to you as a message, the way answers will, with the command that confirms it. It may only come once your turn has ended, so start no listen yet. Run \`workpad agent ping --wait\` in the background instead, and it ends when you confirmed the pong or when none came: then listen`,
      )
    else {
      console.log(
        'nothing brings answers to this session: listen for them (`workpad listen --wait --page <file>` in the background)',
      )
      exit(1)
    }
    return
  }
  throw new Error(
    'usage: workpad agent [name <name> | name --clear | list | unsubscribe <agent> [--page <p>…] | ping [<code> | --wait [--timeout <s>]]]',
  )
}
