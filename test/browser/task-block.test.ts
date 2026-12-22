// The `::task` block: a task list's window in the page, the one its card docks. Of the page it is on,
// with its chat, following ticks live; of another page (`page=`), its steps live too, no chat, its
// title a link to it docked on its own page. A plugin's block places one with `ctx.markdown`.
import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { becomes, browser, project, until } from './project.ts'

const PLAN = JSON.stringify({
  title: 'Faster tests',
  description: 'Make the suite faster.',
  steps: ['Setup', 'The slowest 15'],
})
const HERE = JSON.stringify({ title: 'Job work', steps: ['Only step'] })

// a plugin whose block places a task list itself
const CONFIG = `export default {
  plugins: [
    {
      name: 'jobs',
      blocks: {
        jobtasks: { html: ctx => ctx.markdown('::task{id="faster" page="goldens"}') },
      },
    },
  ],
}
`

const JOB = `# Job

## Tasks

::task{id=faster page=goldens}

::task{id=here}

## Placed by a plugin

::jobtasks
`

test(
  'task block: draws a task list inline, live, of its page with its chat, of another page without',
  { timeout: 90000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { goldens: '# Goldens\n', job: JOB } })
    const { browser: b, page } = await browser()
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-block-'))
    t.after(async () => {
      await b.close()
      await proj.close()
      fs.rmSync(tmp, { recursive: true, force: true })
    })
    const write = (name: string, text: string) => (fs.writeFileSync(path.join(tmp, name), text), path.join(tmp, name))
    proj.cli('task', 'new', 'goldens', 'faster', '--file', write('plan.json', PLAN))
    proj.cli('task', 'log', 'goldens', 'faster', 'starting')
    proj.cli('task', 'new', 'job', 'here', '--file', write('here.json', HERE))

    await page.setViewportSize({ width: 1000, height: 900 })
    await page.goto(proj.url('job'))
    const blocks = page.locator('[data-block=task] .wp-task-window')
    await until('the three windows', async () => ((await blocks.count()) === 3 ? true : null))
    const other = blocks.nth(0)
    const own = blocks.nth(1)
    const placed = blocks.nth(2)

    // another page's: its title, description and steps, its title a link to it docked there, no chat
    await becomes(other.locator('.wp-window-title'), 'Faster tests')
    await becomes(
      () =>
        other
          .locator('a.wp-window-title')
          .getAttribute('href')
          .then(h => h?.endsWith('/goldens?dock=task:faster')),
      true,
    )
    await until('its steps', async () => ((await other.innerText()).includes('The slowest 15') ? true : null))
    await becomes(() => other.locator('.wp-task-chat').count(), 0, 'no chat')
    await becomes(() => other.locator('details.wp-task-log summary').first().textContent(), 'Log (1)')
    await becomes(() => other.locator(':scope > .wp-toast-bar').count(), 1, 'its progress line')

    // the page's own: with its chat, as the docked window has it
    await becomes(own.locator('.wp-window-title'), 'Job work')
    await until('its chat', () => own.locator('.wp-task-chat .wp-chat-window').count())
    // not dockable: the card's window is the docked one
    await becomes(() => own.getAttribute('data-wp-dockable'), null)

    // the plugin's: the same window
    await becomes(placed.locator('.wp-window-title'), 'Faster tests')

    // live: a tick on the other page shows in both of its windows, a tick here in its own
    proj.cli(
      'task',
      'tick',
      'goldens',
      'faster',
      'Setup',
      '--reflection',
      write('r.md', '**Happened:** set up.\n**Next:** the slowest.\n'),
    )
    await until('the other page’s tick', () => other.locator('.wp-task-reflection').count())
    await until('the plugin’s tick', () => placed.locator('.wp-task-reflection').count())
    proj.cli(
      'task',
      'tick',
      'job',
      'here',
      'Only step',
      '--reflection',
      write('r2.md', '**Happened:** done.\n**Next:** nothing.\n'),
    )
    await until('the own tick', () => own.locator('.wp-task-reflection').count())
    await becomes(() => own.locator(':scope > .wp-toast-bar').getAttribute('data-tone'), 'good', 'done, its line green')
  },
)
