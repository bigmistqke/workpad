/** The `workpad listen` command: waits for what readers do on pages and prints it. */
import { project as projectAt, type Project } from '../config.ts'
import {
  appendEvent,
  read,
  readEvents,
  handledIds,
  handle,
  handOut,
  SUBSCRIBE,
  type EventFilter,
  forAgent,
  receivedBy,
  agentsMessage,
  takesUnfollowed,
} from '../events.ts'
import { hearing } from '../roles.ts'
import { isShared, sharedServer } from '../running.ts'
import { machineServerFile, matchesRoot, readMachineConfig } from '../entries.ts'
import { chatsToReply, toHandle, waitingOpen, whose } from '../status.ts'
import { everyProject, listen } from '../listen.ts'
import { turnStart } from '../turns.ts'
import { talkedForms, talkedMark } from '../agents.ts'
import type { PadStatus, WpEvent } from '../define.ts'
import { pageNow, running, isRemotePage, relFile, subscribe } from './helpers.ts'
import { quitWhenNewer } from '../write-guard.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  let unwatch = () => {}
  const exit = (code: number): never => {
    unwatch()
    return c.exit(code)
  }
  /**
   * For a listen that runs on: a project migrated past this code meanwhile (src/write-guard.ts) ends
   * it, saying why, rather than have it hand out on and fail to mark what it handed out.
   */
  const watchVersions = (proj: Project) => {
    unwatch = quitWhenNewer(proj.wp, reason => {
      console.error(`workpad: ${reason}`)
      exit(1)
    })
  }
  const {
    first,
    opts,
    project,
    pagesGiven,
    needProject,
    filter,
    needServer,
    remoteCall,
    api,
    projectConfig,
    liveForAgent,
    whoAmIWithSession,
    status,
    holdUnfollowed,
  } = c

  /**
   * `workpad listen --channel`: the pages (each --pad, else every page of the project, also those
   * made later) become this session's, and its channel brings their answers from its next round, also
   * those waiting now: so nothing is printed here, which would hand them out twice. Only for a session
   * whose channel is confirmed (`workpad agent ping`); else nothing is taken on. A page it heard only
   * from its confirm on (Hearing.fresh) is its own now: the channel catches up with what waited there.
   */
  async function channelListen(proj: Project, who: string | null) {
    const agent = await confirmedChannel(who)
    // a remote's pages (`mini:rg/develop/workpad-dev`): the shared server relays them to the channel
    // (src/remote-relay.ts), what comes from now on; the session follows them as its own, here
    const remote = [...new Set(pagesGiven.filter(isRemotePage))]
    for (const name of remote) {
      const found = (await remoteCall(proj, `pad?pad=${encodeURIComponent(name)}`)) as {
        name: string
        project: string
      }
      subscribe(proj, found.name, agent, { channel: true })
      console.log(
        `the channel brings the answers on ${found.name} (pad ${found.name.slice(found.name.lastIndexOf('/') + 1)} of ${found.project}, relayed by the shared server) as they come: reply there with \`workpad append --pad ${found.name} …\`, \`workpad handled <id> --pad ${found.name}\``,
      )
    }
    if (remote.length && remote.length === pagesGiven.length) return
    const pages = [...new Set(pagesGiven.filter(p => !isRemotePage(p)).map(p => pageNow(proj, p)))]
    // taken on through the channel: it brings what is new, and the reader's answers still waiting;
    // what other agents said before is not brought (a catch-up: HandOutOptions.catchUp)
    for (const page of pages.length ? pages : ['']) subscribe(proj, page, agent, { channel: true })
    const { events } = read(proj.eventsFile)
    const { handedOut } = await projectConfig(proj)
    const isForAgent = forAgent(handedOut)
    const handled = handledIds(events)
    const had = receivedBy(events, agent)
    const on = (page: string) => !pages.length || pages.some(p => page === p || page.startsWith(`${p}/`))
    const skipped = events.filter(
      e =>
        agentsMessage(e) &&
        !!e.by &&
        e.by !== agent &&
        e.session !== agent &&
        isForAgent(e.type) &&
        !handled.has(e.id) &&
        !had.has(e.id) &&
        on(e.pad),
    )
    const where = pages.length ? pages.join(', ') : 'every pad, also those made later'
    console.log(`the channel brings the answers on ${where}: your answers waiting there first, then each as it comes`)
    if (skipped.length) {
      const at = [...new Set(skipped.map(e => e.pad))]
      console.log(
        `${skipped.length} earlier message${skipped.length === 1 ? '' : 's'} from other agents not brought (on ${at.join(', ')}): \`workpad thread <id>\` or \`workpad events --pad <pad>\` reads them`,
      )
    }
  }

  /** `agent`, when a confirmed channel brings answers to it; else the command ends saying so. */
  async function confirmedChannel(agent: string | null): Promise<string> {
    if (!agent) throw new Error('--channel needs a session: no --agent, WORKPAD_AGENT or plugin session names one')
    const channels = (await api('/api/wp/channels')) as { session: string; confirmed: boolean }[]
    if (!channels.some(c => c.session === agent && c.confirmed)) {
      console.error(
        'workpad: no confirmed channel brings answers to this session: run `workpad agent ping` and confirm its pong, or listen without --channel',
      )
      exit(1)
    }
    return agent
  }

  /**
   * `workpad listen --unfollowed`: the reader's answers on the pages no one follows, one line each, as
   * they come; with --wait all there are, or with none the first to come, and it stops. Under the
   * shared server each line says where it is (`project`, `url`).
   */
  async function unfollowedListen(proj: Project, type: string | null, agent: string | null) {
    watchVersions(proj)
    if (opts.timeout && opts.wait)
      setTimeout(
        () => {
          console.error('timeout')
          exit(2)
        },
        Number(opts.timeout) * 1000,
      )
    let printed = 0
    // the first pages had what waited on them handed out: a --wait stops at the next one now
    let following = false
    let ending = false
    // after the last one is marked received, which follows printing it
    const end = () => {
      if (ending) return
      ending = true
      setImmediate(() => exit(0))
    }
    await holdUnfollowed(proj, {
      at: () => needServer().catch(() => null),
      agent,
      type,
      onEvent: (e, again, from) => {
        console.log(JSON.stringify({ ...e, ...(again && { again: true }), ...from }))
        printed++
        if (opts.wait && following) end()
      },
      onFirst: () => {
        following = true
        if (opts.wait && printed) end()
      },
    })
    // keeps the command running: the connection does not
    setInterval(() => {}, 1 << 30)
  }

  /**
   * `workpad listen --unfollowed --channel`: the session's confirmed channel takes the pages no one
   * follows, for as long as it runs; none becomes the session's (status.ts, takesUnfollowed).
   */
  async function channelUnfollowed(proj: Project, agent: string | null) {
    const me = await confirmedChannel(agent)
    if (!takesUnfollowed(readEvents(proj.eventsFile), me))
      appendEvent(proj.eventsFile, { pad: '', type: SUBSCRIBE, data: { channel: true, unfollowed: true } }, 'cli', me)
    const entry = isShared(proj) ? matchesRoot(readMachineConfig()!, proj.dir) : null
    console.log(
      `the channel brings the answers on the pads no one follows${entry ? `, in every project of ${entry}` : ''}: those waiting there first, then each as it comes; a pad drops out while someone else follows it`,
    )
  }

  /**
   * A listen over the whole root: every page of each of its projects, from each project's own log, each
   * event with the project it is from (`project`, its folder) and its page's `url`. Any number run.
   * Without a shared server running it waits for one, as any listen does. Projects that appear
   * meanwhile are followed too.
   */
  async function entryListen(entry: string, f: EventFilter, agent: string | null, aliases: ReadonlySet<string>) {
    watchVersions(proj)
    const file = machineServerFile()
    // across projects as they come: with --wait it stops at the first
    const count = opts.wait ? 1 : Infinity
    const done = new AbortController()
    let total = 0
    // after the last event is recorded as received, which follows handing it out
    done.signal.addEventListener('abort', () => setImmediate(() => exit(0)))
    if (opts.timeout && opts.wait)
      setTimeout(
        () => {
          console.error('timeout')
          exit(2)
        },
        Number(opts.timeout) * 1000,
      )
    let origin = ''
    const page = (id: string) => id.split('/').map(encodeURIComponent).join('/')
    // a hand-out per project of the root, as the shared server names them, each event with its
    // project and its page's address
    const update = everyProject((p, signal) => {
      const proj = projectAt(p.dir)
      if (!proj) return
      void liveForAgent(proj, signal).then(isForAgent =>
        handOut(
          proj.eventsFile,
          { type: f.type },
          e => {
            console.log(JSON.stringify({ ...e, project: p.dir, url: `${origin}${p.base}/${page(e.pad)}` }))
            if (++total >= count) done.abort()
          },
          { forAgent: isForAgent, agent, aliases, signal: AbortSignal.any([signal, done.signal]) },
        ),
      )
    })
    // held at the shared server for as long as this runs (again after a restart)
    await listen({
      at: async () => {
        origin = (await sharedServer(file))?.origin ?? ''
        return origin || null
      },
      query: { server: entry, ...(f.type ? { type: f.type } : {}), ...(agent ? { agent } : {}) },
      onSnapshot: update,
    })
    // keeps the command running: the connection does not
    setInterval(() => {}, 1 << 30)
  }

  // What happens on the pages for this identity (who runs it: --agent, WORKPAD_AGENT, a plugin's
  // session): the reader's answers and other agents' events, never its own; also those from
  // before; of the plugins' events, those they declare for an agent (see handOut). One it received
  // before and still not handled comes again, marked `"again": true`. It prints each as it comes
  // and runs on; with --wait it prints all there are and stops, or with none, the first to come;
  // with --channel it hands the pages over to the session's channel and stops. Any number listen
  // on a page, each hearing everything. Without --pad: every page (in a project of the machine's
  // entries, every page of the entry). With --unfollowed: the pages no live session follows, for a
  // coordinator (holdUnfollowed).
  const proj = needProject()
  const f = filter()
  const { me: agent, session } = await whoAmIWithSession(proj)
  // what it wrote in its session, when WORKPAD_AGENT or --agent names it, is its own too
  const aliases = new Set(session ? [session] : [])
  if (opts.follow)
    throw new Error('listen runs on by itself: --wait stops at the first answer, --channel hands over to the channel')
  if (opts.wait && opts.channel) throw new Error('listen takes --wait or --channel, not both')
  if (opts.timeout && !opts.wait) throw new Error('--timeout goes with --wait')
  if (opts.unfollowed) {
    if (pagesGiven.length) throw new Error('--unfollowed takes the pads no one follows: no --pad with it')
    if (opts.channel) await channelUnfollowed(proj, agent)
    else await unfollowedListen(proj, f.type ?? null, agent)
    return
  }
  if (opts.channel) {
    await channelListen(proj, agent)
    return
  }
  if (pagesGiven.some(isRemotePage))
    throw new Error(
      "a remote's pad is followed through the session's channel: `workpad listen --channel --pad <pad>`",
    )
  const entry = !f.page && isShared(proj) ? matchesRoot(readMachineConfig()!, proj.dir) : null
  if (entry) {
    await entryListen(entry, f, agent, aliases)
    return
  }
  watchVersions(proj)
  const isForAgent = await liveForAgent(proj)
  // the pages it listens on: each --pad, so an agent with several pages needs one listen; who
  // listens on a page is subscribed to it (once), so it outlasts this listen
  const pages = [...new Set(pagesGiven.map(p => pageNow(proj, p)))]
  for (const page of pages) subscribe(proj, page, agent)
  const queryFor = (page?: string) => ({
    ...(page ? { pad: page } : {}),
    ...(f.type ? { type: f.type } : {}),
    ...(agent ? { agent } : {}),
  })
  // one line each; one handed out before and still not handled says so. What it printed, and
  // when it started, tell the chats that talked within it (the reminder below)
  const started = Date.now()
  const printed = new Set<string>()
  const print = (e: WpEvent, again: boolean) => {
    printed.add(e.id)
    console.log(JSON.stringify(again ? { ...e, again: true } : e))
  }
  const at = () => needServer().catch(() => null)
  const options = { batch: !!opts.wait, forAgent: isForAgent, agent, aliases }
  if (opts.timeout && opts.wait)
    setTimeout(
      () => {
        console.error('timeout')
        exit(2)
      },
      Number(opts.timeout) * 1000,
    )
  // registered on each page (or on every page) before it reads the log
  await Promise.all(
    (pages.length ? pages : [undefined]).map(page => listen({ at, query: queryFor(page) }, { orNone: true })),
  )
  // several pages: what is on any of them (each with the pages below it, as one --pad)
  const given = pages.length > 1 ? { ...f, page: null, pages } : f
  void handOut(proj.eventsFile, given, print, options).then(async () => {
    // a listen ends with answers, and the agent acts on them. What is left needs it again, which
    // is easily forgotten: say so, right with the answers: the answers to handle (reply, or
    // workpad handled), the chats waiting for a reply, the questions still unanswered
    if (opts.wait && pages.length) {
      try {
        const statuses = (
          await Promise.all(pages.map(page => api(`/api/wp/status?pad=${encodeURIComponent(page)}`)))
        ).flat() as PadStatus[]
        // the open forms whose chat talked since the agent's last turn end, or within this listen
        const since = (agent ? turnStart(proj.wp, agent) : null) ?? started
        const log = readEvents(proj.eventsFile)
        const counts = (e: WpEvent) => printed.has(e.id) || Date.parse(e.ts) >= since
        for (const p of statuses) {
          const again = `\`workpad listen --wait --pad ${relFile(p.file)}\``
          // the reader's messages only by a reply: a chat's are its waiting chats below
          const { answers, comments } = toHandle(p)
          if (answers.length)
            console.error(
              `workpad: handle these on ${p.pad} once you acted on them: reply in their chat, or \`workpad handled ${answers.map(e => e.id).join(' ')}\`; until then each listen hands them out again`,
            )
          if (comments.length)
            console.error(
              `workpad: waiting for your reply on ${p.pad} in the thread of the comment${comments.length > 1 ? 's' : ''} ${comments.map(e => e.id).join(', ')}`,
            )
          const chats = chatsToReply(p)
          if (chats.length)
            console.error(
              `workpad: waiting for your reply on ${p.pad}: the chat${chats.length > 1 ? 's' : ''} ${chats.join(', ')}`,
            )
          if (waitingOpen(p).length)
            console.error(
              `workpad: still open on ${p.pad}: ${talkedMark(waitingOpen(p), talkedForms(log, p.pad, waitingOpen(p), counts))} → run ${again} again, in the background, once you've acted on this`,
            )
        }
      } catch {
        /* no status: the answers are what matters */
      }
    }
    exit(0)
  })
  return
}
