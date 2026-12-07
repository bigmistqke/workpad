// Badges as they render: each palette colour readable, at least 4.5:1, as text on the page and its
// surfaces and as text on its own fill, in the light theme and the dark, measured from the colours
// the browser resolves; a fill or an outline a pill without a dot, a live dot pulsing unless the
// reader asks for less motion; presets from the config, by word and by name. And what `workpad
// check` says of a badge it can't read, and of a bad preset in the config.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Browser } from 'playwright'
import { chromiumForTest, project, until } from './project.ts'

const PALETTE = ['red', 'orange', 'yellow', 'green', 'blue', 'violet', 'pink', 'grey']

const CONFIG = `import badge from '@bigmistqke/workpad/badge'
export default {
  plugins: [
    badge({
      presets: {
        you: { background: 'red' },
        'on hold': { color: 'orange', border: 'orange' },
        busy: { color: 'green', live: true },
        person: { color: 'violet' },
      },
    }),
  ],
}
`

const PAGE = [
  '# Badges',
  PALETTE.map(c => `:badge[${c}]{color=${c}}`).join(' '),
  PALETTE.map(c => `:badge[${c} fill]{background=${c}}`).join(' '),
  ':badge[you] :badge[on hold] :badge[busy] :badge[Jonathan]{preset=person} :badge[done] :badge[todo] :badge[later]',
  '',
].join('\n\n')

/** WCAG's contrast ratio of two `rgb(…)` colours, as getComputedStyle gives them. */
function contrast(a: string, b: string) {
  const lum = (c: string) => {
    const [r, g, bl] = c
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(v => Number(v) / 255)
      .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/** What the page resolves, in one theme: each badge's colours, and the surfaces a badge sits on. */
async function looks(b: Browser, url: string, scheme: 'light' | 'dark', reducedMotion: 'reduce' | 'no-preference') {
  const page = await b.newPage({ colorScheme: scheme, reducedMotion })
  await page.goto(url)
  await page.waitForSelector('.wp-badge')
  const out = await page.evaluate(() => {
    const surfaces = Object.fromEntries(
      ['--bg', '--surface', '--tint', '--code-bg'].map(v => {
        const d = document.createElement('div')
        d.style.background = `var(${v})`
        document.body.append(d)
        return [v, getComputedStyle(d).backgroundColor]
      }),
    )
    const badges = [...document.querySelectorAll<HTMLElement>('.wp-badge')].map(el => {
      const s = getComputedStyle(el)
      const dot = getComputedStyle(el, '::before')
      return {
        text: el.textContent!.trim(),
        color: s.color,
        background: s.backgroundColor,
        border: s.borderTopStyle === 'solid' ? s.borderTopColor : null,
        borderWidth: s.borderTopWidth,
        dot: dot.display === 'none' ? null : dot.backgroundColor,
        pulse: dot.animationName,
        height: el.getBoundingClientRect().height,
      }
    })
    return { surfaces, badges }
  })
  await page.close()
  return { ...out, by: (text: string) => out.badges.find(x => x.text === text)! }
}

test(
  'badge: the palette reads at 4.5:1 in both themes; fills, outlines, live and presets as they render',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { p: PAGE } })
    const b = await chromiumForTest()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const ratios: string[] = []
    for (const scheme of ['light', 'dark'] as const) {
      const { surfaces, by } = await looks(b, proj.url('p'), scheme, 'no-preference')
      for (const c of PALETTE) {
        const on = by(c)
        assert.equal(on.dot, on.color, `${scheme} ${c}: the dot is the text's colour`)
        assert.equal(on.background, 'rgba(0, 0, 0, 0)', `${scheme} ${c}: no fill`)
        const page = Object.entries(surfaces).map(([v, bg]) => [v, contrast(on.color, bg)] as const)
        const worst = Math.min(...page.map(([, r]) => r))
        const fill = by(`${c} fill`)
        assert.equal(fill.dot, null, `${scheme} ${c} fill: a pill, without a dot`)
        assert.equal(fill.background, on.color, `${scheme} ${c} fill: the colour is the fill`)
        const inked = contrast(fill.color, fill.background)
        ratios.push(
          `${scheme} ${c}: text ${on.color} on the page ${contrast(on.color, surfaces['--bg']!).toFixed(2)}, ` +
            `worst surface ${worst.toFixed(2)}; on its fill ${fill.color} ${inked.toFixed(2)}`,
        )
        for (const [v, r] of page) assert.ok(r >= 4.5, `${scheme} ${c} on ${v}: ${r.toFixed(2)}:1`)
        assert.ok(inked >= 4.5, `${scheme} ${c} on its fill: ${inked.toFixed(2)}:1`)
      }
      // the presets, by word and by name, over the built-in words
      const you = by('you')
      assert.equal(you.background, by('red').color, `${scheme}: you, a red pill`)
      assert.equal(you.dot, null)
      const hold = by('on hold')
      assert.equal(hold.border, by('orange').color, `${scheme}: on hold, an orange outline`)
      assert.equal(hold.borderWidth, '1px')
      assert.equal(hold.color, by('orange').color)
      assert.equal(hold.dot, null)
      assert.equal(by('busy').color, by('green').color)
      assert.equal(by('busy').pulse, 'wp-badge-pulse', `${scheme}: busy, a pulsing dot`)
      assert.equal(by('Jonathan').color, by('violet').color, `${scheme}: preset=person`)
      // a built-in word: its dot takes the colour, its text stays grey like a word with no preset
      assert.equal(by('done').dot, by('green').color, `${scheme}: a built-in word's dot`)
      assert.equal(by('done').color, by('later').color, `${scheme}: a built-in word's text stays grey`)
      assert.equal(by('todo').dot, by('orange').color)
      assert.equal(by('todo').color, by('later').color)
      // a word with no preset: today's look, a grey dot and text beside the page's
      const later = by('later')
      assert.equal(later.background, 'rgba(0, 0, 0, 0)')
      assert.equal(later.border, null)
      assert.equal(later.dot, later.color)
      assert.equal(later.pulse, 'none')
      // small, as today: a pill is barely taller than the word
      assert.ok(you.height < 20, `${scheme}: a pill stays small (${you.height}px)`)
    }
    // light and dark are tuned apart
    const [light, dark] = await Promise.all([
      looks(b, proj.url('p'), 'light', 'no-preference'),
      looks(b, proj.url('p'), 'dark', 'no-preference'),
    ])
    for (const c of PALETTE) assert.notEqual(light.by(c).color, dark.by(c).color, `${c}: a shade per theme`)
    // less motion: the live dot is still there, and still
    const still = await looks(b, proj.url('p'), 'light', 'reduce')
    assert.equal(still.by('busy').pulse, 'none')
    assert.notEqual(still.by('busy').dot, null)
    console.log(`contrast, as measured:\n${ratios.join('\n')}`)
  },
)

test(
  'badge: check lists a colour, preset or attribute a badge has not; a bad preset fails the config',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      config: CONFIG,
      pages: {
        wrong: '# Wrong\n\n:badge[a]{color=purple} :badge[b]{preset=nobody} :badge[c]{size=big} :badge[you]\n',
        right: '# Right\n\n:badge[you] :badge[x]{preset=person border=blue live}\n',
      },
    })
    t.after(() => proj.close())
    const wrong = proj.run(['check', 'wrong'])
    assert.equal(wrong.status, 1)
    assert.match(wrong.stdout, /^wrong$/m)
    assert.match(wrong.stdout, /`:badge\[a\]` has no colour `purple` for `color`: the palette is red, orange/)
    assert.match(wrong.stdout, /`:badge\[b\]` names no preset `nobody`: there are [^\n]*`you`/)
    assert.match(wrong.stdout, /`:badge` doesn't read `size`: it does nothing there/)
    const right = proj.run(['check', 'right'])
    assert.equal(right.stdout.trim(), 'nothing wrong on right')
    assert.equal(right.status, 0)

    fs.writeFileSync(
      path.join(proj.dir, '.workpad', 'config.ts'),
      CONFIG.replace("background: 'red'", "background: 'teal'"),
    )
    const bad = await until(
      'the config fails',
      () => {
        const r = proj.run(['check', 'right'])
        return r.status === 1 && r.stdout.includes('config: ') ? r : null
      },
      15000,
    )
    assert.match(bad.stdout, /config: badge: preset "you" has no colour "teal" for `background`: the palette is red/)
  },
)
