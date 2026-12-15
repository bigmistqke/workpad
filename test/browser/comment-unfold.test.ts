// Going to a comment whose passage is hidden (inside a closed details) shows it: the bar's unread
// pill unfolds what holds the passage and opens the thread, in view.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const CONFIG = `import { defineConfig } from '@bigmistqke/workpad'
import comments from '@bigmistqke/workpad/comments'
export default defineConfig({ plugins: [comments()] })
`

const filler = Array.from({ length: 40 }, (_, i) => `Filler ${i}.`).join('\n\n')
const PAGE = `# Fold

${filler}

:::details[Hidden part]
The folded passage sits here.
:::

${filler}
`

test('the unread pill going to a comment in a closed details unfolds it', { timeout: 90000 }, async t => {
  const proj = await project({ config: CONFIG, pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote: 'folded passage', before: 'The ', after: ' sits here.', block: 0, text: 'why?' }),
  )
  const comment = await until('the comment', () => proj.events().find(e => e.type === 'comments:new'))
  // its thread's birth, as the reader's page writes it with the comment (plugins/comments)
  proj.cli('append', '--page', 'q', '--type', 'chat:new', '--data', JSON.stringify({ chat: `comment-${comment.id}`, source: 'comments', about: comment.id }))
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: `comment-${comment.id}`, text: 'because' }),
  )
  await page.goto(proj.url('q'))
  await page.waitForSelector('.wp-comment-badge', { state: 'attached' })
  await becomes(() => page.$eval('details', d => d.open), false, 'folded to begin with')
  await becomes(() => page.locator('.wp-thread:not(.wp-comment-new)').isVisible(), false, 'thread closed')
  await page.locator('[data-pill=unread]').click()
  await until('unfolded', async () => (await page.$eval('details', d => d.open)) || null)
  await page.waitForSelector('.wp-thread:not(.wp-comment-new)', { state: 'visible' })
  const box = await page.locator('.wp-thread:not(.wp-comment-new)').boundingBox()
  const height = page.viewportSize()!.height
  assert.ok(box && box.y >= 0 && box.y + box.height <= height, 'the thread is in view')
  assert.deepEqual(errors, [])
})
