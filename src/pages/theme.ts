/**
 * Serves workpad's own stylesheets that HTML in a page can link as `@workpad/<name>`.
 *
 * Workpad's own stylesheets that HTML in a page can link as `@workpad/<name>` (a sketch in an
 * iframe block): served at `<base>/_/<name>` without the project's token, as pages are (a sandboxed
 * frame asks from no origin, with no cookie), and written beside a build's pages.
 *
 *   theme.css   the page's look and nothing more: base.css's :root variables, each a light-dark()
 *               pair under `color-scheme: light dark`, and its background, colour and font on html
 *               and body. Light or dark follows the system: a frame doesn't see the page's toggle.
 *   base.css    the page's whole base stylesheet: its buttons, inputs, tables and type too
 */
import fs from 'node:fs'
import { packagePath } from '../package.ts'

const BASE_CSS = packagePath('src', 'client', 'page', 'base.css')

/**
 * The first `:root` rule of a stylesheet, its comments left out, on one line: base.css's theme
 * variables. Not its color-scheme, which theme.css says itself.
 */
export function rootRule(css: string): string {
  const rule = /^:root\s*\{[\s\S]*?^\}/m.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))?.[0] ?? ':root{}'
  return rule
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('color-scheme:'))
    .join('')
}

/** theme.css, from base.css as it is now. */
export function themeCss(base = fs.readFileSync(BASE_CSS, 'utf8')): string {
  return (
    ':root{color-scheme:light dark}\n' +
    rootRule(base) +
    '\nhtml,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size)/var(--ui-line-height) var(--sans)}\n'
  )
}

/** Workpad's files a page's HTML can link as `@workpad/<name>`, each one's content. */
export const WORKPAD_FILES: Record<string, () => string> = {
  'theme.css': () => themeCss(),
  'base.css': () => fs.readFileSync(BASE_CSS, 'utf8'),
}

/** Has workpad a file `@workpad/<name>`? */
export const isWorkpadFile = (name: string): boolean => Object.hasOwn(WORKPAD_FILES, name)

/** The content of `@workpad/<name>`, or null for a name workpad has no file of. */
export const workpadFile = (name: string): string | null => (isWorkpadFile(name) ? WORKPAD_FILES[name]!() : null)
