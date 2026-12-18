/**
 * Gives each plugin a folder for its files, `.workpad/assets/<name>/`.
 *
 * A plugin's files: `.workpad/assets/<name>/`, one folder per plugin under one folder for all of
 * them, beside its own folder for its state (`.workpad/<name>/`, loader.ts pluginDir). The core hands
 * a plugin its folder in every context (`assetsDir`) and knows nothing of what is in it.
 */
import fs from 'node:fs'
import path from 'node:path'

/** Where plugin `name` of the project at `wp` keeps its files: the path only, nothing made. */
export const assetsPath = (wp: string, name: string): string => path.join(wp, 'assets', name)

/** A plugin's folder for its files, made with a .gitignore that ignores all of it, as its own folder is. */
export function assetsDir(wp: string, name: string): string {
  const dir = assetsPath(wp, name)
  fs.mkdirSync(dir, { recursive: true })
  const ignore = path.join(dir, '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, `# the files the ${name} plugin keeps; not for git\n*\n`)
  return dir
}

/**
 * `ctx` with `assetsDir`, the folder of plugin `name`'s files, made the first time it is read: a
 * plugin that keeps no files leaves no empty folder.
 */
export function withAssetsDir<T extends object>(ctx: T, wp: string, name: string): T & { readonly assetsDir: string } {
  let dir: string | undefined
  return Object.defineProperty(ctx, 'assetsDir', {
    enumerable: true,
    get: () => (dir ??= assetsDir(wp, name)),
  }) as T & { readonly assetsDir: string }
}
