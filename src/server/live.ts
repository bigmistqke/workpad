/**
 * Live changes: which tabs show which page, and telling them what changed.
 *
 * The core's live channel (live.ts) says which page a tab shows with `follow`: the page's folder is
 * watched from then on (watching.ts), and the tabs counted (what `workpad scroll` and `workpad new`
 * say they reached). A page, the log or a served file changing is told here.
 */
import fs from 'node:fs'
import type { WpEvent } from '../define.ts'
import { readEvents } from '../events.ts'
import { MOVED } from '../moves.ts'
import { isRepoId } from '../site.ts'
import type { ServerContext } from './context.ts'

export interface LiveDeps {
  /** a page of the project changed, or its log grew: the root's server's overview follows it */
  onChange?: () => void
  /** look again at which pages no one follows (listening.ts) */
  lookAgain(): void
  /** watch the folder of page `id` (watching.ts) */
  watchPage(id: string): void
  /** keep what repository file `id` was, to tell a change a watch missed (watching.ts) */
  followFile(id: string): void
  /** the page an id names now (moves.ts) */
  nowId(id: string, log: WpEvent[]): string
  /** take the agents' names and who follows what from the log: whether they changed (listening.ts) */
  whoChanged(log: WpEvent[]): boolean
  /** the address a file of the project is served at, if any (site.ts) */
  urlOf(abs: string): string | null
  /** forget the chat messages rendered (messages.ts) */
  forgetMessages(): void
}

/** A tab showing a page, or (dir) the list of pages under it. */
interface Follower {
  page: string
  dir: boolean
}

export function createLive({ project, tell }: ServerContext, deps: LiveDeps) {
  const followers = new Set<Follower>()
  function followPage(page: string, { dir = false }: { dir?: boolean } = {}): () => void {
    const tab: Follower = { page, dir }
    if (isRepoId(page)) deps.followFile(page)
    else if (!page.startsWith('_/')) deps.watchPage(page)
    followers.add(tab)
    return () => void followers.delete(tab)
  }
  /** How many tabs show page `id` itself (not a list that holds it). */
  const tabsOn = (id: string) => [...followers].filter(t => !t.dir && (t.page === id || t.page + '/index' === id)).length
  /** How many tabs show anything but page `id`: a list of pages, or another page. */
  const tabsNotOn = (id: string) => [...followers].filter(t => t.dir || (t.page !== id && t.page + '/index' !== id)).length

  function pageChanged(id: string) {
    deps.onChange?.()
    deps.lookAgain()
    tell({ type: 'change', pad: id })
  }

  // The log's lines as last read for the tabs: what changed since (lines added, an agent's event
  // edited in place) is told to the tabs of the pages those events are on (`events`), and to the
  // others only that something changed elsewhere (`status`).
  const logLines = () => {
    let text: string
    try {
      text = fs.readFileSync(project.eventsFile, 'utf8')
    } catch {
      return []
    }
    // a line still being written is told once it is whole
    return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').slice(0, -1)
  }
  let logSeen = logLines()
  function logChanged() {
    const log = readEvents(project.eventsFile)
    // an agent named itself, or follows a page anew: the pages' lists of who listens say so
    if (deps.whoChanged(log)) tell({ type: 'listeners' })
    const before = logSeen
    const lines = (logSeen = logLines())
    // shorter: written anew (events taken out), every tab
    if (lines.length < before.length) return tell({ type: 'events' })
    const changed: WpEvent[] = []
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === before[i] || !lines[i]!.trim()) continue
      try {
        changed.push(JSON.parse(lines[i]!))
      } catch {
        return tell({ type: 'events' })
      }
    }
    if (!changed.length) return
    const concerned = new Set<string>()
    for (const e of changed) {
      // an event of no page (an agent's name, a role): every page may show it
      if (!e.pad) return tell({ type: 'events' })
      concerned.add(e.pad)
      concerned.add(deps.nowId(e.pad, log))
      // a page that moved: its tabs at the old address hear it too
      if (e.type === MOVED && typeof e.data?.from === 'string') concerned.add(e.data.from)
    }
    tell({ type: 'events', pads: [...concerned] })
    // a served file is a page once the log names it (site.ts, pages): the unfollowed pages may grow
    if (changed.some(e => isRepoId(e.pad))) deps.lookAgain()
  }

  // A file beside the pages that is no page changed (a framed .html, the .css or .js it loads): the
  // open pages hear its address, `files` { urls }, and a frame that shows it loads again (the iframe
  // plugin's client.ts). A burst of writes (an agent's, an editor's save) is told once.
  const changedFiles = new Set<string>()
  let filesTimer: ReturnType<typeof setTimeout> | undefined
  function servedFileChanged(abs: string) {
    const url = deps.urlOf(abs)
    if (!url) return
    // a message may show it (an image, a framed page): rendered anew
    deps.forgetMessages()
    changedFiles.add(url)
    clearTimeout(filesTimer)
    filesTimer = setTimeout(() => {
      const urls = [...changedFiles]
      changedFiles.clear()
      tell({ type: 'files', urls })
    }, 100)
  }

  return { followPage, tabsOn, tabsNotOn, pageChanged, logChanged, servedFileChanged }
}
