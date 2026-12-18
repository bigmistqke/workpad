// reveal (src/client/scroll.ts): an element in boxes that scroll, inside each other, brought into
// view in each and in the page, below what sticks over them, and kept there while what is around it
// grows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'rolldown'
import type { Page } from 'playwright'
import { becomes, browser, still, until } from './project.ts'

/** scroll.ts on its own, as a script that puts its exports on `window.wpScroll`. */
async function scrollModule(): Promise<string> {
  const out = await build({
    input: fileURLToPath(new URL('../../src/client/scroll.ts', import.meta.url)),
    output: { format: 'iife', name: 'wpScroll' },
    write: false,
  })
  return out.output[0].code
}

// the page scrolls; in it a box that scrolls (#outer), in that one another (#inner), whose head
// sticks to its top; the element far down in the inner one
const NESTED = `<!doctype html>
<style>
  body { margin: 0; font: 16px sans-serif }
  /* no scroll anchoring of the browser's: what keeps the element in place is reveal's own */
  * { overflow-anchor: none }
  #outer { height: 500px; overflow-y: auto; border: 2px solid gray }
  #inner { height: 260px; overflow-y: auto; border: 2px solid gray }
  .head { position: sticky; top: 0; height: 40px; background: #ddd }
  #target { height: 30px; background: gold }
</style>
<div id="page-above" style="height: 1500px">Above.</div>
<div id="outer">
  <div id="outer-above" style="height: 800px">In the outer box.</div>
  <div id="inner">
    <div class="head">The inner box's head</div>
    <div id="inner-above" style="height: 900px">In the inner box.</div>
    <div id="target">The element</div>
    <div style="height: 900px"></div>
  </div>
  <div style="height: 900px"></div>
</div>
<div style="height: 1500px">Below.</div>`

/** Where the element is: in the page's view, in each box's, and below the inner box's head. */
const where = (page: Page) =>
  page.evaluate(() => {
    const r = (id: string) => document.getElementById(id)!.getBoundingClientRect()
    const el = r('target')
    const inner = r('inner')
    const outer = r('outer')
    const head = document.querySelector('.head')!.getBoundingClientRect()
    return {
      inPage: el.top >= 0 && el.bottom <= innerHeight,
      inOuter: el.top >= outer.top && el.bottom <= outer.bottom,
      inInner: el.top >= inner.top && el.bottom <= inner.bottom,
      belowHead: Math.round(el.top - head.bottom),
      top: Math.round(el.top),
      scrolled: [scrollY, document.getElementById('outer')!.scrollTop, document.getElementById('inner')!.scrollTop],
    }
  })

test('reveal: two boxes deep, in view in each and in the page, below the sticky head, kept there as it grows', { timeout: 60000 }, async t => {
  const code = await scrollModule()
  const { browser: b, page, errors } = await browser()
  t.after(() => b.close())
  await page.setViewportSize({ width: 800, height: 700 })
  await page.setContent(NESTED)
  await page.addScriptTag({ content: code })

  await page.evaluate(() => (window as any).wpScroll.reveal(document.getElementById('target'), { align: 'start' }))
  let at = await where(page)
  assert.deepEqual(
    { inPage: at.inPage, inOuter: at.inOuter, inInner: at.inInner, belowHead: at.belowHead },
    { inPage: true, inOuter: true, inInner: true, belowHead: 8 },
    JSON.stringify(at),
  )
  // the boxes all moved, each as far as it had to
  assert.ok(at.scrolled.every(s => s > 0), JSON.stringify(at.scrolled))

  // nearest, when it shows already: nothing moves
  await page.evaluate(() => (window as any).wpScroll.reveal(document.getElementById('target'), { align: 'nearest' }))
  await becomes(() => where(page).then(w => w.scrolled), at.scrolled, 'nearest: it was in view, nothing moved')

  // what is around it grows after the call, in the inner box, the outer and the page: followed, it
  // stays where it was put
  await page.evaluate(() => {
    scrollTo(0, 0)
    ;(window as any).wpScroll.reveal(document.getElementById('target'), { align: 'start', follow: 3000 })
  })
  at = await where(page)
  for (const [id, by] of [
    ['inner-above', 400],
    ['outer-above', 300],
    ['page-above', 500],
  ] as const) {
    await page.evaluate(([id, by]) => {
      const el = document.getElementById(id)!
      el.style.height = `${el.getBoundingClientRect().height + by}px`
    }, [id, by] as const)
    await until(`kept in place after ${id} grew`, async () => {
      const now = await where(page)
      return now.top === at.top && now.belowHead === 8 ? now : null
    })
  }
  // the reader scrolls: from then on, the place is theirs
  await page.mouse.move(400, 300)
  await page.mouse.wheel(0, -200)
  await still()
  const left = await where(page)
  await page.evaluate(() => {
    const el = document.getElementById('page-above')!
    el.style.height = `${el.getBoundingClientRect().height + 200}px`
  })
  await still()
  await becomes(() => where(page).then(w => w.top), left.top + 200, 'after the reader scrolled, the page is no longer followed')
  assert.deepEqual(errors, [])
})
