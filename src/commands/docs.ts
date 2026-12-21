/** The `workpad docs` command: prints the documentation of the plugins and their routes. */
import fs from 'node:fs'
import path from 'node:path'
import { read } from '../events.ts'
import { packagePath } from '../package.ts'
import { listen } from '../listen.ts'
import type { Plugin } from '../define.ts'
import type { Ctx } from './context.ts'

export default async function (c: Ctx): Promise<number | void> {
  const { rest, opts, positionals, api, status } = c

  // how pages are written and the menu: a line per block, grouped by what an agent wants to do.
  // `workpad docs <topic>`: one of the core's topics (docs/<topic>.md in the package), read
  // without a server; `workpad docs <block|plugin>`: the docs of the plugin that brings it;
  // --all: every topic and every plugin's
  const topicsDir = packagePath('docs')
  const topics = fs
    .readdirSync(topicsDir)
    .filter(f => f.endsWith('.md'))
    .map(f => f.slice(0, -3))
    .sort()
  const topic = (name: string) => fs.readFileSync(path.join(topicsDir, `${name}.md`), 'utf8').trim()
  if (positionals[0] && topics.includes(positionals[0])) {
    if (opts.all) throw new Error('docs takes a topic, a block or a plugin, or --all, not both')
    console.log(topic(positionals[0]))
    return
  }
  const info = await api('/api/wp/docs')
  for (const e of info.errors) console.error(`config error: ${e}`)
  const plugins: { name: string; blocks?: string[]; menu?: boolean }[] = info.plugins ?? []
  const asked = positionals[0]
  if (asked && opts.all) throw new Error('docs takes a block or plugin, or --all, not both')
  const only = asked && (plugins.find(x => x.name === asked) ?? plugins.find(x => x.blocks?.includes(asked)))
  if (asked && !only)
    throw new Error(
      `no topic, block or plugin named "${asked}" here: the topics are ${topics.join(', ')}, the blocks are on the menu (workpad docs), the plugins are ${plugins.map(x => x.name).join(', ')}`,
    )
  const shown = (x: { name: string }) => (only ? x.name === only.name : !!opts.all)
  if (!only)
    console.log(info.pages ? `${info.pages.trim()}\n` : 'The config failed to load, so pages show as their raw text.\n')
  if (!only && !opts.all) {
    const rest = plugins.filter(x => !x.menu).map(x => x.name)
    if (rest.length) console.log(`Plugins with nothing on the menu: ${rest.join(', ')}.\n`)
    console.log(
      `How to write a block: workpad docs <block>, the docs of the plugin that brings it (a plugin by its name too). Working with the board: workpad docs <topic>, the topics ${topics.join(', ')}. Everything at once: workpad docs --all.`,
    )
  }
  if (opts.all) for (const t of topics) console.log(`<!-- topic: ${t} -->\n${topic(t)}\n`)
  for (const e of (info.plugins ?? []).filter(shown)) {
    console.log(`<!-- plugin: ${e.name} -->\n# Plugin: ${e.name}\n`)
    if (e.error) console.log(`It failed to load: ${e.error}\n`)
    if (e.docs) console.log(`${e.docs.trim()}\n`)
    if (e.events?.length) {
      console.log(
        'Events it writes (handed out: a `listen` on the page gets them, and `status` counts them; the others only when asked for by type):\n',
      )
      for (const v of e.events)
        console.log(`- \`${v.type}\`${v.handOut ? ' (handed out)' : ''}${v.description ? `: ${v.description}` : ''}`)
      console.log()
    }
    for (const c of e.commands)
      console.log(`- \`workpad ${[c.name, c.usage].filter(Boolean).join(' ')}\`: ${c.description}`)
    if (e.routes.length) console.log(`\nRoutes (\`auth\`: needs the project's token, header \`x-workpad-token\`):\n`)
    for (const r of e.routes) {
      const takes = [r.body && `body ${JSON.stringify(r.body)}`, r.query && `query ${JSON.stringify(r.query)}`]
        .filter(Boolean)
        .join(', ')
      console.log(
        `- \`${r.method} ${r.path}\`${r.auth ? ' (auth)' : ''}: ${r.description}${takes ? ` (${takes})` : ''}`,
      )
    }
    console.log()
  }
  return
}
