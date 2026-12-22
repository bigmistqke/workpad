/**
 * Decides what goes in which column of the shared server's overview, with no HTML or disk in it.
 *
 * The shared server's overview as columns, side by side (see the overview in DESIGN.md): what goes
 * in which column, with nothing of HTML or the disk in it. Two ways to lay the same projects out:
 * a column per state (what waits for the reader, what changed lately, the rest), the pages of every
 * project mixed; or a column per project, its pages under it. Projects without pages go in neither:
 * they are folded apart, at the end.
 */
import type { IndexPage, IndexProject, RemoteState } from '../define.ts'

/**
 * What Labels ▾ picks for the pads without a label, in the address (`?labels=job,(none)`) and the
 * browser's memory. A label is any trimmed word, so labelsOf (site.ts) leaves this one out: no
 * label can be it. NO_LABEL_SAID is how it reads on the menu, the button and the label view.
 */
export const NO_LABEL = '(none)'
export const NO_LABEL_SAID = 'No label'

/** A page changed this recently, with nothing waiting on it, is active; older, quiet. */
export const ACTIVE_FOR = 3 * 60 * 60 * 1000

/** What waits for the reader on a page: open questions, unread messages (`unreceived`, answers no agent received, wait for an agent: not counted in `total`). */
export interface Waiting {
  open: number
  unread: number
  unreceived: number
}

export const waitingOn = (p: IndexPage): Waiting => ({
  open: p.open.length,
  unread: p.unread,
  unreceived: p.unreceived,
})

/** What waits for the reader: not the answers no agent received, which wait for an agent. */
export const total = (w: Waiting): number => w.open + w.unread

/**
 * How much a card needs the reader: something waiting on it first, then the newest update (its file,
 * or an agent's message or question on it) first.
 */
export const byAttention = (a: Card, b: Card): number =>
  Number(total(b.waiting) > 0) - Number(total(a.waiting) > 0) || b.page.updated - a.page.updated

/** A page on the board, with the project it is in. */
export interface Card<P extends IndexProject = IndexProject> {
  page: IndexPage
  project: P
  waiting: Waiting
}

export interface StateColumns<P extends IndexProject = IndexProject> {
  /** something on it waits for the reader */
  waiting: Card<P>[]
  /** nothing waits, and it changed within `activeFor` */
  active: Card<P>[]
  quiet: Card<P>[]
}

/** Every project's pages by state, each column newest first. */
export function byState<P extends IndexProject>(
  projects: readonly P[],
  now: number,
  activeFor: number = ACTIVE_FOR,
): StateColumns<P> {
  const columns: StateColumns<P> = { waiting: [], active: [], quiet: [] }
  for (const project of projects)
    for (const page of project.pages) {
      const card = { page, project, waiting: waitingOn(page) }
      // a page with work running on it, or an answer waiting for an agent, is active, however long ago it last changed
      const column =
        total(card.waiting) > 0
          ? 'waiting'
          : page.tasks?.length || card.waiting.unreceived > 0 || now - page.updated <= activeFor
            ? 'active'
            : 'quiet'
      columns[column].push(card)
    }
  for (const cards of [columns.waiting, columns.active, columns.quiet]) cards.sort(byAttention)
  return columns
}

/** A project's column: its pages, newest first, and what waits on them all. */
export interface ProjectColumn<P extends IndexProject = IndexProject> {
  project: P
  cards: Card<P>[]
  waiting: Waiting
}

/** The projects with pages, a column each, the one changed last first. */
export function byProject<P extends IndexProject>(projects: readonly P[]): ProjectColumn<P>[] {
  return projects
    .filter(p => p.pages.length)
    .toSorted((a, b) => b.active - a.active)
    .map(project => {
      const cards = project.pages
        .map(page => ({ page, project, waiting: waitingOn(page) }))
        .sort(byAttention)
      const waiting = cards.reduce(
        (sum, c) => ({
          open: sum.open + c.waiting.open,
          unread: sum.unread + c.waiting.unread,
          unreceived: sum.unreceived + c.waiting.unreceived,
        }),
        { open: 0, unread: 0, unreceived: 0 },
      )
      return { project, cards, waiting }
    })
}

/** The projects without pages, folded at the end of either layout: by name. */
export function withoutPages<P extends IndexProject>(projects: readonly P[]): P[] {
  return projects.filter(p => !p.pages.length).toSorted((a, b) => a.label.localeCompare(b.label))
}

/**
 * A label's hue (0–359), from its name alone: the same word is the same colour on every card and
 * every board, with no list of labels to keep. FNV-1a over its UTF-16 code units, folded to a hue.
 */
export function labelHue(label: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193)
  return (h >>> 0) % 360
}

/** How far apart (degrees) two names' hues must be for spreadHues to tell them apart: 12 fit around the wheel. */
const HUE_GAP = 30

/**
 * A hue for each of `names`, spread so no two are alike: as a hashmap places keys. Each name hashes
 * to its own hue (labelHue); one that lands within HUE_GAP of a hue given to a name before it
 * probes on by the golden angle until it is clear, and past 12 names, where no hue is clear, it
 * takes the one farthest from all. In order: a name keeps its hue as long as the names before it
 * stay, so a name added at the end moves none of the others (the machine config's entries, in
 * their order).
 */
export function spreadHues(names: readonly string[]): Map<string, number> {
  const taken: number[] = []
  const hues = new Map<string, number>()
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  const nearest = (h: number) => Math.min(360, ...taken.map(t => distance(h, t)))
  for (const name of names) {
    if (hues.has(name)) continue
    let hue = labelHue(name)
    let best = hue
    for (let probe = 0; probe < 360 / HUE_GAP && nearest(hue) < HUE_GAP; probe++) {
      hue = Math.round((hue + 137.508) % 360)
      if (nearest(hue) > nearest(best)) best = hue
    }
    if (nearest(hue) < HUE_GAP) hue = best
    taken.push(hue)
    hues.set(name, hue)
  }
  return hues
}

/** A column of the view by label: the pages with that label (`label` null: those with none). */
export interface LabelColumn<P extends IndexProject = IndexProject> {
  label: string | null
  cards: Card<P>[]
}

/**
 * Every project's pages by label: a column per label in use, a page with two labels in both, the
 * pages without one in a column of their own at the end. The core gives a label no meaning: a
 * column is a word, the one with most pages first (then by name), its cards as in the others.
 */
export function byLabel<P extends IndexProject>(projects: readonly P[]): LabelColumn<P>[] {
  const columns = new Map<string, Card<P>[]>()
  const none: Card<P>[] = []
  for (const project of projects)
    for (const page of project.pages) {
      const card = { page, project, waiting: waitingOn(page) }
      if (!page.labels.length) none.push(card)
      for (const label of page.labels) {
        const cards = columns.get(label)
        if (cards) cards.push(card)
        else columns.set(label, [card])
      }
    }
  const labelled = [...columns]
    .toSorted(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
    .map(([label, cards]) => ({ label, cards: cards.sort(byAttention) }))
  return none.length ? [...labelled, { label: null, cards: none.sort(byAttention) }] : labelled
}

/** The labels in use on the projects' pages, as the filter lists them: most pages first, then by name. */
export const labelsInUse = (projects: readonly IndexProject[]): string[] =>
  byLabel(projects).flatMap(c => (c.label == null ? [] : [c.label]))

/** An entry of the machine config on the overview, as Entries ▾ lists it: its projects, and how its board stands when it is another machine's (an ssh entry). */
export interface BoardEntry {
  name: string
  projects: number
  remote?: RemoteState
}

/**
 * The entries the overview's projects are of, in the order they come, then the ssh entries with
 * no project listed yet (connecting, or never reached): each with its count, an ssh entry's state.
 */
export function entriesOf(projects: readonly IndexProject[], remotes: readonly RemoteState[] = []): BoardEntry[] {
  const entries = new Map<string, BoardEntry>()
  for (const p of projects) {
    const e = entries.get(p.entry)
    if (e) e.projects++
    else entries.set(p.entry, { name: p.entry, projects: 1 })
  }
  for (const r of remotes) {
    const e = entries.get(r.name)
    if (e) e.remote = r
    else entries.set(r.name, { name: r.name, projects: 0, remote: r })
  }
  return [...entries.values()]
}

/** A row of the overview's Servers menu: the root, or one remote. */
export interface BoardServer {
  /** `root`, or the remote's name: what the cards of its projects are told by */
  name: string
  /** how many pages it lists */
  pages: number
  remote?: RemoteState
}

/** The name of the root's row in the Servers menu: this server and the folders it serves itself. */
export const ROOT = 'root'

/**
 * The servers the overview lists: the root first, then each remote in the order the hub gives them,
 * a remote's state with its row. A remote with no project listed yet (connecting, never reached, no
 * local server running) is there too, with no pages.
 */
export function serversOf(projects: readonly IndexProject[], remotes: readonly RemoteState[] = []): BoardServer[] {
  const servers = new Map<string, BoardServer>([[ROOT, { name: ROOT, pages: 0 }]])
  for (const r of remotes) servers.set(r.name, { name: r.name, pages: 0, remote: r })
  for (const p of projects) {
    const s = servers.get(p.url != null ? p.entry : ROOT)
    if (s) s.pages += p.pages.length
  }
  return [...servers.values()]
}
