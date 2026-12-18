/** The badge block: a small coloured label with an optional dot, written inline. */

import fs from 'node:fs'
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
// Static block: no component, so no JavaScript on the page.
import { html, raw, type DirectiveContext } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'

/** The colours a badge takes, by name; each tuned per theme for readable text (style.css). */
export const PALETTE = ['red', 'orange', 'yellow', 'green', 'blue', 'violet', 'pink', 'grey'] as const
export type Colour = (typeof PALETTE)[number]

/**
 * How a badge looks, each part off unless set: `color` the dot and the text, `background` a fill
 * (its text then the palette's readable shade for it), `border` an outline, `live` a pulsing dot.
 * What a badge's attributes say, and what a preset sets.
 */
export interface Look {
  color?: Colour
  background?: Colour
  border?: Colour
  live?: boolean
}

export interface BadgeOptions {
  /**
   * Looks by name: a badge whose word is the name takes it (`:badge[you]`), and so does one that
   * names it (`:badge[Jonathan]{preset=person}`). They replace the built-in words of the same name.
   */
  presets?: Record<string, Look>
}

const COLOURED = ['color', 'background', 'border'] as const
const KEYS = [...COLOURED, 'live']
const palette = PALETTE.join(', ')

/** The built-in words: default presets, which a project's presets replace word by word. */
export const BUILTIN_PRESETS: Record<string, Look> = Object.fromEntries([
  ...['done', 'ok', 'yes', 'good'].map(w => [w, { color: 'green' }]),
  ...['active', 'new', 'info'].map(w => [w, { color: 'blue' }]),
  ...['open', 'todo', 'maybe', 'warning'].map(w => [w, { color: 'orange' }]),
  ...['blocked', 'no', 'bad', 'error'].map(w => [w, { color: 'red' }]),
])

/** The word a badge's preset is found by: its text, lowercased, runs of other characters a `-`. */
export const tone = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const isColour = (v: unknown): v is Colour => typeof v === 'string' && (PALETTE as readonly string[]).includes(v)

/**
 * A config's presets, checked, by their words (tone()), over the built-in words: what is wrong
 * throws, so the config fails to load and says why.
 */
export function presetsOf(given: Record<string, Look> = {}): Record<string, Look> {
  if (typeof given !== 'object' || given === null || Array.isArray(given))
    throw new Error('badge: `presets` is an object of looks by name: `{ you: { background: "red" } }`')
  const own: Record<string, Look> = {}
  const named: Record<string, string> = {}
  for (const [name, look] of Object.entries(given)) {
    const word = tone(name)
    const where = `badge: preset "${name}"`
    if (!word) throw new Error(`${where} has no letter or digit: a badge's word couldn't reach it`)
    if (word in named) throw new Error(`${where} is the same word as "${named[word]}" (${word})`)
    named[word] = name
    if (typeof look !== 'object' || look === null || Array.isArray(look))
      throw new Error(`${where} is a look: an object such as \`{ color: 'green' }\``)
    for (const [k, v] of Object.entries(look)) {
      if (!KEYS.includes(k))
        throw new Error(`${where} sets \`${k}\`, which a badge hasn't: a preset sets ${KEYS.join(', ')}`)
      if (k === 'live' ? typeof v !== 'boolean' : !isColour(v))
        throw new Error(
          k === 'live'
            ? `${where} has \`live: ${JSON.stringify(v)}\`: it is true or false`
            : `${where} has no colour ${JSON.stringify(v)} for \`${k}\`: the palette is ${palette}`,
        )
    }
    own[word] = { ...look }
  }
  return { ...BUILTIN_PRESETS, ...own }
}

/**
 * The look of a badge of `text` with `attrs`, attribute by attribute the most specific: its own
 * attributes, then the preset it names (`preset=`), then its word's preset (the built-in words
 * among them). A value it doesn't know is reported, and the next one down holds.
 */
export function lookOf(
  text: string,
  attrs: Record<string, string>,
  presets: Record<string, Look>,
  report: (problem: string) => void = () => {},
): Look {
  const written = `\`:badge[${text}]\``
  const own: Look = {}
  for (const k of COLOURED) {
    const v = attrs[k]
    if (v === undefined) continue
    if (isColour(v)) own[k] = v
    else report(`${written} has no colour \`${v}\` for \`${k}\`: the palette is ${palette}`)
  }
  if (attrs.live !== undefined) {
    if (attrs.live === '' || attrs.live === 'true') own.live = true
    else if (attrs.live === 'false') own.live = false
    else report(`${written} has \`live=${attrs.live}\`: it is \`{live}\` or \`{live=false}\``)
  }
  let named: Look = {}
  if (attrs.preset !== undefined) {
    const found = presets[tone(attrs.preset)]
    if (found) named = found
    else
      report(
        `${written} names no preset \`${attrs.preset}\`: there are ${Object.keys(presets)
          .map(p => `\`${p}\``)
          .join(', ')}`,
      )
  }
  const look: Look = {}
  for (const layer of [presets[tone(text)] ?? {}, named, own])
    for (const [k, v] of Object.entries(layer)) if (v !== undefined) (look as any)[k] = v
  return look
}

/** `:badge[done]`: a word, with a coloured dot, a fill or an outline, inline wherever text goes. */
export function render(ctx: DirectiveContext, presets: Record<string, Look> = BUILTIN_PRESETS) {
  const text = ctx.labelText?.trim()
  if (!text) return html``
  const look = lookOf(text, ctx.attrs, presets, p => ctx.problem(p))
  // a built-in word's colour is its dot's only, its text stays grey; a colour written on the
  // badge, or by a preset of the project's, colours the text too
  const word = tone(text)
  const builtin =
    presets[word] !== undefined &&
    presets[word] === BUILTIN_PRESETS[word] &&
    ctx.attrs.color === undefined &&
    (ctx.attrs.preset === undefined || presets[tone(ctx.attrs.preset)]?.color === undefined)
  // what it shows, as data-* the stylesheet reads: only what is set
  const shows = html`${COLOURED.map(k => look[k] && html` data-${k}="${look[k]}"`)}${look.live && html` data-live`}${builtin && look.color && html` data-dot`}`
  // the label is HTML already; its plain text picks the preset
  const label = raw(ctx.label ?? '')
  // unformatted: prettier would put a space before ${shows}, which brings its own
  // prettier-ignore
  return html`<span class="wp-badge" data-badge="${tone(text)}"${shows}>${label}</span>`
}

export default function badge(options: BadgeOptions = {}): Plugin {
  const presets = presetsOf(options.presets)
  const own = Object.keys(options.presets ?? {})
  return definePlugin({
    name: 'badge',
    public: builtinPublic('badge'),
    // on every page, not only where a page uses one: a page's title badges show on the overview's
    // rows and in the header's menu of what waits elsewhere
    style: 'style.css',
    blocks: {
      badge: {
        menu: { group: 'mark', summary: 'a status in a word: done, todo, waiting' },
        attrs: ['color', 'background', 'border', 'live', 'preset'],
        html: ctx => render(ctx as DirectiveContext, presets),
      },
    },
    docs: () => {
      const readme = fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8')
      if (!own.length) return readme
      const list = own.map(name => `- \`${name}\`: ${JSON.stringify(options.presets![name])}`).join('\n')
      return `${readme}\nThis project's presets:\n\n${list}\n`
    },
  })
}
