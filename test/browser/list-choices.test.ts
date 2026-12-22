// A form of `- ( )` items and one of `- [ ]` items: answering each sends its labels, the preselected
// item starts picked, and a task list outside a form stays a list of states.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const PAGE = `# Lists

:::form[Which logger?]{name=logger chat=false}
- ( ) Pino
- (x) \`console\` and jq
- ( ) [Winston](https://example.com)
:::

:::form[Which phones?]{name=phones chat=false}
- [ ] Android
- [x] iPhone
- [ ] Other **phone**
:::

- [ ] a state outside
`

test('list choices: answering `- ( )` and `- [ ]` items sends their labels', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { l: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('l'))
  await page.waitForSelector('form[name=logger]')

  await becomes(
    () => page.locator('form[name=logger] input[type=radio]:checked').getAttribute('value'),
    'console and jq',
    'the (x) item starts picked',
  )
  await page.locator('form[name=logger] input[value=Pino]').check()
  await page.click('form[name=logger] button.wp-primary')
  const logger = await until('the radio answer', () => proj.events().find(e => e.type === 'logger'))
  assert.deepEqual(logger.data, { logger: 'Pino' })

  await becomes(
    () => page.locator('form[name=phones] input[type=checkbox]:checked').count(),
    1,
    'the [x] item starts checked',
  )
  await page.locator('form[name=phones] input[value=Android]').check()
  await page.locator('form[name=phones] input[value=iPhone]').uncheck()
  await page.locator('form[name=phones] input[value="Other phone"]').check()
  await page.click('form[name=phones] button.wp-primary')
  const phones = await until('the checkbox answer', () => proj.events().find(e => e.type === 'phones'))
  assert.deepEqual(phones.data, { phones: ['Android', 'Other phone'] })

  await becomes(
    () => page.locator('li.task-list-item input[disabled]').count(),
    1,
    'the list outside stays a state',
  )
  assert.deepEqual(errors, [])
})
