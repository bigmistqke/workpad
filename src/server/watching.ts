/**
 * Watches the project's files, the pages' folders and the engine's own, and tells what changed.
 *
 * File watching: what in the project folder the server watches (setFiles, by its config's `files`),
 * the folders of the pages it serves, the files a config or a plugin is made of, and the engine's own
 * when it runs from source. A change is told on (live.ts), or reloads the config.
 */
import fs from 'node:fs'
import path from 'node:path'
import { engineChanged } from '../load.ts'
import { fileSignature, type createConfigLoader } from '../loader.ts'
import { FROM_SOURCE, PACKAGE_DIR } from '../package.ts'
import { RUNTIME } from '../document.ts'
import { inside, within } from '../site.ts'
import { watchGone } from '../gone.ts'
import { CONFIG_NAMES } from '../config.ts'
import { fileFilter, type FileFilter } from '../files.ts'
import type { ServerContext } from './context.ts'

/**
 * Watch a project's files folder by folder (each that can hold something shown, at any depth), not
 * a recursive watch per top-level folder: where a recursive watch costs a watch per folder below
 * it, whatever it holds (Linux's inotify). `$WORKPAD_WATCH`: `folders` or `recursive`, else by
 * platform. See setFiles.
 */
export const WATCH_BY_FOLDER = process.env.WORKPAD_WATCH
  ? process.env.WORKPAD_WATCH === 'folders'
  : process.platform !== 'darwin' && process.platform !== 'win32'

// The engine's own files, when it runs from source: what a config loads from it runs from source
// too (the plugins), and the browser code from its build (npm run dev). A change to
// either reloads what it is made of, like a project's own files.
const ENGINE_BUILD = path.join(PACKAGE_DIR, 'dist')
export const ENGINE_WATCHED = !FROM_SOURCE ? [] : [ENGINE_BUILD, ...['plugins'].map(d => path.join(PACKAGE_DIR, d))]

/**
 * A watch added drops what the others hadn't told yet: on macOS a process's watches share one stream
 * of the system's file events, and adding one starts that stream afresh, so a change made a moment
 * before (a config written just as a page opens) is never told. Each server in this process (one, or
 * the root's server's many) registers here how to catch up: after any watch is added, each looks at
 * what its watches cover against what it last knew, and acts on a difference as if a watch had told
 * it. Twice, as the stream is started afresh a moment after the watch is asked for.
 */
const catchUps = new Set<() => void>()
let catchUpTimers: ReturnType<typeof setTimeout>[] = []
const CATCH_UP_AFTER = [150, 600]

/** fs.watch, and every server of this process catching up shortly after (see catchUps). */
function addWatch(
  dir: string,
  options: fs.WatchOptions,
  fn: (event: fs.WatchEventType, name: string | Buffer | null) => void,
): fs.FSWatcher {
  const w = fs.watch(dir, options, fn)
  for (const t of catchUpTimers) clearTimeout(t)
  catchUpTimers = CATCH_UP_AFTER.map(ms => {
    const t = setTimeout(() => {
      for (const catchUp of catchUps) catchUp()
    }, ms)
    t.unref()
    return t
  })
  return w
}

export interface WatchingDeps {
  loader: ReturnType<typeof createConfigLoader>
  /** watch the project's files folder by folder, not recursively */
  watchByFolder: boolean
  /** how long a page's file is gone before its events are archived, in ms (gone.ts) */
  goneGrace?: number
  /** a page of the project changed, or its log grew: the root's server's overview follows it */
  onChange?: () => void
  /** the plugins' own folders in .workpad/ (plugins.ts): changes in them reload nothing */
  pluginDirs: ReadonlySet<string>
  /** whether a file is one the browser was served (browser-files.ts) */
  isAsset(file: string): boolean
  /** forget the chat messages rendered (messages.ts) */
  forgetMessages(): void
  /** what changed told on (live.ts) */
  pageChanged(id: string): void
  logChanged(): void
  servedFileChanged(abs: string): void
}

export function createWatching({ project, projectName, config, tell }: ServerContext, deps: WatchingDeps) {
  const { loader, watchByFolder, pluginDirs } = deps
  // what close() stops
  const watchers = new Set<fs.FSWatcher>()
  /** Watch `dir`, `fn` told the name of what changed in it. */
  const watch = (dir: string, options: fs.WatchOptions, fn: (name: string) => void) => {
    try {
      const w = addWatch(dir, options, (_evt, name) => {
        if (name) fn(String(name))
      })
      // an error later (the folder gone, the system out of watches) ends this watch, not the server
      w.on('error', err => {
        outOfWatches(err)
        w.close()
        watchers.delete(w)
      })
      watchers.add(w)
    } catch (err) {
      outOfWatches(err) /* else gone, or not built */
    }
  }
  // the system out of watches or open files (EMFILE, ENOSPC): said once, and what was asked goes unwatched
  let told = false
  const outOfWatches = (err: unknown) => {
    const code = (err as NodeJS.ErrnoException)?.code
    if (told || (code !== 'EMFILE' && code !== 'ENOSPC')) return
    told = true
    console.error(
      `workpad: ${project.dir}: out of watches (${code}); some of its files won't go live. Narrow the config's files, or raise the limit`,
    )
  }

  // A page whose file went another way than workpad's (rm, a checkout): its events archived once it
  // has been gone a while, and back when its file is (gone.ts). Told of the pages folder's changes by
  // fileChanged, this server's one watch over it. The log's change tells the tabs.
  const gone = watchGone(project, {
    grace: deps.goneGrace,
    plugins: async () => (await config()).plugins,
    say: line => console.log(`workpad: ${projectName()}: ${line}`),
  })

  /** A file in the project changed; `f` is its path relative to the project folder, with / separators. */
  function fileChanged(f: string) {
    const abs = path.join(project.dir, f)
    if (pagesSeen.has(abs)) pagesSeen.set(abs, fileSignature(abs))
    if (!f.startsWith('.workpad/') && !FILTER.shows(f)) return
    if (f.startsWith('.workpad/')) {
      const inner = f.slice('.workpad/'.length)
      if (inner === 'events.ndjson') {
        deps.onChange?.()
        return deps.logChanged()
      }
      // the pads folder, a pad in it or a folder of pads: made, changed or removed
      if (inner === 'pads' || inner.startsWith('pads/')) gone.changed(inner.slice('pads/'.length))
      if (inner.startsWith('pads/')) {
        if (inner.endsWith('.md')) deps.pageChanged(inner.slice('pads/'.length).replace(/\.md$/, ''))
        else deps.servedFileChanged(path.join(project.dir, f))
        return
      }
      // the config, what it imports, or a stylesheet or browser file of the project's (onSourceChange)
      return onSourceChange(abs)
    }
    // a file the config imports from outside .workpad/ (a plugin of the repository's own)
    if (configSource(abs)) onSourceChange(abs)
    if (!FILES) return
    // a repository file; its folder's listing shows it too
    deps.pageChanged(`-/${f}`)
    const parent = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
    deps.pageChanged(`-${parent ? '/' + parent : ''}`)
  }

  // With files on, the whole project folder is watched (repository views stay live); with files off,
  // only .workpad/, so a project in a large folder such as the home folder stays cheap. A folder
  // that holds nothing shown (node_modules, .git, what the config's `files` leaves out: src/files.ts)
  // is never watched: an install or a checkout changes thousands of files there that nothing shows.
  // How, by platform (watchByFolder): on Linux a recursive watch is one inotify watch per folder
  // below it, node_modules and nested checkouts' dependencies too (10 checkouts: 113,899 watches,
  // the first request blocked for minutes while they were set up), so each folder that can hold
  // something shown is watched on its own, at any depth, found without blocking, and one made later
  // too. On macOS a recursive watch is a single FSEvents stream, cheap however deep, and a watch
  // per folder would rebuild it at every one added: the project folder is watched without
  // recursing, each folder in it that can hold something shown recursively, and what is left out
  // deeper down (a package's own node_modules) is passed over (fileChanged), cheaply.
  // In .workpad/, by folder, only what the server reads: .workpad/ itself (the config, the log), the
  // pages folder and every folder below it, and the folders that hold the config's own files (a
  // local plugin's). Not its archive, its assets nor the plugins' own folders: on Linux, Node's
  // recursive watch is a watch on every folder and every file below (internal/fs/recursive_watch),
  // so .workpad/ whole was some 30 watches a project, most on files nothing reads.
  let FILES: boolean | null = null
  // which of the project's files are shown (the config's `files`, src/files.ts)
  let FILTER: FileFilter = fileFilter()
  // a watcher per folder watched, by its path in the project folder ('' the project folder itself)
  let projectWatchers = new Map<string, fs.FSWatcher>()
  // the folders in .workpad/ that hold the config's own files, and those above them (sourceFolders)
  let SOURCES: string[] = []
  // counts each setFiles: a walk still finding folders for an earlier one stops
  let watchRound = 0
  function setFiles(files: boolean, filter: FileFilter = fileFilter(), sources: string[] = []) {
    // the config's folders matter only when .workpad/ is watched by folder
    const sameSources = !watchByFolder || sources.join('\n') === SOURCES.join('\n')
    if (files === FILES && filter.key === FILTER.key && sameSources) return
    FILES = files
    FILTER = filter
    SOURCES = sources
    const round = ++watchRound
    for (const w of projectWatchers.values()) {
      w.close()
      watchers.delete(w)
    }
    projectWatchers = new Map()
    const drop = (key: string) => {
      for (const [k, w] of projectWatchers)
        if (k === key || k.startsWith(key + '/')) {
          w.close()
          watchers.delete(w)
          projectWatchers.delete(k)
        }
    }
    const add = (key: string, dir: string, recursive: boolean, prefix: string) => {
      try {
        const w = addWatch(dir, { recursive }, (evt, filename) => {
          if (!filename) return
          const name = filename.toString().replace(/\\/g, '/')
          fileChanged(prefix + name)
          // a folder made, removed or made again in a folder watched on its own: watched afresh, if it is there
          if (!recursive && evt === 'rename') {
            const child = prefix + name
            drop(child)
            watchFolder(child)
          }
        })
        // a folder that goes: its watcher with it
        w.on('error', err => {
          outOfWatches(err)
          drop(key)
        })
        projectWatchers.set(key, w)
        watchers.add(w)
      } catch (err) {
        outOfWatches(err) /* else gone meanwhile */
      }
    }
    const isDir = (dir: string) => {
      try {
        return fs.statSync(dir).isDirectory()
      } catch {
        return false
      }
    }
    // a folder in .workpad/ the server reads: the pads folder and those below it, the config's own
    const read = (rel: string) => rel === '.workpad/pads' || rel.startsWith('.workpad/pads/') || SOURCES.includes(rel)
    // a folder in the project folder (`src`, `src/lib` by folder): watched, if it can hold something shown
    const watchFolder = (rel: string) => {
      if (round !== watchRound || projectWatchers.has(rel)) return
      if (rel.startsWith('.workpad/') ? !read(rel) : rel !== '.workpad' && !FILTER.mayHold(rel)) return
      const top = !rel.includes('/')
      if (!top && !watchByFolder) return
      const dir = path.join(project.dir, rel)
      if (!isDir(dir)) return
      // recursively, .workpad/ whole too: one FSEvents stream, cheap however deep
      if (!watchByFolder) return add(rel, dir, true, rel + '/')
      add(rel, dir, false, rel + '/')
      void walk(rel)
    }
    // the folders in a folder watched on its own, each watched in turn; read off the event loop
    const walk = async (rel: string) => {
      let ents: fs.Dirent[]
      try {
        ents = await fs.promises.readdir(path.join(project.dir, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const ent of ents) if (ent.isDirectory()) watchFolder(rel ? `${rel}/${ent.name}` : ent.name)
    }
    if (!files) return watchFolder('.workpad')
    add('', project.dir, false, '')
    // the folders in the project folder at once, as it starts; deeper ones as they are found
    for (const ent of fs.readdirSync(project.dir, { withFileTypes: true })) if (ent.isDirectory()) watchFolder(ent.name)
  }

  /**
   * The folders in .workpad/ that hold a file the config was loaded from (a local plugin's), and the
   * folders between them and .workpad/, as paths in the project folder (`.workpad/my-plugin`). What
   * the config imports is named by its real path, which may not be the one the project has.
   */
  function sourceFolders(): string[] {
    const out = new Set<string>()
    let real = project.wp
    try {
      real = fs.realpathSync(project.wp)
    } catch {}
    for (const file of loader.sources().keys()) {
      const wp = [project.wp, real].find(d => within(file, d))
      if (!wp) continue
      for (let dir = path.dirname(file); dir !== wp && within(dir, wp); dir = path.dirname(dir)) {
        const rel = ['.workpad', ...path.relative(wp, dir).split(path.sep)].join('/')
        if (rel !== '.workpad/pads' && !rel.startsWith('.workpad/pads/')) out.add(rel)
      }
    }
    return [...out].toSorted()
  }

  // A served page's folder is watched on its own too, once the page is served (opened, or followed
  // over its live channel), besides setFiles' watch of the pages folder: on some file systems (a
  // container's mount, as OrbStack's) that watch hears nothing of a folder made and written into at
  // once, so a page there would never go live. A folder not there yet is watched through the nearest
  // one above it in the pages folder, and itself once it is made, its pages then told they changed
  // (what was written before its watch began). Twice told is once: the live channel gathers what it tells.
  const pageFolders = new Map<string, fs.FSWatcher>()
  // a folder watched → the folders below it that served pages wait for
  const awaitedIn = new Map<string, Set<string>>()
  const isFolder = (dir: string) => {
    try {
      return fs.statSync(dir).isDirectory()
    } catch {
      return false
    }
  }
  /**
   * Watch the folder of page `id` (and the folder `id` names, when it is one): only where it really
   * is in the pages folder, in the project (a folder linked in from elsewhere holds no page).
   */
  function watchPage(id: string) {
    const target = inside(project.pagesDir, id, project.dir)
    if (!target) return
    // as it is now: the server reads it next
    if (!pagesSeen.has(`${target}.md`)) pagesSeen.set(`${target}.md`, fileSignature(`${target}.md`))
    watchPageFolder(target === project.pagesDir ? target : path.dirname(target))
    if (target !== project.pagesDir && isFolder(target)) watchPageFolder(target)
  }
  /**
   * A repository file or folder a tab follows (`-/src/a.txt`): its signature kept, so a change a watch
   * added dropped (catchUps) is told all the same: a file written into a folder made a moment before,
   * whose watch was not there yet, or as it was being added.
   */
  function followFile(id: string) {
    const abs = path.join(project.dir, id.slice(1))
    if (id === '-' || !within(abs, project.dir) || pagesSeen.has(abs)) return
    pagesSeen.set(abs, fileSignature(abs))
  }
  // What a watch added may have dropped (see catchUps): the config's files, as the loader read them;
  // the log, each served page's file, followed repository file and watched page folder's pages, as
  // the server last knew them
  const pagesSeen = new Map<string, string>([[project.eventsFile, fileSignature(project.eventsFile)]])
  const foldersSeen = new Map<string, Set<string>>()
  const mdIn = (folder: string) => {
    try {
      return new Set(fs.readdirSync(folder).filter(n => n.endsWith('.md')))
    } catch {
      return new Set<string>()
    }
  }
  const relPath = (file: string) => path.relative(project.dir, file).split(path.sep).join('/')
  function catchUp() {
    for (const [file, read] of loader.sources())
      if (fileSignature(file) !== read) {
        // the config reloads once, whatever else it imports changed
        void onSourceChange(file)
        break
      }
    for (const [file, seen] of pagesSeen) if (fileSignature(file) !== seen) fileChanged(relPath(file))
    for (const [folder, seen] of foldersSeen) {
      const now = mdIn(folder)
      foldersSeen.set(folder, now)
      for (const name of new Set([...seen, ...now]))
        if (seen.has(name) !== now.has(name)) fileChanged(relPath(path.join(folder, name)))
    }
    // a page with events whose file went before the watch was there: looked for, as a change would
    gone.changed('.workpad/pads')
  }
  catchUps.add(catchUp)

  function watchPageFolder(folder: string, made = false) {
    let at = folder
    while (at !== project.pagesDir && within(at, project.pagesDir) && !isFolder(at)) at = path.dirname(at)
    if (!within(at, project.pagesDir)) return
    if (at !== folder) {
      if (!awaitedIn.has(at)) awaitedIn.set(at, new Set())
      awaitedIn.get(at)!.add(folder)
    }
    if (pageFolders.has(at)) return
    const rel = (name: string) => path.relative(project.dir, path.join(at, name)).split(path.sep).join('/')
    let w: fs.FSWatcher
    try {
      w = addWatch(at, {}, (_evt, name) => {
        if (name) fileChanged(rel(String(name)))
        // gone: watched again once a page in it is served
        if (!isFolder(at)) return drop()
        // a folder a served page waits for may be there now
        const awaited = awaitedIn.get(at)
        if (awaited) {
          awaitedIn.delete(at)
          for (const f of awaited) watchPageFolder(f, true)
        }
      })
    } catch {
      return
    }
    const drop = () => {
      w.close()
      watchers.delete(w)
      if (pageFolders.get(at) === w) {
        pageFolders.delete(at)
        foldersSeen.delete(at)
      }
    }
    w.on('error', drop)
    pageFolders.set(at, w)
    watchers.add(w)
    foldersSeen.set(at, mdIn(at))
    // made a moment ago: what was written in it before its watch began
    if (made)
      for (const name of fs.readdirSync(at)) if (name.endsWith('.md')) fileChanged(rel(name))
  }

  /**
   * Whether `file` is one the config is made of: a file its last load read (loader.sources(): the
   * config file and the local files it imports), or a config file in .workpad/, made or removed.
   * Nothing else in .workpad/ (the log, the server's record, turn ends, tunnels' pids) loads it afresh.
   */
  const real = (file: string) => {
    try {
      return path.join(fs.realpathSync(path.dirname(file)), path.basename(file))
    } catch {
      return file
    }
  }
  function configSource(file: string): boolean {
    const sources = loader.sources()
    if (sources.has(file) || sources.has(real(file))) return true
    return CONFIG_NAMES.includes(path.basename(file)) && real(path.dirname(file)) === real(project.wp)
  }

  // What a plugin or the config is made of changed. A stylesheet reloads in place; a browser module
  // reloads the pages; a file the config is made of (configSource), or the engine's own code
  // (`engine`), loads the config afresh and re-renders open pages; anything else, nothing.
  let reloadTimer: ReturnType<typeof setTimeout> | undefined
  async function onSourceChange(file: string, engine = false) {
    if (within(file, project.pagesDir)) return
    // what the core and the plugins keep (assets.ts, the plugins' own folders): no stylesheet, page
    // or browser file a tab shows, whatever its name
    if ([...pluginDirs, 'assets'].some(name => within(file, path.join(project.wp, name))) && !configSource(file)) return
    const kind = file.endsWith('.css')
      ? 'style'
      : file.endsWith('.md')
        ? 'change'
        : file === RUNTIME || deps.isAsset(file)
          ? 'reload'
          : engine || configSource(file)
            ? 'config'
            : null
    if (!kind) return
    deps.forgetMessages()
    if (kind !== 'config') return tell({ type: kind })
    // a build writes several files at once: load the config once they are all there
    clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      loader.invalidate()
      config().then(() => tell({ type: 'change' }))
    }, 80)
  }

  for (const dir of ENGINE_WATCHED)
    watch(dir, { recursive: true }, name => {
      // the plugins' code: loaded afresh with the config this reloads (importOwn loads it once otherwise)
      if (dir !== ENGINE_BUILD) engineChanged()
      onSourceChange(path.join(dir, name), true)
    })

  return {
    watch,
    setFiles,
    sourceFolders,
    watchPage,
    followFile,
    onSourceChange,
    /** whether it serves its files, as its config last said (null: not read yet) */
    files: () => FILES,
    /** which of its files it shows, as its config last said */
    filter: () => FILTER,
    /** stop watching */
    close() {
      catchUps.delete(catchUp)
      gone.stop()
      for (const w of watchers) w.close()
      watchers.clear()
      clearTimeout(reloadTimer)
      // a walk still finding folders stops, as for a later setFiles
      watchRound++
    },
  }
}
