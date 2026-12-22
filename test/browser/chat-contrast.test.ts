// Markdown in a chat bubble is readable in both bubbles (the reader's, filled with the accent, and
// the agent's), light and dark: every element's text at least 4.5:1 (WCAG) against what is actually
// behind it (the bubble, or a code block's tint over it), and its rules, list markers, quote bar
// and checkboxes at least 3:1, a highlighted block's every token included, and still highlighted. With WORKPAD_CONTRAST set, every ratio is printed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project } from './project.ts'

const MARKDOWN = [
  '### A heading',
  '',
  'A paragraph with a [link](https://example.com), `inline code` and **strong** words.',
  '',
  '> A quoted line',
  '> and another.',
  '[from](#message:m0)',
  '',
  '- one',
  '- two',
  '',
  '1. first',
  '2. second',
  '',
  '- [ ] open task',
  '- [x] done task',
  '',
  '```',
  'const a = 1',
  '```',
  '',
  '```ts',
  "export function f(x: number) { return 'two' + 1 } // a comment",
  '```',
  '',
  '```html',
  '<div class="a">text</div>',
  '```',
  '',
  '| name | value |',
  '|---|---|',
  '| a | 1 |',
  '',
  '---',
  '',
  'The end.',
].join('\n')

const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, ...e }) + '\n'
const EVENTS =
  line({ id: 'b1', ts: '2026-01-01T00:00:00.000Z', page: 'q', type: 'chat:new', data: { chat: 'talk', source: 'document' }, from: 'cli' }) +
  line({ id: 'm0', ts: '2026-01-01T00:00:00.500Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: 'Quoted.' }, from: 'cli' }) +
  line({ id: 'agent', ts: '2026-01-01T00:00:01.000Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: MARKDOWN }, from: 'cli', by: 'session-a' }) +
  line({ id: 'reader', ts: '2026-01-01T00:00:02.000Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: MARKDOWN } })

interface Ratio {
  what: string
  kind: 'text' | 'mark' | 'count'
  ratio: number
}

test('markdown in both bubbles, light and dark: text 4.5:1, rules and markers 3:1', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\n::chat{name=talk}\n' }, files: { '.workpad/events.ndjson': EVENTS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const failures: string[] = []
  const all: string[] = []
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto(proj.url('q'))
    for (const who of ['agent', 'reader']) {
      const bubble = `[id="message:${who}"] .wp-chat-bubble`
      await page.waitForSelector(`${bubble} table`)
      await page.waitForSelector(`${bubble} .wp-chat-from`)
      await page.waitForSelector(`${bubble} pre.shiki`)
      const ratios: Ratio[] = await page.$eval(bubble, b => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        /** any CSS colour as sRGB 0–1 and its alpha */
        const rgba = (css: string) => {
          ctx.clearRect(0, 0, 1, 1)
          ctx.fillStyle = '#000'
          ctx.fillStyle = css
          ctx.fillRect(0, 0, 1, 1)
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
          return [r / 255, g / 255, b / 255, a / 255]
        }
        const over = (top: number[], under: number[]) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
        /** what is behind an element: its own and its ancestors' backgrounds, composited, down to an opaque one */
        const behind = (el: Element | null): number[] => {
          const layers: number[][] = []
          for (let e = el; e; e = e.parentElement) {
            const c = rgba(getComputedStyle(e).backgroundColor)
            if (c[3] > 0) layers.push(c)
            if (c[3] >= 1) break
          }
          return layers.reverse().reduce((acc, c) => over(c, acc), [1, 1, 1, 1])
        }
        const lum = (c: number[]) => {
          const [r, g, b2] = c.slice(0, 3).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b2
        }
        const contrast = (fg: string, el: Element, bg = behind(el)) => {
          const a = lum(over(rgba(fg), bg)),
            c = lum(bg)
          return Math.round(((Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05)) * 100) / 100
        }
        const out: { what: string; kind: 'text' | 'mark' | 'count'; ratio: number }[] = []
        const q = (s: string) => {
          const el = b.querySelector(s)
          if (!el) throw new Error(`no ${s} in the bubble`)
          return el
        }
        const text = (what: string, s: string) => {
          const el = q(s)
          out.push({ what, kind: 'text', ratio: contrast(getComputedStyle(el).color, el) })
        }
        const mark = (what: string, el: Element, colour: string, bg?: number[]) =>
          out.push({ what, kind: 'mark', ratio: contrast(colour, el, bg) })
        text('paragraph', 'p')
        text('heading', 'h3')
        text('link', 'p a')
        text('strong', 'strong')
        text('inline code', 'p code')
        text('code block', 'pre code')
        // highlighted, not flattened: its tokens in several colours
        out.push({ what: 'token colours', kind: 'count', ratio: new Set([...b.querySelectorAll('pre.shiki span')].map(s => getComputedStyle(s).color)).size })
        // a highlighted block's every token, against the block
        for (const [i, token] of [...b.querySelectorAll('pre.shiki span')].filter(s => !s.children.length && s.textContent!.trim()).entries())
          out.push({ what: `highlighted token ${i} ${JSON.stringify(token.textContent)}`, kind: 'text', ratio: contrast(getComputedStyle(token).color, token) })
        text('quote', 'blockquote p')
        text('from link', 'a.wp-chat-from')
        text('list item', 'ul:not(.contains-task-list) li')
        text('numbered item', 'ol li')
        text('table head', 'th')
        text('table cell', 'td')
        text('open task', '.task-list-item:not(:has(> input:checked))')
        text('done task', '.task-list-item:has(> input:checked)')
        const bubbleBg = behind(b)
        mark('quote bar', q('blockquote'), getComputedStyle(q('blockquote')).borderLeftColor)
        mark('bullet', q('ul:not(.contains-task-list) li'), getComputedStyle(q('ul:not(.contains-task-list) li'), '::marker').color)
        mark('number', q('ol li'), getComputedStyle(q('ol li'), '::marker').color)
        mark('table rule', q('td'), getComputedStyle(q('td')).borderBottomColor)
        mark('hr', q('hr'), getComputedStyle(q('hr'), '::after').color)
        const box = q('input[type=checkbox]:not(:checked)')
        mark('open checkbox', box, getComputedStyle(box).borderTopColor, bubbleBg)
        const done = q('input[type=checkbox]:checked')
        mark('done checkbox', done, getComputedStyle(done).backgroundColor, bubbleBg)
        return out
      })
      for (const r of ratios) {
        const name = `${scheme} ${who} ${r.what}`
        all.push(`${name}: ${r.ratio}`)
        if (r.kind === 'count') {
          if (r.ratio < 6) failures.push(`${name}: ${r.ratio}, not highlighted`)
        } else if (r.ratio < (r.kind === 'text' ? 4.5 : 3)) failures.push(`${name}: ${r.ratio}:1`)
      }
    }
  }
  if (process.env.WORKPAD_CONTRAST) console.log(all.join('\n'))
  assert.deepEqual(failures, [], `under the contrast asked for:\n${failures.join('\n')}`)
  assert.deepEqual(errors, [])
})
