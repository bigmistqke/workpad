/**
 * A node:test reporter that writes one JSON line per test file for the browser pool.
 *
 * A node:test reporter for scripts/browser-pool.ts, whose node --test runs several test files one
 * after the other in one process (--test-isolation=none). As each file's tests end it writes one
 * JSON line for that file: its spec reporter output, how long its tests ran, and its counts. A file
 * ends when a test of another file starts, or the run ends: in one process the files' tests run
 * one file after the other, in the order given.
 */
import path from 'node:path'
import { Readable } from 'node:stream'
import { spec } from 'node:test/reporters'
import type { TestEvent } from 'node:test/reporters'

/** What the reporter writes for each file, a line of JSON. */
export interface FileReport {
  /** the file, absolute */
  file: string
  /** its top-level tests' time together, in ms (in a process of its own: the process's, start included) */
  ms: number
  counts: { tests: number; pass: number; fail: number; cancelled: number; skipped: number; todo: number }
  /** what the spec reporter prints for it */
  output: string
}

type Data = { file?: string; name?: string; nesting?: number; skip?: unknown; todo?: unknown; details?: any }

async function report(file: string, events: TestEvent[]): Promise<FileReport> {
  let output = ''
  for await (const chunk of Readable.from(events).compose(new spec())) output += chunk
  const counts = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }
  // its tests' time together; in a process of its own, the process's test around them, start included
  let ms = 0
  let whole: number | undefined
  for (const event of events) {
    const data = event.data as Data
    if (event.type === 'test:complete' && data.nesting === 0) {
      if (data.name === path.basename(file)) whole = data.details?.duration_ms
      else ms += data.details?.duration_ms ?? 0
    }
    const around = data.nesting === 0 && data.name === path.basename(file)
    if ((event.type !== 'test:pass' && event.type !== 'test:fail') || data.details?.type === 'suite' || around) continue
    counts.tests++
    if (data.skip !== undefined) counts.skipped++
    else if (data.todo !== undefined) counts.todo++
    else if (event.type === 'test:pass') counts.pass++
    else if (data.details?.error?.failureType === 'cancelledByParent') counts.cancelled++
    else counts.fail++
  }
  return { file, ms: whole ?? ms, counts, output }
}

export default async function* poolReporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const byFile = new Map<string, TestEvent[]>()
  let current: string | undefined
  const done = async (file: string) => {
    const events = byFile.get(file) ?? []
    byFile.delete(file)
    return `${JSON.stringify(await report(file, events))}\n`
  }
  for await (const event of source) {
    const data = event.data as Data
    // the run's own (its summary, its diagnostics) say nothing about one file
    if (!data?.file || event.type === 'test:summary') continue
    if (event.type === 'test:start' && data.nesting === 0 && data.file !== current) {
      if (current) yield await done(current)
      current = data.file
    }
    let events = byFile.get(data.file)
    if (!events) byFile.set(data.file, (events = []))
    events.push(event)
  }
  if (current) yield await done(current)
  // files whose tests never started (one that failed to load)
  for (const file of [...byFile.keys()]) yield await done(file)
}
