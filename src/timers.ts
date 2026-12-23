/**
 * The product's own waits that a test can shorten, by name.
 *
 * One environment variable sets them otherwise, as `name=ms` pairs:
 *
 *   WORKPAD_TIMERS=channelRound=500,pingPoll=100
 *
 * The browser tests set it, so that what they check happens in a fraction of the time; a test that
 * checks a wait itself sets that one again for its own commands. Each is read where its wait starts,
 * from the environment of the command it runs in: a command run in-process with an environment of
 * its own (run() in cli.ts) gets that one's.
 */

/** The waits, and their real lengths in ms. */
export const TIMERS = {
  /** how often a channel (claude, opencode) looks again at the pages its sessions hear */
  channelRound: 5000,
  /** how often `workpad agent ping --wait` looks whether the pong was confirmed */
  pingPoll: 1000,
  /** how long a command waits for a server whose process runs but doesn't answer (starting, or busy) */
  serverAnswer: 15_000,
  /** how long a server may take to answer its health check before it is taken for not there */
  health: 5000,
  /**
   * how long a command waits for a server's name to be looked up, before its health check: an mDNS
   * name (`workpad.local`) can take seconds, and is looked up once per process (lookup.ts)
   */
  lookup: 20_000,
  /** how long a config that failed to load is kept before it is tried again (what failed may lie outside its file) */
  configRetry: 5000,
  /** how long an ssh entry's tunnel (tunnel.ts) waits before it starts again after it ended; doubled each time it fails or drops again, to a minute */
  tunnelRetry: 1000,
  /**
   * how long a tunnel must stay up before its wait goes back to tunnelRetry: past the drops seen a few
   * seconds after connecting, and past two of ssh's keep-alive checks (ServerAliveInterval 15 s)
   */
  tunnelSteady: 30_000,
  /** how often a listen or a channel looks whether the project was migrated past its code (write-guard.ts) */
  versionsCheck: 2000,
} as const

export type TimerName = keyof typeof TIMERS

/** The lengths a WORKPAD_TIMERS value sets; a name or a length it can't be is an error that says so. */
export function parseTimers(text: string | undefined): Partial<Record<TimerName, number>> {
  const set: Partial<Record<TimerName, number>> = {}
  for (const pair of (text ?? '').split(',')) {
    if (!pair.trim()) continue
    const [name, value, ...rest] = pair.split('=').map(s => s.trim())
    if (!name || !(name in TIMERS))
      throw new Error(`WORKPAD_TIMERS: no timer ${JSON.stringify(name)}; there are ${Object.keys(TIMERS).join(', ')}`)
    const ms = Number(value)
    if (rest.length || value === undefined || value === '' || !Number.isFinite(ms) || ms < 0)
      throw new Error(`WORKPAD_TIMERS: ${name} takes a length in ms (${name}=500), not ${JSON.stringify(pair.trim())}`)
    set[name as TimerName] = ms
  }
  return set
}

let parsed: { text: string | undefined; set: Partial<Record<TimerName, number>> } | undefined

/** How long the wait `name` is, in ms: as WORKPAD_TIMERS in `env` sets it, else its real length. */
export function timer(name: TimerName, env: NodeJS.ProcessEnv = process.env): number {
  const text = env.WORKPAD_TIMERS
  if (!parsed || parsed.text !== text) parsed = { text, set: parseTimers(text) }
  return parsed.set[name] ?? TIMERS[name]
}

/**
 * `work` (a round on a timer, say), never run twice at once: a call while it runs has it run once
 * more after, however many calls came meanwhile. A round this short can come while the last still
 * waits on the server. Returns the run under way.
 */
export function serially(work: () => Promise<unknown>): () => Promise<void> {
  let running: Promise<void> | null = null
  let again = false
  const run = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = work()
      .then(() => {}, () => {})
      .finally(() => {
        running = null
        if (again) {
          again = false
          void run()
        }
      })
    return running
  }
  return run
}
