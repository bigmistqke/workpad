/**
 * Measures a page at a given window size: each selector's box and computed styles, as JSON.
 *
 * Opens the URL in headless Chromium at --width × --height (the page's media queries see that size,
 * not the size of a pane), waits for it to settle, then prints, for every element each selector
 * matches, its box (left, top, right, bottom, width, height) and the computed styles asked for. A
 * screenshot is saved too with --shot. Nothing of the reader's tabs is touched: it is a browser of
 * its own.
 *
 *   node scripts/inspect.ts <url> [--width 1288] [--height 634] [--wait 1500] [--scheme light|dark]
 *     [--sel '<css>']... [--props margin,position,...] [--eval '<js expression>'] [--shot <png>]
 *
 * --sel may be given more than once; --props applies to every selector; --eval prints the value of an
 * expression evaluated in the page (after the measures), for anything a selector can't say.
 */
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const url = args.find(a => !a.startsWith('--') && !isValue(a))
function isValue(a: string) {
  const i = args.indexOf(a)
  return i > 0 && args[i - 1].startsWith('--')
}
const one = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const all = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))

if (!url) {
  console.error('usage: node scripts/inspect.ts <url> [--width N] [--height N] [--sel css]... [--props a,b] [--eval js] [--shot png]')
  process.exit(1)
}

const width = Number(one('width') ?? 1288)
const height = Number(one('height') ?? 634)
const props = (one('props') ?? 'position,display,margin,padding,overflow-y').split(',').filter(Boolean)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: (one('scheme') ?? 'light') as 'light' | 'dark' })
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.waitForTimeout(Number(one('wait') ?? 1500))

  const result: Record<string, unknown> = { url, width, height }
  for (const sel of all('sel')) {
    result[sel] = await page.$$eval(
      sel,
      (els, props) =>
        els.map(el => {
          const b = el.getBoundingClientRect()
          const s = getComputedStyle(el)
          return {
            el: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''),
            box: [b.left, b.top, b.right, b.bottom, b.width, b.height].map(Math.round).join(' '),
            ...Object.fromEntries(props.map(p => [p, s.getPropertyValue(p)])),
          }
        }),
      props,
    )
  }
  const expr = one('eval')
  if (expr) result.eval = await page.evaluate(expr)
  const shot = one('shot')
  if (shot) {
    await page.screenshot({ path: shot })
    result.shot = shot
  }
  console.log(JSON.stringify(result, null, 2))
} finally {
  await browser.close()
}
