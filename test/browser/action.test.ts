// Actions (the action plugin): a button the reader presses to have the agent do something now. Not
// a question: never open on the page, in its counter or in status; each press an event of its own,
// with its data and where it was pressed, handed out as answers are, the button saying how it went.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const DASHBOARD = `# Calls

## Calls today

::::timeline
${[1, 2, 3, 4, 5]
  .map(
    n =>
      `:::item[:when[0${n}:1${n}] Call ${n}]\nRang for ${n * 10} seconds.\n\n:action[Investigate]{name=investigate call=c-${n}}\n:::`,
  )
  .join('\n\n')}
::::

:::action{name=redeploy}
:select[Environment]{name=env options="staging, production"}
:button[Redeploy]
:::

:::form{name=keep}
Keep the log?
:::
`

/** Where screenshots go, when asked for (WORKPAD_SHOTS): a folder. */
const SHOTS = process.env.WORKPAD_SHOTS

const lines = (out: string) =>
  out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))

test(
  'actions: never open; each press an event with its data and where it was pressed, received and handled',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { dash: DASHBOARD } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 1100 })
    await page.goto(proj.url('dash'))
    await page.waitForSelector('form[name=keep][data-wp-open]')

    // five of one name, none a question: no complaint, and only the form is open
    await becomes(() => page.locator('button[data-wp-action=investigate]').count(), 5)
    await becomes(() => page.locator('.wp-error').count(), 0, 'no warning on the page')
    assert.equal(proj.run(['check', 'dash']).stdout.trim(), 'nothing wrong on dash')
    await becomes(
      () => page.evaluate(() => [...document.querySelectorAll('[data-wp-open]')].map(f => f.getAttribute('name'))),
      ['keep'],
    )
    const status = async () =>
      (await (await fetch(proj.url('api/wp/status?page=dash'))).json()) as { open: string[]; asks: string[] }[]
    assert.deepEqual((await status())[0].open, ['keep'])
    assert.deepEqual((await status())[0].asks, ['keep'])

    // the third call's, pressed twice: two events, each its own
    const third = page.locator('button[data-wp-action=investigate]').nth(2)
    await third.click()
    await until('the first press is in', () => proj.events().filter(e => e.type === 'investigate').length === 1 || null)
    await third.click()
    await until(
      'the second press is in',
      () => proj.events().filter(e => e.type === 'investigate').length === 2 || null,
    )
    // the fifth's: its own data
    await page.locator('button[data-wp-action=investigate]').nth(4).click()
    await until('the fifth is in', () => proj.events().filter(e => e.type === 'investigate').length === 3 || null)

    const presses = proj.events().filter(e => e.type === 'investigate')
    assert.deepEqual(
      presses.map(e => [e.action, e.data]),
      [
        ['Investigate', { call: 'c-3' }],
        ['Investigate', { call: 'c-3' }],
        ['Investigate', { call: 'c-5' }],
      ],
    )
    assert.deepEqual(presses[0].at, { item: 'Call 3', heading: 'Calls today', anchor: '#calls-today' })
    assert.equal(new Set(presses.map(e => e.id)).size, 3)

    // still nothing open but the form: pressing never makes it a question
    assert.deepEqual((await status())[0].open, ['keep'])

    // with inputs: what they hold is its data
    await page.selectOption('form[data-wp-action=redeploy] select', 'production')
    await page.click('form[data-wp-action=redeploy] button')
    const redeploy = await until('the redeploy is in', () => proj.events().find(e => e.type === 'redeploy'))
    assert.equal(redeploy.action, 'Redeploy')
    assert.deepEqual(redeploy.data, { env: 'production' })
    assert.equal(redeploy.at.heading, 'Calls today')
    assert.equal(page.url(), proj.url('dash'), 'the form is not submitted as a page would be')

    // a listen gets them as answers, with data and where they were pressed; --type takes one action's
    const only = lines(proj.cli('listen', '--wait', '--page', 'dash', '--type', 'redeploy'))
    assert.deepEqual(
      only.map(e => e.type),
      ['redeploy'],
    )
    const listened = proj.run(['listen', '--wait', '--page', 'dash'])
    const got = lines(listened.stdout)
    assert.deepEqual(
      got.filter(e => e.type === 'investigate').map(e => [e.data.call, e.at.item]),
      [
        ['c-3', 'Call 3'],
        ['c-3', 'Call 3'],
        ['c-5', 'Call 5'],
      ],
    )
    assert.doesNotMatch(listened.stderr, /still unanswered on dash: .*investigate/)
    assert.doesNotMatch(listened.stderr, /still unanswered on dash: .*redeploy/)

    // the button says where its press went: received, then handled
    const line = page.locator('button[data-wp-action=investigate] + .wp-action-status').first()
    await until('received', async () => (await line.textContent().catch(() => null))?.startsWith('received') || null)
    // the thread shows where it was pressed
    const shown = proj.cli('thread', presses[2].id)
    assert.match(shown, /action investigate, pressed Investigate/)
    assert.match(shown, /at: "Call 5" under "Calls today" \(#calls-today\)/)
    assert.match(shown, /:action\[Investigate\]\{name=investigate call=c-5\}/)
    if (SHOTS) await page.locator('.wp-timeline').screenshot({ path: `${SHOTS}/action-timeline.png` })
    proj.cli('handled', ...presses.map(e => e.id), redeploy.id)
    await until('handled', async () => (await line.textContent().catch(() => null)) === 'handled' || null)

    // after all that: nothing of them waits for the reader, nothing for the agent
    const [after] = await status()
    assert.deepEqual(after.open, ['keep'])
    assert.equal(proj.run(['status']).stdout.includes('investigate'), false, 'status says nothing of them')
    assert.deepEqual(errors, [])
  },
)
