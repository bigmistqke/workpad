// A command's context has the API onto the project's state (`ctx.wb`): what a plugin's command reads
// and changes goes through the project's server, as whoever runs the command.
import { test } from 'node:test'
import assert from 'node:assert/strict'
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
