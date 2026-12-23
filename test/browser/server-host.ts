// The servers of a browser test file (project.ts, hosted()), in its command host (command-host.ts):
// one process per file, started by its first test, serving each test's project as `workpad serve`
// would (serveProject in src/serve.ts): on a port of its own, recorded in its server.json, where
// the command line and the page find it. Starting a server process took most of a second for every
// test; here each is a server in a process already running, the one that runs the file's commands.
// Asked over the host's IPC channel: `serve` a project's folder from a port on, `close` it again.
// Loaded by the host at the first such request.
import { project as projectAt, resolveProject } from '../../src/config.ts'
import { portCandidates, serveProject, type Serving } from '../../src/serve.ts'
import { watchStalls } from '../../src/watchdog.ts'

export type Request = { id: number; op: 'serve'; dir: string; port: number } | { id: number; op: 'close'; dir: string }
export type Answer = { id: number; port?: number; error?: string }

watchStalls()
const served = new Map<string, Serving>()

export async function answer(req: Request): Promise<Omit<Answer, 'id'>> {
  if (req.op === 'close') {
    await served.get(req.dir)?.close()
    served.delete(req.dir)
    return {}
  }
  // the project as a command run in its folder finds it (links resolved): the server says which it
  // serves by that name, and the command line checks it
  const project = projectAt(resolveProject({ cwd: req.dir, env: {} }).dir)
  if (!project) throw new Error(`no project in ${req.dir}`)
  const serving = await serveProject(project, portCandidates(project.wp, req.port))
  if (!serving) throw new Error(`no free port from ${req.port} on for ${req.dir}`)
  served.set(req.dir, serving)
  return { port: serving.port }
}
