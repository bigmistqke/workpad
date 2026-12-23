/** The `workpad init` command: makes the current folder a project. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { linkedWorktree, configFileIn, project as projectAt } from '../config.ts'
import { currentVersions } from '../migrate.ts'
import { recordFile, writeRecord } from '../steps.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, project, status } = c

  /** A new project has had every step there is: each owner's newest number, so nothing is due. */
  async function writeVersions(wp: string) {
    writeRecord(wp, await currentVersions(projectAt(path.dirname(wp))!))
  }

  async function init(name: string | undefined) {
    const dir = process.cwd()
    const wp = path.join(dir, '.workpad')
    if (fs.existsSync(wp)) {
      // a git worktree whose .workpad/ came with the checkout uses its main checkout's project
      // (findProjectDir): its own pads folder makes it a project of its own
      const worktree = linkedWorktree(dir)
      if (worktree?.root === dir && !fs.existsSync(path.join(wp, 'pads'))) {
        fs.mkdirSync(path.join(wp, 'pads'), { recursive: true })
        if (!fs.existsSync(recordFile(wp))) await writeVersions(wp)
        console.log(
          `project: ${wp}\n  a project of its own now, not ${worktree.main}'s: its pads go in ${path.join(wp, 'pads')}`,
        )
        return
      }
      console.log(`already a project: ${wp}`)
      return
    }
    // the home folder is no repository: serving and watching all of it would be slow and expose everything
    const home = dir === os.homedir()
    // a name other than the folder's
    const named = name && name !== path.basename(dir)
    fs.mkdirSync(path.join(wp, 'pads'), { recursive: true })
    // a config only for what differs from the defaults
    if (named || home)
      fs.writeFileSync(
        path.join(wp, 'config.ts'),
        `import { defineConfig } from '@bigmistqke/workpad'

export default defineConfig({
${named ? `  name: '${name}',\n` : ''}${home ? '  // only .workpad/ is served: this folder is not a repository\n  files: false,\n' : ''}})
`,
      )
    fs.writeFileSync(
      path.join(wp, '.gitignore'),
      `# pads are working documents; remove this line to keep them in git
pads/
# pads that did their job, kept with their answers by \`workpad archive\`
archive/
# events from the pads (and which ones an agent received), which migration steps they have had,
# and the running server's port and output
events.ndjson
versions.json
server.json
server.log
server.lock
# the pids of the ssh tunnels to the remotes its config names
tunnels/
# the secret for anything that runs code (a plugin like the terminal)
token
`,
    )
    await writeVersions(wp)
    console.log(`project: ${wp}
  pads:      ${path.join(wp, 'pads')} (gitignored); \`workpad show <pad>\` starts the server
  config:    ${configFileIn(wp) ?? `none: the defaults (markdown with the built-in plugins); add ${path.join(wp, 'config.ts')} to change them`}`)
  }

  // ---- status ------------------------------------------------------------------------------------

  await init(positionals[0])
  return
}
