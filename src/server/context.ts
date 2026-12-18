/**
 * What every part of a project's server shares: the project, its config, and how to tell listeners.
 *
 * What every part of a project's server (src/server.ts, createServer) shares: the project, where it
 * is served, its config, and how to tell whoever listens what the server heard. Anything else a part
 * needs of another, createServer hands it by name.
 */
import type { Project } from '../config.ts'
import type { LoadedConfig } from '../loader.ts'
import type { Change } from '../define.ts'

export interface ServerContext {
  project: Project
  /** the path every URL it makes starts with, without a trailing slash: '' (its own port) or `/rg/develop` */
  base: string
  /** what the project is called: the server's name for it, else the project's */
  projectName(): string
  /** the loaded config; also applies its `files` setting to what is served and watched */
  config(): Promise<LoadedConfig>
  /** tell whoever listens (PluginContext.onChange) what the server heard */
  tell(change: Change): void
}

/**
 * What the server hears (Change in define.ts) goes to whoever listens (PluginContext.onChange): the
 * core's live channel (live.ts) tells the tabs, each what is about its page.
 */
export function changes() {
  const hearing = new Set<(change: Change) => void>()
  function hear(fn: (change: Change) => void): () => void {
    // a function of its own: one function heard twice is two
    const own = (change: Change) => fn(change)
    hearing.add(own)
    return () => void hearing.delete(own)
  }
  function tell(change: Change) {
    for (const fn of [...hearing])
      try {
        fn(change)
      } catch (err) {
        console.error('onChange:', err)
      }
  }
  return { hear, tell }
}
