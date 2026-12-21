/** Tests that scripts/agent-cost.ts sums a transcript's usage, tool calls and wall time. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { readCost, summary } from './agent-cost.ts'

test('agent-cost sums usage of assistant lines', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-cost-')), 'agent-x.jsonl')
  const usage = (i: number, w: number, r: number, o: number) => ({ input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r, output_tokens: o })
  fs.writeFileSync(
    file,
    [
      { type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'hi' } },
      { type: 'assistant', timestamp: '2026-01-01T00:01:00Z', message: { model: 'claude-opus-4', usage: usage(10, 100, 1000, 20), content: [{ type: 'tool_use', name: 'Bash' }] } },
      { type: 'assistant', timestamp: '2026-01-01T00:03:00Z', message: { model: 'claude-opus-4', usage: usage(0, 0, 2000, 30), content: [{ type: 'tool_use', name: 'Bash' }, { type: 'tool_use', name: 'Read' }] } },
    ].map(r => JSON.stringify(r)).join('\n') + '\n',
  )
  const c = await readCost(file)
  assert.equal(c.turns, 2)
  assert.deepEqual(c.tools, { Bash: 2, Read: 1 })
  assert.equal(c.raw, 3160)
  assert.equal(c.weighted, 10 + 125 + 300 + 250)
  assert.equal(c.minutes, 3)
  assert.equal(summary(c), 'cost: 2 turns, 685 input-equivalents (3.2k raw; 95% cache reads), opus, 3 min')
})
