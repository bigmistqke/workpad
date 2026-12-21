/** The `workpad init` command: makes the current folder a project. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findProjectDir, linkedWorktree, configFileIn } from '../config.ts'
import { whose } from '../status.ts'
import { running } from './helpers.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { positionals, project, status } = c

  function init(name: string | undefined) {
    const dir = process.cwd()
    const wp = path.join(dir, '.workpad')
    if (fs.existsSync(wp)) {
      // a git worktree whose .workpad/ came with the checkout uses its main checkout's board
      // (findProjectDir): its own pages folder makes it a board of its own
      const worktree = linkedWorktree(dir)
      if (worktree?.root === dir && !fs.existsSync(path.join(wp, 'pages'))) {
        fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
        console.log(
          `project: ${wp}\n  a board of its own now, not ${worktree.main}'s: its pages go in ${path.join(wp, 'pages')}`,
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
    fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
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
      `# pages are working documents; remove this line to keep them in git
  pages/
  # pages that did their job, kept with their answers by \`workpad archive\`
  archive/
  # events from the pages (and which ones an agent received), and the running server's port and output
  events.ndjson
  server.json
  server.log
  server.lock
  # the secret for anything that runs code (a plugin like the terminal)
  token
  `,
    )
    console.log(`project: ${wp}
  pages:     ${path.join(wp, 'pages')} (gitignored); \`workpad show <page>\` starts the server
  config:    ${configFileIn(wp) ?? `none: the defaults (markdown with the built-in plugins); add ${path.join(wp, 'config.ts')} to change them`}`)
  }

  // ---- status ------------------------------------------------------------------------------------

  init(positionals[0])
  return
}
