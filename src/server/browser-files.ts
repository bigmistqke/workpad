/**
 * Serves the browser's files at /_/file/…, and only the ones the core and plugins name.
 *
 * The browser's files, served at /_/file/<absolute path>, and only these: the files the core names
 * (its page module and styles, the project's stylesheet), and what is inside a plugin's public folder
 * (public.ts): its client modules, styles, images, fonts. Nothing else of a plugin, and nothing
 * beside its public folder: not its server code, not the project's token, log or config. TypeScript
 * there is served with its types stripped (Node's own type stripping, as for server code: erasable
 * syntax only, positions kept). The folders of what is served are watched from then on. Also the
 * stamps a page gets over what the browser runs and how it looks.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { toPath } from '../loader.ts'
import { PAGE_CLIENT, RUNTIME } from '../document.ts'
import { within } from '../site.ts'
import type { ServerContext } from './context.ts'
import { ENGINE_WATCHED } from './watching.ts'

export interface BrowserFilesDeps {
  /** watch a folder (watching.ts) */
  watch(dir: string, options: fs.WatchOptions, fn: (name: string) => void): void
  /** what a plugin or the config is made of changed (watching.ts) */
  onSourceChange(file: string): void
}

export function createBrowserFiles({ project, base }: ServerContext, deps: BrowserFilesDeps) {
  const assets = new Set<string>()
  const assetDirs = new Set<string>()
  const TYPESCRIPT = /\.m?ts$/i
  const typeScriptModule = (file: string): string => stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
  // the plugins' public folders, as the config last loaded them
  let publicDirs: string[] = []
  const servable = (file: string) => assets.has(file) || publicDirs.some(dir => within(file, dir) && file !== dir)

  function asset(ref: string | URL): string {
    const file = toPath(ref)
    if (!assets.has(file)) {
      assets.add(file)
      const dir = path.dirname(file)
      if (!assetDirs.has(dir)) {
        assetDirs.add(dir)
        // .workpad/ itself is watched already (setFiles), and so are the engine's own files
        if (!within(dir, project.wp) && !ENGINE_WATCHED.some(d => within(dir, d))) {
          deps.watch(dir, {}, name => deps.onSourceChange(path.join(dir, name)))
        }
      }
    }
    return `${base}/_/file${file.split(path.sep).map(encodeURIComponent).join('/')}`
  }

  /**
   * What the browser runs and how it looks, as two stamps: one over its code (the runtime, the page's
   * module, the plugins' scripts), one over its stylesheets (the engine's, the plugins', the
   * project's in .workpad/). A page gets them with its HTML and asks again when its live channel
   * is back: what changed while it was away (a restart, a background tab whose browser held its
   * timers), it would otherwise never hear of. Made from the files themselves, not from what was
   * served since the server started, so a fresh server gives the same stamps for the same files.
   */
  function stamps(): { code: string; style: string } {
    const files: string[] = [RUNTIME]
    const add = (dir: string, deep: boolean) => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (deep) add(full, deep)
        } else files.push(full)
      }
    }
    add(path.dirname(PAGE_CLIENT), false)
    for (const dir of publicDirs) add(dir, true)
    for (const f of fs.readdirSync(project.wp).filter(f => f.endsWith('.css'))) files.push(path.join(project.wp, f))
    const of = (list: string[]) => {
      const hash = crypto.createHash('sha1')
      for (const f of [...new Set(list)].toSorted()) {
        try {
          const st = fs.statSync(f)
          hash.update(`${f}\0${st.mtimeMs}\0${st.size}\n`)
        } catch {
          /* gone */
        }
      }
      return hash.digest('hex').slice(0, 16)
    }
    return { code: of(files.filter(f => !f.endsWith('.css'))), style: of(files.filter(f => f.endsWith('.css'))) }
  }

  return {
    asset,
    /** whether `file` is one the browser was served */
    isAsset: (file: string) => assets.has(file),
    servable,
    /** TypeScript, served with its types stripped */
    isTypeScript: (file: string) => TYPESCRIPT.test(file),
    typeScriptModule,
    /** the plugins' public folders, as the config loaded them */
    setPublicDirs(dirs: string[]) {
      publicDirs = dirs
    },
    stamps,
  }
}
