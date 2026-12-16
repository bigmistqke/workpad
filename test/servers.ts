// The servers a test starts end with it. Each is a process in the background, apart from what
// started it (`workpad show` and a chat message's check start one as they would a user's; a test of
// the server runs `workpad serve`), so a test that ended without stopping its own, or a run killed
// before its cleanup ran, left them serving for hours. Loaded, this makes every server started from
// this process, or from a command it runs, leave when this process ends ($WORKPAD_STOP_WITH, see
// leaveWhenGone in src/serve.ts); stopServer() stops one at the end of its test, and waits for it.
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { alive } from '../src/running.ts'

process.env.WORKPAD_STOP_WITH = String(process.pid)

/**
 * Stop the process `pid` (SIGTERM, then SIGKILL after `ms`), and wait until it has ended: a test's
 * folder removed under a server still writing to it can come back.
 */
export async function stopProcess(pid: number, ms = 5000): Promise<void> {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return // gone already
  }
  const end = Date.now() + ms
  while (alive(pid)) {
    if (Date.now() > end)
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    await new Promise(r => setTimeout(r, 20))
  }
}

/**
 * Stop the processes a test spawned that still run, and wait until they have ended. One that ended
 * is left alone: its pid may be another process's by now.
 */
export function stopChildren(children: ChildProcess[]): Promise<void> {
  const running = children.filter(c => c.pid && c.exitCode === null && c.signalCode === null)
  return Promise.all(running.map(c => stopProcess(c.pid!))).then(() => {})
}

/** The pid of the server recorded in the project's server.json in `dir`, or null when none runs. */
export function serverPid(dir: string): number | null {
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(dir, '.workpad', 'server.json'), 'utf8'))
    return typeof pid === 'number' ? pid : null
  } catch {
    return null
  }
}

/** Stop the server of the project in `dir`, if one runs, and wait until its process has ended. */
export async function stopServer(dir: string): Promise<void> {
  const pid = serverPid(dir)
  if (pid) await stopProcess(pid)
}
