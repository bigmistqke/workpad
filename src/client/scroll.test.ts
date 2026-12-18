// reveal's walk (src/client/scroll.ts revealIn) over boxes made of numbers: the page, a box in it,
// a box in that, and the element in the innermost.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alignBy, revealIn, type Align, type RevealBox } from './scroll.ts'

interface Fake {
  /** Where its view starts in the content of the box around it (the page's: 0). */
  at: number
  /** How tall its view is. */
  height: number
  /** How tall what it holds is. */
  content: number
  /** What sticks over its view's top and bottom. */
  covered?: { top: number; bottom: number }
  scroll: number
}

/** Boxes from the page in, the element at `at` in the innermost's content, `height` tall. */
function tree(boxes: Fake[], el: { at: number; height: number }) {
  // where a box's view is on the screen: the page's at 0, each one in by where it is in the one
  // around it, less how far that one is scrolled
  const viewTop = (i: number): number => (i === 0 ? 0 : viewTop(i - 1) + boxes[i].at - boxes[i - 1].scroll)
  const last = boxes.length - 1
  const elTop = () => viewTop(last) + el.at - boxes[last].scroll
  const walk: RevealBox[] = boxes
    .map((b, i) => ({
      view: () => ({ top: viewTop(i), bottom: viewTop(i) + b.height }),
      covered: () => b.covered ?? { top: 0, bottom: 0 },
      scrollBy: (by: number) => {
        const was = b.scroll
        b.scroll = Math.min(Math.max(0, was + by), b.content - b.height)
        return b.scroll - was
      },
    }))
    .reverse()
  const run = (align: Align | ((b: { fits: boolean; depth: number }) => Align), margin = 0) =>
    revealIn(walk, { top: elTop(), bottom: elTop() + el.height }, typeof align === 'function' ? align : () => align, margin)
  /** Where the element is in a box's view, from its top (`i` from the page in). */
  const inBox = (i: number) => elTop() - viewTop(i)
  return { run, inBox, elTop, viewTop }
}

test('alignBy: start, end, center, and nearest as the browser has it', () => {
  const area = { top: 100, bottom: 500 }
  assert.equal(alignBy(area, { top: 700, bottom: 750 }, 'start'), 600)
  assert.equal(alignBy(area, { top: 700, bottom: 750 }, 'end'), 250)
  assert.equal(alignBy(area, { top: 700, bottom: 750 }, 'center'), 425)
  // in the view: nothing
  assert.equal(alignBy(area, { top: 200, bottom: 250 }, 'nearest'), 0)
  // below it: to its bottom; above it: to its top
  assert.equal(alignBy(area, { top: 700, bottom: 750 }, 'nearest'), 250)
  assert.equal(alignBy(area, { top: 0, bottom: 50 }, 'nearest'), -100)
  // taller than the view, over both edges: nothing; over one: its start at the top
  assert.equal(alignBy(area, { top: 0, bottom: 900 }, 'nearest'), 0)
  assert.equal(alignBy(area, { top: 300, bottom: 1000 }, 'nearest'), 200)
})

test('revealIn: an element two boxes deep ends at the top of each box and of the page', () => {
  const page: Fake = { at: 0, height: 800, content: 5000, scroll: 0 }
  const outer: Fake = { at: 2000, height: 600, content: 3000, scroll: 0 }
  const inner: Fake = { at: 1500, height: 300, content: 2000, scroll: 0 }
  const t = tree([page, outer, inner], { at: 1200, height: 40 })
  t.run('start')
  assert.equal(t.inBox(2), 0)
  assert.equal(t.viewTop(2) - t.viewTop(1), 0)
  assert.equal(t.elTop(), 0)
  assert.deepEqual([inner.scroll, outer.scroll, page.scroll], [1200, 1500, 2000])
})

test('revealIn: what sticks over a box keeps it uncovered, there and in the boxes around it', () => {
  const page: Fake = { at: 0, height: 800, content: 5000, scroll: 0, covered: { top: 50, bottom: 30 } }
  const inner: Fake = { at: 2000, height: 300, content: 2000, scroll: 0, covered: { top: 40, bottom: 0 } }
  const t = tree([page, inner], { at: 1200, height: 40 })
  t.run('start', 10)
  // below the inner box's sticky head and the margin
  assert.equal(t.inBox(1), 50)
  // the page: the inner box's head (40) and margin with it, below the page's header and margin
  assert.equal(t.viewTop(1), 60)
  assert.equal(t.elTop(), 110)
  // at the end: at the inner box's end less the margin, and that box's end above what covers the
  // page's bottom
  t.run('end', 10)
  assert.equal(t.inBox(1) + 40, 300 - 10)
  assert.equal(t.viewTop(1) + 300, 800 - 30 - 10)
})

test('revealIn: a box at its end goes no further, and the page makes up for it', () => {
  const page: Fake = { at: 0, height: 800, content: 5000, scroll: 0 }
  const inner: Fake = { at: 1000, height: 300, content: 1000, scroll: 0 }
  // the last thing in the inner box: it can't come to the box's top
  const t = tree([page, inner], { at: 960, height: 40 })
  t.run('start')
  assert.equal(inner.scroll, 700)
  assert.equal(t.inBox(1), 260)
  // the page brings what the box shows of it to its top
  assert.equal(t.elTop(), 0)
})

test('revealIn: align per box: the innermost to its end, the ones around only as far as shows it', () => {
  const page: Fake = { at: 0, height: 800, content: 5000, scroll: 0 }
  const inner: Fake = { at: 200, height: 400, content: 2000, scroll: 0 }
  const t = tree([page, inner], { at: 1500, height: 100 })
  t.run(({ depth }) => (depth ? 'nearest' : 'end'))
  assert.equal(t.inBox(1) + 100, 400)
  // the box was in the page's view all along: the page stays
  assert.equal(page.scroll, 0)
  // fits: whether it fits in what the box shows, for each box
  const seen: boolean[] = []
  tree([{ ...page }, { ...inner }], { at: 100, height: 500 }).run(({ fits }) => (seen.push(fits), 'start'))
  assert.deepEqual(seen, [false, true])
})
