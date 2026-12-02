// The server's side of `ctx.run(name)`: the config's live commands, run here, their latest result
// kept and sent to the open pages. A command runs the first time a page asks for it, again when a
// page asks for fresh data (↻), and, with an `every`, by itself at that pace from the first ask on:
// once for every page that shows it, however many tabs. Two asks while it runs share the one run.
import type { Command } from '../../src/define.ts'
import { duration } from '../../src/plugins.ts'

/** A command's latest run: what it returned, or why it failed, and when. */
export interface Result {
  name: string
  /** when it ran, as an ISO time */
  at: string
  result?: unknown
  error?: string
}

/** A page asked for what it may not: said to the script, with the status to answer. */
export class Refused extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export interface RunnerOptions {
  /** the config's own commands, by name */
  commands: () => Record<string, Command> | undefined
  /** run one of them on the server: what its `run` returns */
  run: (name: string) => Promise<unknown>
  /** each new result, for the open pages */
  push: (result: Result) => void
  now?: () => number
}

export interface Runner {
  /** the latest result of live command `name`: kept, or run for (afresh with `fresh`); refused for another command */
  ask(name: string, options?: { fresh?: boolean }): Promise<Result>
  /** stop the commands' timers: a config loaded again has a runner of its own */
  stop(): void
}

export function createRunner({ commands, run, push, now = Date.now }: RunnerOptions): Runner {
  const latest = new Map<string, Result>()
  const running = new Map<string, Promise<Result>>()
  const timers = new Map<string, ReturnType<typeof setInterval>>()
  let stopped = false

  function commandOf(name: string): Command {
    const command = Object.hasOwn(commands() ?? {}, name) ? commands()![name] : undefined
    if (!command) throw new Refused(`ctx.run(${JSON.stringify(name)}): the config has no command ${name}`, 404)
    if (!command.live)
      throw new Refused(
        `ctx.run(${JSON.stringify(name)}): refused: ${name} is not a live command; only the config's commands marked live: true run from a page`,
        403,
      )
    return command
  }

  /** Run it now, or join the run under way; keep and send what it gives. */
  function runNow(name: string): Promise<Result> {
    const under = running.get(name)
    if (under) return under
    const done = (async (): Promise<Result> => {
      let result: Result
      try {
        const value = await run(name)
        // what a page gets is JSON: a value that isn't is said so here, not lost on the way
        let json: unknown
        try {
          json = value === undefined ? null : JSON.parse(JSON.stringify(value))
        } catch (err) {
          throw new Error(`its result is not JSON: ${(err as Error).message}`)
        }
        result = { name, at: new Date(now()).toISOString(), result: json }
      } catch (err) {
        result = { name, at: new Date(now()).toISOString(), error: (err as Error)?.message ?? String(err) }
      }
      latest.set(name, result)
      if (!stopped) push(result)
      return result
    })().finally(() => running.delete(name))
    running.set(name, done)
    return done
  }

  /** From the first ask on, a command with an `every` runs again by itself at that pace. */
  function keepRunning(name: string, command: Command) {
    if (stopped || timers.has(name) || command.every == null) return
    const ms = duration(command.every)
    if (!ms) return
    const timer = setInterval(() => {
      runNow(name).catch(() => {})
    }, ms)
    timer.unref?.()
    timers.set(name, timer)
  }

  return {
    async ask(name, { fresh = false } = {}) {
      const command = commandOf(name)
      keepRunning(name, command)
      const kept = latest.get(name)
      return !fresh && kept ? kept : runNow(name)
    },
    stop() {
      stopped = true
      for (const timer of timers.values()) clearInterval(timer)
      timers.clear()
    },
  }
}
