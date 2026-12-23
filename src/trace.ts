/**
 * The scroll trace's log: the scroll moves the pads' tabs send (src/client/trace.ts), kept per pad for `workpad trace`.
 *
 * Each tab sends what it recorded about once a second (POST /api/wp/trace); the server appends each
 * record, with the tab and its browser, as a line of `.workpad/trace/<pad>.ndjson`. Bounded: the
 * records of the last KEEP_MS, and no more than MAX_BYTES. `workpad trace <pad>` reads it and prints
 * one line per move, grouped under the trigger it followed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pluginDir } from './loader.ts'
import type { ScrollRecord } from './client/trace.ts'

/** A record as the log keeps it: with the tab that sent it and that tab's browser. */
export type TraceLine = ScrollRecord & { tab: string; ua: string }

/** How long records are kept: the last ten minutes. */
export const KEEP_MS = 10 * 60 * 1000
/** How big a pad's log grows before it is trimmed, to half of this. */
export const MAX_BYTES = 2 * 1024 * 1024
/** How many records one request takes. */
const BATCH_MAX = 5000
/** How often a log is trimmed by time at most, while it stays smaller than MAX_BYTES. */
const TRIM_EVERY = 60 * 1000

/** The log of pad `pad` in the project's `.workpad` folder. */
export const traceFile = (wp: string, pad: string) => path.join(wp, 'trace', `${encodeURIComponent(pad)}.ndjson`)

/**
 * The lines of `text` (a log) still kept at `now`: none older than `keep` ms, and of those the newest
 * that fit in half of `max` bytes once the whole is over `max`.
 */
export function trimTrace(text: string, now: number, keep = KEEP_MS, max = MAX_BYTES): string {
  const lines = text.split('\n').filter(line => {
    if (!line) return false
    try {
      return (JSON.parse(line) as { t?: unknown }).t as number >= now - keep
    } catch {
      return false
    }
  })
  let size = lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)
  if (size > max) {
    let from = 0
    while (from < lines.length && size > max / 2) size -= Buffer.byteLength(lines[from++]!) + 1
    lines.splice(0, from)
  }
  return lines.length ? lines.join('\n') + '\n' : ''
}

const trimmed = new Map<string, number>()

/**
 * Append what a tab sent (`body`: { pad, tab, ua, records }) to its pad's log; how many records it took.
 * A body that isn't one is refused with why.
 */
export function appendTrace(wp: string, body: Record<string, unknown>, now = Date.now()): number {
  const { pad, tab, ua, records } = body
  if (typeof pad !== 'string' || !pad) throw Object.assign(new Error('pad: the pad the records are of'), { status: 400 })
  if (!Array.isArray(records)) throw Object.assign(new Error('records: a list of scroll records'), { status: 400 })
  const kept = records
    .slice(-BATCH_MAX)
    .filter((r): r is ScrollRecord => !!r && typeof r === 'object' && typeof (r as ScrollRecord).t === 'number')
  if (!kept.length) return 0
  pluginDir(wp, 'trace')
  const file = traceFile(wp, pad)
  const extra = { tab: typeof tab === 'string' ? tab.slice(0, 16) : '', ua: typeof ua === 'string' ? ua.slice(0, 300) : '' }
  fs.appendFileSync(file, kept.map(r => JSON.stringify({ ...r, ...extra })).join('\n') + '\n')
  const size = fs.statSync(file).size
  if (size > MAX_BYTES || now - (trimmed.get(file) ?? 0) > TRIM_EVERY) {
    trimmed.set(file, now)
    fs.writeFileSync(file, trimTrace(fs.readFileSync(file, 'utf8'), now))
  }
  return kept.length
}

/** The records of pad `pad`'s log, oldest first; none when it has none. */
export function readTrace(wp: string, pad: string): TraceLine[] {
  let text: string
  try {
    text = fs.readFileSync(traceFile(wp, pad), 'utf8')
  } catch {
    return []
  }
  const out: TraceLine[] = []
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      out.push(JSON.parse(line) as TraceLine)
    } catch {
      /* a line cut off as it was written */
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

/** `500ms`, `30s`, `5m`, `2h` (a bare number: seconds) in ms; null when it is none of these. */
export function parseDuration(s: string): number | null {
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(s.trim())
  if (!m) return null
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[(m[2] ?? 's') as 'ms' | 's' | 'm' | 'h']
  return Number(m[1]) * unit
}

const clock = (t: number) => new Date(t).toISOString().slice(11, 23)
const px = (n: number) => String(Math.round(n * 10) / 10)
const signed = (n: number) => (n > 0 ? `+${px(n)}` : px(n))

/** A browser's user agent, short: its engine and platform (`Safari 18.2, Mac`). */
export function browserOf(ua: string): string {
  const platform = /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux|X11/.test(ua) ? 'Linux' : ''
  const engines: [RegExp, string][] = [
    [/Edg\/(\d+)/, 'Edge'],
    [/HeadlessChrome\/(\d+)/, 'Headless Chrome'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/Version\/([\d.]+).*Safari/, 'Safari'],
    [/AppleWebKit\/([\d.]+)/, 'WebKit'],
  ]
  const found = engines.find(([re]) => re.test(ua))
  const named = found ? `${found[1]} ${found[0].exec(ua)![1]}` : ua.slice(0, 40)
  return [named, platform].filter(Boolean).join(', ')
}

/** One move as a line: when after its trigger, who and why, the scroller, its scroll, and what was kept. */
export function moveLine(r: ScrollRecord): string {
  const when = r.ms == null ? '' : `+${r.ms}ms f${r.frame}`
  const delta = r.from == null ? '' : ` (${signed(r.to - r.from)})`
  const height = r.height[0] === r.height[1] ? `height ${px(r.height[1])}` : `height ${px(r.height[0])} → ${px(r.height[1])}`
  const place = r.place
    ? `  place ${r.place.el}${r.place.text ? ` "${r.place.text}"` : ''} top ${px(r.place.top[0])} → ${px(r.place.top[1])}`
    : ''
  const mark = r.claimed ? '  ' : r.who === 'browser' ? '! ' : '~ '
  return `  ${mark}${when.padEnd(14)} ${r.who.padEnd(16)} ${r.why}  ${r.scroller} ${r.from == null ? '?' : px(r.from)} → ${px(r.to)}${delta}  ${height}${place}`
}

/**
 * The log as text: the tabs it is from, then each trigger with the moves that followed it, one line
 * per move. A move no code claimed is marked `!` (the browser's) or `~` (the reader's own scrolling).
 */
export function formatTrace(lines: TraceLine[]): string {
  if (!lines.length) return 'no scroll moves recorded'
  const tabs = new Map<string, string>()
  for (const l of lines) if (!tabs.has(l.tab)) tabs.set(l.tab, l.ua)
  const several = tabs.size > 1
  const out: string[] = []
  for (const [tab, ua] of tabs) out.push(`tab ${tab}: ${browserOf(ua)}  (${ua})`)
  let group = ''
  for (const l of lines) {
    const key = `${l.tab} ${l.triggerT} ${l.trigger}`
    if (key !== group) {
      group = key
      const at = l.triggerT ?? l.t
      out.push('', `${clock(at)}  ${l.trigger ?? '(no trigger yet)'}${several ? `  [tab ${l.tab}]` : ''}`)
    }
    out.push(moveLine(l))
  }
  const browser = lines.filter(l => !l.claimed && l.who === 'browser' && Math.abs(l.to - (l.from ?? l.to)) > 1).length
  out.push('', `${lines.length} moves, ${browser} unclaimed by code (marked !) larger than 1px`)
  return out.join('\n')
}
