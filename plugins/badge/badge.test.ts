import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import badge, { BUILTIN_PRESETS, lookOf, presetsOf, render, tone } from './index.ts'
import { createPages } from '../../src/pages/index.ts'

test("badge: a page title's badges, drawn as on the page, the project's presets included", async () => {
  const plugin = badge({ presets: { lost: { background: 'red' } } })
  const pages = createPages({
    blocks: Object.entries(plugin.blocks!).map(([name, block]) => ({
      name,
      block,
      plugin: plugin.name,
      public: fileURLToPath(new URL('./public', import.meta.url)),
    })),
  })
  const where = { page: 'p', file: '/x/p.md' }
  assert.equal(
    await pages.titleBadges('workspace · rt/3111860b :badge[lost] :badge[done] :badge[x]{color=red}', where),
    '<span class="wp-badge" data-badge="lost" data-background="red">lost</span> <span class="wp-badge" data-badge="done" data-color="green" data-dot>done</span> <span class="wp-badge" data-badge="x" data-color="red">x</span>',
  )
  assert.equal(await pages.titleBadges('No badge :kbd[here]', where), '')
  // without a badge block, none: the title's text still leaves them out
  assert.equal(await createPages({ blocks: [] }).titleBadges('T :badge[lost]', where), '')
})

test('badge: its word is its text, lowercased, other characters a dash', () => {
  assert.equal(tone('Done'), 'done')
  assert.equal(tone(' in review! '), 'in-review')
})

const ctx = (label: string | null, attrs: Record<string, string> = {}, problems: string[] = []) =>
  ({ kind: 'textDirective', label, labelText: label, attrs, problem: (p: string) => problems.push(p) }) as any

test('badge: a span with the label and its look as data-*, nothing without a label', () => {
  assert.equal(
    String(render(ctx('Done'))),
    '<span class="wp-badge" data-badge="done" data-color="green" data-dot>Done</span>',
    'a built-in word: a green dot, its text grey',
  )
  assert.equal(String(render(ctx('Later'))), '<span class="wp-badge" data-badge="later">Later</span>', 'today: grey')
  assert.equal(
    String(render(ctx('on hold', { color: 'orange', border: 'orange', background: 'red', live: '' }))),
    '<span class="wp-badge" data-badge="on-hold" data-color="orange" data-background="red" data-border="orange" data-live>on hold</span>',
  )
  assert.equal(String(render(ctx(null))), '')
  assert.equal(String(render(ctx('  '))), '')
})

test('badge: each attribute off unless set', () => {
  assert.deepEqual(lookOf('later', {}, BUILTIN_PRESETS), {})
  assert.deepEqual(lookOf('you', { background: 'red' }, BUILTIN_PRESETS), { background: 'red' })
  assert.deepEqual(lookOf('busy', { color: 'green', live: '' }, BUILTIN_PRESETS), { color: 'green', live: true })
  assert.deepEqual(lookOf('busy', { live: 'false' }, BUILTIN_PRESETS), { live: false })
})

test('badge: most specific wins, attribute by attribute: own, then preset=, then its word, then the built-in words', () => {
  const presets = presetsOf({
    you: { background: 'red', color: 'pink' },
    person: { color: 'violet', border: 'violet' },
    done: { color: 'blue' },
  })
  // its word's preset, from the config
  assert.deepEqual(lookOf('You', {}, presets), { background: 'red', color: 'pink' })
  // preset= over its word, attribute by attribute: the word's background stays
  assert.deepEqual(lookOf('you', { preset: 'person' }, presets), {
    background: 'red',
    color: 'violet',
    border: 'violet',
  })
  // its own attributes over both
  assert.deepEqual(lookOf('you', { preset: 'person', color: 'grey' }, presets), {
    background: 'red',
    color: 'grey',
    border: 'violet',
  })
  // a config's word replaces the built-in one, whole; the other built-in words stay
  assert.deepEqual(lookOf('done', {}, presets), { color: 'blue' })
  assert.deepEqual(lookOf('blocked', {}, presets), { color: 'red' })
  // preset= over a built-in word too, and its name is found as a word is
  assert.deepEqual(lookOf('blocked', { preset: 'Person' }, presets), { color: 'violet', border: 'violet' })
})

test('badge: a preset is reached by its word as tone() makes it', () => {
  const presets = presetsOf({ 'on hold': { color: 'orange', border: 'orange' } })
  assert.deepEqual(lookOf('On Hold', {}, presets), { color: 'orange', border: 'orange' })
  assert.deepEqual(lookOf('x', { preset: 'on hold' }, presets), { color: 'orange', border: 'orange' })
})

test('badge: the built-in words', () => {
  for (const w of ['done', 'ok', 'yes', 'good']) assert.deepEqual(BUILTIN_PRESETS[w], { color: 'green' })
  for (const w of ['active', 'new', 'info']) assert.deepEqual(BUILTIN_PRESETS[w], { color: 'blue' })
  for (const w of ['open', 'todo', 'maybe', 'warning']) assert.deepEqual(BUILTIN_PRESETS[w], { color: 'orange' })
  for (const w of ['blocked', 'no', 'bad', 'error']) assert.deepEqual(BUILTIN_PRESETS[w], { color: 'red' })
})

test('badge: an unknown colour or preset is reported, and the next one down holds', () => {
  const problems: string[] = []
  const look = lookOf('done', { color: 'purple', border: '', preset: 'nobody', live: 'yes' }, BUILTIN_PRESETS, p =>
    problems.push(p),
  )
  assert.deepEqual(look, { color: 'green' })
  assert.equal(problems.length, 4)
  assert.match(problems[0]!, /^`:badge\[done\]` has no colour `purple` for `color`: the palette is red, orange, /)
  assert.match(problems[1]!, /has no colour `` for `border`/)
  assert.match(problems[2]!, /`live=yes`: it is `\{live\}` or `\{live=false\}`/)
  assert.match(problems[3]!, /names no preset `nobody`: there are `done`, `ok`/)
  // through the block's context
  const seen: string[] = []
  render(ctx('you', { background: 'teal' }, seen))
  assert.equal(seen.length, 1)
})

test('badge: a bad preset fails the config, saying which and why', () => {
  assert.throws(() => badge({ presets: { you: { background: 'teal' as any } } }), {
    message: /^badge: preset "you" has no colour "teal" for `background`: the palette is red/,
  })
  assert.throws(() => badge({ presets: { you: { size: 'big' } as any } }), {
    message: /^badge: preset "you" sets `size`, which a badge hasn't: a preset sets color, background, border, live$/,
  })
  assert.throws(() => badge({ presets: { busy: { live: 'yes' as any } } }), {
    message: /`live: "yes"`: it is true or false/,
  })
  assert.throws(() => badge({ presets: { you: 'red' as any } }), { message: /preset "you" is a look/ })
  assert.throws(() => badge({ presets: { 'on hold': {}, 'On-Hold': {} } }), { message: /the same word as "on hold"/ })
  assert.throws(() => badge({ presets: { '!!': {} } }), { message: /no letter or digit/ })
  assert.throws(() => badge({ presets: [] as any }), { message: /`presets` is an object/ })
  assert.doesNotThrow(() =>
    badge({
      presets: {
        you: { background: 'red' },
        'on hold': { color: 'orange', border: 'orange' },
        busy: { color: 'green', live: true },
        person: { color: 'violet' },
      },
    }),
  )
})

test("badge: its docs list the project's own presets", async () => {
  const docs = await badge({ presets: { you: { background: 'red' } } }).docs!()
  assert.match(docs, /This project's presets:\n\n- `you`: \{"background":"red"\}/)
  assert.doesNotMatch(await badge().docs!(), /This project's presets/)
})
