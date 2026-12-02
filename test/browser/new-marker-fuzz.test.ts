// The "new" marker, fuzzed: random edits to a live page (headings, paragraphs, lists, grids of
// cards and of form cards) and to the shared server's overview (pages changing, coming, going,
// moving between its columns), each checked by the probe (new-marker.ts) once patched in:
// only what is new is marked, what is new is, and the bar neither slides nor lands on anything else.
//
// Seeded: WORKPAD_FUZZ_SEED=<n> replays a run, WORKPAD_FUZZ_STEPS=<n> sets its length. A failure
// prints the seed and the shortest sequence of edits found that still fails.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeBoardEdits, makePageEdits, rng, runBoard, runPage, viewOf, widthOf, type Rng } from './new-marker.ts'

const SEED = Number(process.env.WORKPAD_FUZZ_SEED) || (Date.now() % 1_000_000)
const STEPS = Number(process.env.WORKPAD_FUZZ_STEPS) || 0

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

test('the new marker, fuzzed on a page of grids, form cards, lists and headings', { timeout: 240_000 }, async () => {
  const width = widthOf(SEED)
  await fuzz({ name: `page, ${width}px wide`, steps: STEPS || 20, make: makePageEdits, run: edits => runPage(edits, undefined, width) })
})

test('the new marker, fuzzed on the overview: pages changing and moving between columns', { timeout: 240_000 }, async () => {
  const view = viewOf(SEED)
  await fuzz({ name: `overview by ${view}`, steps: STEPS || 10, make: makeBoardEdits, run: edits => runBoard(edits, view) })
})
