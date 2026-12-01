// A command's context has the API onto the project's state (`ctx.wb`): what a plugin's command reads
// and changes goes through the project's server, as whoever runs the command. And a config's own
// commands (`commands` in the config), without a plugin around them, get the same context.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project } from './project.ts'

const PAGE = `# Merges\n\n:::form{name=merge}\n**Merge !2152?**\n\n:radio[Yes]{name=go} :radio[No]{name=go}\n:::\n`

// a plugin of the project's own: `whiteboard mr` lists the open forms, `whiteboard mr hold` holds one
const CONFIG = `export default {
  plugins: [{
    name: 'mr',
    commands: {
      '': {
        description: 'the open forms',
        async run(ctx) {
          for (const f of await ctx.wb.forms({ state: 'open' })) console.log(\`\${f.page}#\${f.name}: \${f.question} [\${f.options.map(o => o.label).join('/')}]\`)
        },
      },
      hold: {
        description: 'hold a form',
        args: '<page#form> <reason>',
        async run(ctx) {
          const e = await ctx.wb.hold(ctx.positionals[0], ctx.positionals[1])
          console.log(\`held by \${e.by}\`)
        },
      },
    },
  }],
}\n`

test("a plugin's command reads and changes the project's state through ctx.wb", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { m: PAGE } })
  t.after(() => proj.close())
  assert.equal(proj.cli('mr').trim(), 'm#merge: Merge !2152? [Yes/No]')
  assert.equal(proj.cliWith({ WHITEBOARD_AGENT: 'lead' }, 'mr', 'hold', 'm#merge', 'waits for !2145').trim(), 'held by lead')
  assert.equal(proj.cli('mr').trim(), '')
  assert.match(proj.cli('status'), /nothing open/)
  const hold = proj.events().find(e => e.type === 'whiteboard:hold')!
  assert.deepEqual(hold.data, { forms: ['merge'], reason: 'waits for !2145' })
  assert.equal(hold.by, 'lead')
})

// the same, as the config's own command: `whiteboard mr`, no plugin; one marked live is accepted
const CONFIG_COMMANDS = `export default {
  commands: {
    mr: {
      description: 'the open forms, from the config',
      args: '[state]',
      async run(ctx) {
        const forms = await ctx.wb.forms({ state: ctx.positionals[0] ?? 'open' })
        console.log(forms.map(f => \`\${f.name} \${f.state}\`).join('\\n'))
        console.log(\`folder: \${ctx.dataDir.endsWith('/.whiteboard/mr')}\`)
      },
    },
    poke: { description: 'for a page to call', live: true, run: () => console.log('poked') },
  },
}\n`

test("a config's own commands: run as whiteboard <name>, with a command's context, listed in the help", { timeout: 60000 }, async t => {
  const proj = await project({ config: CONFIG_COMMANDS, pages: { m: PAGE } })
  t.after(() => proj.close())
  assert.equal(proj.cli('mr'), 'merge open\nfolder: true\n')
  proj.cli('hold', 'm', 'merge', 'waits')
  assert.equal(proj.cli('mr', 'held'), 'merge held\nfolder: true\n')
  assert.equal(proj.cli('poke').trim(), 'poked')
  const help = proj.cli('help')
  assert.match(help, /from this project's config:\n\n  whiteboard mr \[state\]\n      the open forms, from the config/)
  assert.match(proj.cli('mr', '--help'), /^usage: whiteboard mr \[state\]/)
})

test("a config's command named as a built-in command or a plugin is refused, saying why", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { m: PAGE } })
  t.after(() => proj.close())
  const named = (name: string) =>
    fs.writeFileSync(
      path.join(proj.dir, '.whiteboard', 'config.ts'),
      `export default { commands: { ${JSON.stringify(name)}: { description: 'x', run: () => console.log('ran') } } }\n`,
    )
  named('status')
  assert.match(proj.run(['help']).stderr, /command "status" in .*config\.ts: `whiteboard status` is whiteboard's own/)
  named('chat')
  const plugin = proj.run(['chat'])
  assert.match(plugin.stderr, /command "chat" in .*config\.ts: the plugin chat has that name/)
  assert.notEqual(plugin.stdout.trim(), 'ran')
})
