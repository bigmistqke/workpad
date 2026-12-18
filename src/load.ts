/**
 * Hooks that let Node load a project's TypeScript config and resolve `@bigmistqke/workpad` here.
 *
 * Loading a project's config with Node itself: Node runs the TypeScript of `config.ts`, and these
 * hooks do the two things it cannot do alone.
 *
 * - `@bigmistqke/workpad` and its parts always mean this engine's own files, so a config works in a
 *   project without node_modules (a Rust repository, a home folder), and it always matches the
 *   server that runs it. Which file a subpath is comes from the package's `exports`, read afresh
 *   on every resolve, so a part added to the package works without restarting the server: its
 *   `source` (the TypeScript) when the engine runs from source, else its build.
 * - Reloading. Node evaluates a module once per URL; the config and every local module it imports
 *   get a version in their URL, and a new version imports them again. Modules in node_modules are
 *   left alone: they don't change while the server runs. The engine's own parts (the built-in
 *   plugins, and what a config imports of the package) are loaded once per process, and again only
 *   when the engine's code changes (engineChanged): a type-stripped import of all the plugins took
 *   a good part of every config load.
 */
import fs from 'node:fs'
import { registerHooks, type ModuleFormat } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { FROM_SOURCE, PACKAGE_DIR } from './package.ts'

const ENGINE_DIR = PACKAGE_DIR
const PACKAGE = '@bigmistqke/workpad'

type Exports = Record<string, string | { source?: string; default?: string }>

/** The package's `exports`, read afresh; undefined when its package.json can't be read. */
function ownExports(): Exports | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, 'package.json'), 'utf8')).exports
  } catch {
    return undefined
  }
}

/** The file `@bigmistqke/workpad` or one of its parts is, by the package's `exports`; null for none. */
function ownFile(specifier: string): string | null {
  if (specifier !== PACKAGE && !specifier.startsWith(PACKAGE + '/')) return null
  const exports = ownExports()
  const target = exports?.[specifier === PACKAGE ? '.' : `./${specifier.slice(PACKAGE.length + 1)}`]
  const file = typeof target === 'string' ? target : (FROM_SOURCE && target?.source) || target?.default
  return file ? path.join(ENGINE_DIR, file) : null
}

const versionOf = (url: string) => new URL(url).searchParams.get('wp-v')

/**
 * Install the hooks, once: the first time something loads a config or the package's own parts, not
 * on import, so a command that loads nothing leaves the process's module loading alone.
 */
let installed = false
export function installHooks() {
  if (installed) return
  installed = true
  registerHooks({
    resolve(specifier, context, next) {
      const own = ownFile(specifier)
      if (own) {
        const url = pathToFileURL(own).href
        // imported from a config (or from the engine's own parts): the engine's current version, the
        // same for every config, so it loads once (see importOwn)
        const v = context.parentURL && versionOf(context.parentURL)
        const ownV = v && (v.startsWith(OWN) ? v : ownVersion())
        return { url: ownV ? `${url}?wp-v=${ownV}` : url, shortCircuit: true, format: moduleFormat(own) ?? 'module' }
      }
      // a part the package doesn't have (renamed, say): say so, and which it has. Handed on to Node,
      // it would look for the package in node_modules and, without one, say the whole package is missing
      const exports = specifier.startsWith(PACKAGE + '/') && ownExports()
      if (exports)
        throw new Error(
          `${PACKAGE} has no part "${specifier.slice(PACKAGE.length + 1)}"; its parts: ${Object.keys(exports)
            .filter(k => k !== '.' && !k.endsWith('.json'))
            .map(k => k.slice(2))
            .join(', ')}`,
        )
      const resolved = next(specifier, context)
      if (!resolved.url.startsWith('file:') || resolved.url.includes('/node_modules/')) return resolved
      const v = versionOf(resolved.url) ?? (context.parentURL?.startsWith('file:') && versionOf(context.parentURL))
      if (!v) return resolved
      const url = new URL(resolved.url)
      url.searchParams.set('wp-v', v)
      importing.get(v)?.add(fileURLToPath(url))
      // A .workpad folder has no package.json of its own to say these are ES modules, so Node goes
      // by the nearest one above it: in a repository whose package.json is CommonJS (no "type"), it
      // would load the config as CommonJS and fail on its imports. What is in .workpad/ is always
      // a module, by its extension; other local files keep the format their package gives them.
      const inProject = url.pathname.split('/').includes('.workpad')
      return {
        ...resolved,
        url: url.href,
        format: inProject ? moduleFormat(url.pathname) : (resolved.format ?? moduleFormat(url.pathname)),
      }
    },
  })
}

function moduleFormat(file: string): ModuleFormat | undefined {
  if (/\.[mc]?ts$/.test(file)) return file.endsWith('.cts') ? 'commonjs-typescript' : 'module-typescript'
  if (/\.c?js$/.test(file)) return file.endsWith('.cjs') ? 'commonjs' : 'module'
  return undefined
}

let version = 0

/**
 * The version the engine's own parts load at: the same until the engine's code changes. A config's
 * versions are numbers; this one is marked apart, so what the engine's parts import keeps it.
 */
const OWN = 'own'
let engine = 0
const ownVersion = () => `${OWN}${engine}`
const ownLoaded = new Map<string, Promise<any>>()

/**
 * The engine's own code changed (a running server watches it when it runs from source): its parts
 * load afresh the next time a config is loaded.
 */
export function engineChanged() {
  engine++
  ownLoaded.clear()
}

/**
 * Import one of the package's own parts (`plugins`), for what the core loads itself on a config's
 * behalf, such as the built-in plugins: once per process, with everything it imports, and afresh
 * after engineChanged(), so a running server picks up a change to the plugins' code. One that failed
 * to load is tried again at a new version (Node keeps a failed module's error for its URL).
 */
export function importOwn(part: string): Promise<any> {
  installHooks()
  const file = ownFile(`${PACKAGE}/${part}`)
  if (!file) throw new Error(`the package has no part "${part}"`)
  let loaded = ownLoaded.get(part)
  if (!loaded) {
    loaded = import(`${pathToFileURL(file).href}?wp-v=${ownVersion()}`)
    ownLoaded.set(part, loaded)
    loaded.catch(() => {
      if (ownLoaded.get(part) === loaded) engineChanged()
    })
  }
  return loaded
}

/** The local files each import of importFresh that asks for them has met so far, by its version. */
const importing = new Map<string, Set<string>>()

/**
 * Import `file` and everything local it imports afresh. `files`: filled with the local files it
 * imports (not `file` itself), also when the import fails halfway.
 */
export async function importFresh(file: string, files?: Set<string>): Promise<any> {
  installHooks()
  const v = String(++version)
  if (files) importing.set(v, files)
  try {
    return await import(`${pathToFileURL(file).href}?wp-v=${v}`)
  } finally {
    importing.delete(v)
  }
}
