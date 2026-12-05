// A recorder of the scroll moves the reader did not make, in real use: what moved, how far, and
// what changed on the page just before. Not built in: a project lists it in its config
// (`plugins: [shifts()]`). See README.md.
//
// The browser part (client.ts) watches and posts what it finds; this stores it as lines in
// `shifts.ndjson` in the plugin's folder, and `workpad shifts` shows the latest. Nothing here goes in
// the event log: it holds what happened to the document and what people did with it, not how a view
// showed it.
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import type { Plugin } from '../../src/define.ts'
import { builtinPublic } from '../../src/package.ts'

const MAX_BODY = 256 * 1024

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY) throw Object.assign(new Error('too much'), { status: 413 })
    chunks.push(chunk as Buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

/** The records in the file, oldest first; a line that doesn't parse is left out. */
function readRecords(file: string): Record<string, any>[] {
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
}

/** One record as a few readable lines. */
function show(r: Record<string, any>): string {
  const time = String(r.ts ?? '').replace('T', ' ').replace(/\..*$/, '')
  if (r.kind === 'churn') {
    const cause = ['moved', 'added', 'removed']
      .filter(k => r.cause?.[k]?.length)
      .map(k => `${k} ${r.cause[k].join(', ')}`)
      .join('; ')
    return [
      `${time}  ${r.page}  churn after a page update${cause ? ` (${cause})` : ''}`,
      ...(r.items ?? []).map((i: any) => `  ${i.count}x ${i.what}  ${i.where}`),
    ].join('\n')
  }
  if (r.kind === 'update') {
    const state = (name: string, st: any) =>
      st
        ? `  ${name.padEnd(6)} page at ${st.scrollY}, window top ${st.top ?? '-'}, focus ${
            st.focus ? `${st.focus.tag}${st.focus.cls ? '.' + st.focus.cls.replace(/ /g, '.') : ''}${st.focus.form ? ` in form ${st.focus.form}` : ''}${st.focus.chat ? ` in chat ${st.focus.chat}` : ''}` : 'none'
          }`
        : `  ${name.padEnd(6)} -`
    const detail = r.trigger === 'patch'
      ? ['moved', 'added', 'removed'].filter(k => r.detail?.[k]?.length).map(k => `${k} ${r.detail[k].join(', ')}`).join('; ')
      : r.detail?.chat ? `chat ${r.detail.chat}` : ''
    const moved = r.after && r.at500 ? r.at500.scrollY - r.before.scrollY : 0
    return [
      `${time}  ${r.page}  update: ${r.trigger}${detail ? ` (${detail})` : ''}${moved ? `  PAGE MOVED ${moved > 0 ? '+' : ''}${moved}` : ''}`,
      `  viewport ${r.viewport?.w}x${r.viewport?.h}${r.input != null ? `, ${r.input}ms after a key or click` : ''}${r.window ? `, window ${r.window}` : ''}`,
      state('before', r.before),
      state('after', r.after),
      state('100ms', r.at100),
      state('500ms', r.at500),
      ...(r.focusLost ? [`  focus lost${r.focusBack ? ', and given back' : ', not given back'}`] : []),
      ...(r.calls ?? []).flatMap((c: any) => [
        `  call +${c.ms}ms ${c.what} ${JSON.stringify(c.args)}${c.delta ? ` scrolled ${c.delta > 0 ? '+' : ''}${c.delta}` : ''}${c.focusMoved ? ', moved the focus' : ''}`,
        ...(c.stack ?? []).map((f: string) => `      ${f}`),
      ]),
      ...(r.scrolls ?? []).map(
        (s: any) =>
          `  scroll +${s.ms}ms ${s.from} -> ${s.to} (${s.delta > 0 ? '+' : ''}${s.delta}) ${s.explained ? 'by a call above' : "the browser's own"}${s.input != null ? `, ${s.input}ms after a key` : ''}`,
      ),
    ].join('\n')
  }
  const where = [r.block && `block ${r.block}`, r.chat && `chat ${r.chat}`].filter(Boolean).join(', ')
  const lines = [
    `${time}  ${r.page}  ${r.move}: ${r.what}${where ? ` (${where})` : ''}`,
    `  ${r.from} -> ${r.to} (${r.delta > 0 ? '+' : ''}${r.delta})${r.focused ? ', chat in focus' : ''}, viewport ${r.viewport?.w}x${r.viewport?.h}, page at ${r.scrollY}`,
    `  cause: ${r.cause ?? 'none within 300ms'}`,
    ...(r.input != null ? [`  while typing: ${r.input}ms after a key or click`] : []),
  ]
  return lines.join('\n')
}

export default function shifts(): Plugin {
  return {
    name: 'shifts',
    docs: () => fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8'),
    public: builtinPublic('shifts'),
    setup: ctx => {
      const file = path.join(ctx.dataDir, 'shifts.ndjson')
      return {
        client: 'client.js',
        routes: {
          'POST /record': {
            description: 'the browser reports scroll moves the reader did not make, and what page updates rewrote for nothing: `{ records: [...] }`',
            auth: true,
            raw: true,
            async run({ req }) {
              const body = (await readBody(req)) as { records?: unknown }
              const records = Array.isArray(body.records) ? body.records.filter(r => r && typeof r === 'object') : []
              if (records.length) fs.appendFileSync(file, records.map(r => JSON.stringify(r)).join('\n') + '\n')
              return { ok: true, stored: records.length }
            },
          },
        },
      }
    },
    commands: {
      '': {
        description: 'the latest scroll moves the reader did not make, with what caused them, what page updates rewrote for nothing, and what moved around each update; `--clear` empties the record',
        options: {
          n: { type: 'number?', value: 'count', description: 'how many records to show (default 20)' },
          kind: { type: 'string?', value: 'churn|shift|update', description: 'only the churn records (what a page update rewrote for nothing), the shifts, or the updates (where the page and the focus were around each page update, and what scrolled it)' },
          clear: { type: 'boolean?', description: 'empty the record' },
        },
        run(ctx) {
          const file = path.join(ctx.dataDir, 'shifts.ndjson')
          if (ctx.options.clear) {
            fs.rmSync(file, { force: true })
            console.log('cleared')
            return
          }
          const kind = ctx.options.kind as string | undefined
          if (kind && kind !== 'churn' && kind !== 'shift' && kind !== 'update') {
            console.error('--kind is churn, shift or update')
            process.exitCode = 1
            return
          }
          const all = readRecords(file).filter(r => !kind || r.kind === kind)
          const n = (ctx.options.n as number | undefined) ?? 20
          const latest = all.slice(-n)
          if (!latest.length) return console.log('no records')
          console.log(`${latest.length} of ${all.length} records, oldest first\n`)
          console.log(latest.map(show).join('\n\n'))
        },
      },
    },
  }
}
