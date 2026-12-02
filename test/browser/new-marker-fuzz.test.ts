// The "new" marker, fuzzed: random edits to a live page (headings, paragraphs, lists, grids of
// cards and of form cards) and to the shared server's overview (pages changing, coming, going,
// moving between its columns), each checked by the probe (new-marker.ts) once patched in:
// only what is new is marked, what is new is, and the bar neither slides nor lands on anything else.
//
// Seeded: WORKPAD_FUZZ_SEED=<n> replays a run, WORKPAD_FUZZ_STEPS=<n> sets its length. A failure
// prints the seed and the shortest sequence of edits found that still fails.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PAGE_OPS, WORDS, runBoard, runPage, type BoardEdit, type PageEdit } from './new-marker.ts'

const SEED = Number(process.env.WORKPAD_FUZZ_SEED) || (Date.now() % 1_000_000)
const STEPS = Number(process.env.WORKPAD_FUZZ_STEPS) || 0

/** mulberry32: a small seeded generator */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(next() * n)
  return { int, pick: <T>(list: readonly T[]): T => list[int(list.length)], chance: (p: number) => next() < p }
}
type Rng = ReturnType<typeof rng>

/**
 * Run `steps` edits made from the seed by `make`, checked after each by `run`; on a failure,
 * shrink the edits to the fewest that still fail and report them.
 */
async function fuzz<E>({
  name,
  steps,
  make,
  run,
}: {
  name: string
  steps: number
  /** the edits of a run, made from the seed */
  make: (r: Rng, n: number) => E[]
  /** apply edits in a fresh setup: the step that failed and its problems, or null */
  run: (edits: E[]) => Promise<{ step: number; problems: string[] } | null>
}) {
  const edits = make(rng(SEED), steps)
  const failed = await run(edits)
  if (!failed) return
  // shrink: the failing edit alone, else drop edits one at a time while it still fails (bounded)
  let sequence = edits.slice(0, failed.step + 1)
  let last = failed
  const alone = sequence.length > 1 ? await run(sequence.slice(-1)) : null
  if (alone) (sequence = sequence.slice(-1)), (last = alone)
  const end = Date.now() + 90_000
  for (let i = sequence.length - 2; i >= 0 && Date.now() < end; i--) {
    const tried = sequence.filter((_, j) => j !== i)
    const again = await run(tried)
    if (again) {
      sequence = tried.slice(0, again.step + 1)
      last = again
      i = Math.min(i, sequence.length - 1)
    }
  }
  assert.fail(
    `${name}: seed ${SEED} (WORKPAD_FUZZ_SEED=${SEED} replays it)\n` +
      `fewest edits that fail (${sequence.length}):\n${sequence.map((e, i) => `  ${i + 1}. ${JSON.stringify(e)}`).join('\n')}\n` +
      `problems after the last:\n${last.problems.map(p => `  - ${p}`).join('\n')}`,
  )
}

// ---- the edits of a run ---------------------------------------------------------------------

function makePageEdits(r: Rng, n: number): PageEdit[] {
  let id = 0
  return Array.from({ length: n }, () => ({
    op: r.pick(PAGE_OPS),
    a: r.int(1000),
    b: r.int(1000),
    text: `${r.pick(WORDS)} ${++id}`,
    kind: r.pick(['h', 'p', 'list', 'grid']),
  }))
}

function makeBoardEdits(r: Rng, n: number): BoardEdit[] {
  let id = 0
  return Array.from({ length: n }, () => ({
    op: r.pick(['add', 'retitle', 'age', 'touch', 'ask', 'remove']),
    project: r.int(3),
    page: r.int(1000),
    text: `${r.pick(WORDS)} ${++id}`,
  }))
}

test('the new marker, fuzzed on a page of grids, form cards, lists and headings', { timeout: 240_000 }, async () => {
  // the width of the window, from the seed: wide, the article's, a phone's
  const width = rng(SEED + 1).pick([1300, 900, 480])
  await fuzz({ name: `page, ${width}px wide`, steps: STEPS || 20, make: makePageEdits, run: edits => runPage(edits, undefined, width) })
})

test('the new marker, fuzzed on the overview: pages changing and moving between columns', { timeout: 240_000 }, async () => {
  // which columns, from the seed
  const view = rng(SEED + 2).pick(['state', 'project'] as const)
  await fuzz({ name: `overview by ${view}`, steps: STEPS || 10, make: makeBoardEdits, run: edits => runBoard(edits, view) })
})
