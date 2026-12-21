/** `node scripts/agent-cost.ts <agent id>`: what a Claude Code background agent cost, optionally logged to a task list. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'

export interface Cost {
  turns: number
  tools: Record<string, number>
  models: string[]
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  raw: number
  weighted: number
  cacheReadShare: number
  minutes: number
  description?: string
}

/** Sums the usage of every assistant line of a transcript, reading it line by line. */
export async function readCost(file: string): Promise<Cost> {
  const c = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  const tools: Record<string, number> = {}
  const models = new Set<string>()
  let turns = 0
  let first = Infinity
  let last = -Infinity
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.trim()) continue
    let row: any
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    const time = Date.parse(row.timestamp)
    if (!Number.isNaN(time)) {
      first = Math.min(first, time)
      last = Math.max(last, time)
    }
    if (row.type !== 'assistant' || !row.message) continue
    turns++
    const usage = row.message.usage ?? {}
    c.input += usage.input_tokens ?? 0
    c.cacheWrite += usage.cache_creation_input_tokens ?? 0
    c.cacheRead += usage.cache_read_input_tokens ?? 0
    c.output += usage.output_tokens ?? 0
    if (row.message.model && row.message.model !== '<synthetic>') models.add(row.message.model)
    if (Array.isArray(row.message.content)) {
      for (const part of row.message.content) {
        if (part?.type === 'tool_use') tools[part.name] = (tools[part.name] ?? 0) + 1
      }
    }
  }
  const raw = c.input + c.cacheWrite + c.cacheRead + c.output
  return {
    turns,
    tools,
    models: [...models],
    ...c,
    raw,
    weighted: c.input + c.cacheWrite * 1.25 + c.cacheRead * 0.1 + c.output * 5,
    cacheReadShare: raw ? c.cacheRead / raw : 0,
    minutes: last > first ? (last - first) / 60000 : 0,
  }
}

const short = (model: string) => model.match(/opus|sonnet|haiku|fable/)?.[0] ?? model
const million = (n: number) => (n >= 1e5 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)))

export function summary(c: Cost): string {
  const minutes = c.minutes < 1 ? '<1 min' : `${Math.round(c.minutes)} min`
  const model = [...new Set(c.models.map(short))].join('+') || 'unknown model'
  return `cost: ${c.turns} turns, ${million(c.weighted)} input-equivalents (${million(c.raw)} raw; ${Math.round(c.cacheReadShare * 100)}% cache reads), ${model}, ${minutes}`
}

function findTranscript(project: string, id: string | undefined, session: string | undefined): string {
  if (session) {
    const file = path.join(project, `${session}.jsonl`)
    if (fs.existsSync(file)) return file
    throw new Error(`no transcript ${file}`)
  }
  for (const dir of fs.readdirSync(project, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const file = path.join(project, dir.name, 'subagents', `agent-${id}.jsonl`)
    if (fs.existsSync(file)) return file
  }
  throw new Error(`no transcript for agent ${id} in ${project}`)
}

async function main() {
  const args = process.argv.slice(2)
  const flag = (name: string) => {
    const i = args.indexOf(name)
    return i < 0 ? undefined : args.splice(i, 2)[1]
  }
  const session = flag('--session')
  let project = flag('--project')
  const taskAt = args.indexOf('--task')
  const task = taskAt < 0 ? undefined : args.splice(taskAt, 3).slice(1)
  const json = args.includes('--json')
  const id = args.find(a => !a.startsWith('-'))
  if (!id && !session) {
    console.error('usage: node scripts/agent-cost.ts <agent id> [--session <id>] [--project <dir>] [--json] [--task <page> <id>]')
    process.exit(1)
  }
  const root = path.join(os.homedir(), '.claude', 'projects')
  project = project
    ? path.resolve(project)
    : path.join(root, process.cwd().replace(/\/\.claude\/worktrees\/[^/]+$/, '').replaceAll('/', '-'))
  const file = findTranscript(project, id, session)
  const cost = await readCost(file)
  try {
    cost.description = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).description
  } catch {}
  const line = summary(cost)
  if (json) console.log(JSON.stringify(cost, null, 2))
  else {
    if (cost.description) console.log(cost.description)
    console.log(line)
    console.log(`  input ${cost.input}, cache write ${cost.cacheWrite}, cache read ${cost.cacheRead}, output ${cost.output}`)
    console.log(`  tools: ${Object.entries(cost.tools).sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n} ${k}`).join(', ') || 'none'}`)
  }
  if (task) {
    const cli = path.join(path.dirname(path.dirname(new URL(import.meta.url).pathname)), 'dist', 'bin', 'workpad.js')
    const r = spawnSync(process.execPath, [cli, 'task', 'log', task[0]!, task[1]!, line], { stdio: 'inherit' })
    if (r.status) process.exit(r.status)
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) await main()
