// The toc plugin: the page's sections beside it, the one being read, a dot where something waits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, frames, project, still, until } from './project.ts'

const CONFIG = `import toc from '@bigmistqke/workpad/toc'\nexport default { plugins: [toc({ always: true })] }\n`
const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
const PAGE = `# Long page\n\n## Start\n\n${filler(30, 'Start')}\n\n## Middle\n\n${filler(10, 'Middle')}\n\n### A part of it\n\n${filler(30, 'Part')}\n\n## The question\n\n:::form{name=q}\n:text[Why]{name=why}\n:::\n\n${filler(30, 'End')}\n`

test(
  'toc: the sections, numbered; the one being read; a click goes there; a dot where a question waits; a button when narrow',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { p: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1400, height: 800 })
    await page.goto(proj.url('p'))
    const entries = () => page.$$eval('.wp-toc a', as => as.map(a => a.textContent))
    await until('the contents', async () => (await entries()).length === 4 || null)
    await becomes(entries, ['1Start', '2Middle', '2.1A part of it', '3The question'])
    await becomes(() => page.locator('.wp-toc').isVisible(), true, 'beside the text on a wide window')
    await becomes(() => page.locator('.wp-toc-toggle').isHidden(), true)
    const current = () => page.$eval('.wp-toc a[aria-current]', a => a.textContent)
    await becomes(current, '1Start')
    await becomes(
      () => page.$$eval('.wp-toc a[data-waiting]', as => as.map(a => a.textContent)),
      ['3The question'],
      'a dot where a question waits',
    )

    await page.click('.wp-toc a >> text=A part of it')
    await until('there, and marked', async () => {
      const top = await page.$eval('h3', h => h.getBoundingClientRect().top)
      return (top > 0 && top < 120 && (await current()) === '2.1A part of it') || null
    })

    // narrow: a button in the header opens it
    await page.setViewportSize({ width: 700, height: 800 })
    await until(
      'folded into a button',
      async () =>
        ((await page.locator('.wp-toc-toggle').isVisible()) && (await page.locator('.wp-toc').isHidden())) || null,
    )
    const expanded = () => page.getAttribute('.wp-toc-toggle', 'aria-expanded')
    await becomes(expanded, 'false')
    await page.click('.wp-toc-toggle')
    await becomes(() => page.locator('.wp-toc').isVisible(), true)
    await becomes(expanded, 'true', 'the button is active while the panel is open')
    await page.click('.wp-toc a >> text=The question')
    await until('there, and closed', async () => (await page.locator('.wp-toc').isHidden()) || null)
    await becomes(expanded, 'false')
    assert.deepEqual(errors, [])
  },
)

test('toc: sub headings down to ######, each nested under its section', { timeout: 60000 }, async t => {
  const DEEP = `# Deep page\n\n## A\n\n### A1\n\n#### A1a\n\n##### A1a-i\n\n###### A1a-i-x\n\n#### A1b\n\n## B\n\n#### B skipped a level\n\n${filler(30, 'End')}\n`
  const proj = await project({ config: CONFIG, pages: { p: DEEP } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.goto(proj.url('p'))
  const entries = () =>
    page.$$eval('.wp-toc a', as =>
      as.map(a => {
        // how deep it sits: the lists around it inside the panel
        let depth = 0
        for (let el = a.parentElement; el && !el.classList.contains('wp-toc'); el = el.parentElement)
          if (el.tagName === 'OL') depth++
        return `${depth} ${a.querySelector('.wp-toc-number')!.textContent} ${a.querySelector('.wp-toc-text')!.textContent}`
      }),
    )
  await until('the contents', async () => (await entries()).length === 8 || null)
  await becomes(entries, [
    '1 1 A',
    '2 1.1 A1',
    '3 1.1.1 A1a',
    '4 1.1.1.1 A1a-i',
    '5 1.1.1.1.1 A1a-i-x',
    '3 1.1.2 A1b',
    '1 2 B',
    '2 2.0.1 B skipped a level',
  ])
  // the page numbers them too (the style gives the counters, not what they come to)
  await becomes(
    () => page.$eval('#wp-main > h6', h => getComputedStyle(h, '::before').content),
    'counter(h2) "." counter(h3) "." counter(h4) "." counter(h5) "." counter(h6)',
  )
  await page.click('.wp-toc a >> text=A1a-i-x')
  await until('there, and marked', async () => {
    const at = await page.$eval('.wp-toc a[aria-current] .wp-toc-text', a => a.textContent)
    return at === 'A1a-i-x' || null
  })
  assert.deepEqual(errors, [])
})

test('toc: built in, a page opts in through its frontmatter', { timeout: 60000 }, async t => {
  const BODY = `# Long page\n\n## One\n\n${filler(10, 'One')}\n\n## Two\n\n${filler(10, 'Two')}\n`
  // no config: the built-in one
  const proj = await project({
    pages: { plain: BODY, asks: `---\nplugins:\n  toc: true\n---\n${BODY}`, top: `---\ntoc: true\n---\n${BODY}` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1400, height: 800 })
  const shown = async () =>
    (await page.locator('.wp-toc').isVisible()) || (await page.locator('.wp-toc-toggle').isVisible())

  await page.goto(proj.url('asks'))
  await until('contents where the page asks', async () => (await page.locator('.wp-toc a').count()) === 2 || null)
  await becomes(shown, true)
  await page.goto(proj.url('plain'))
  await page.waitForSelector('h2')
  await still()
  await becomes(shown, false, 'none where it does not')
  await page.goto(proj.url('top'))
  await page.waitForSelector('h2')
  await still()
  await becomes(shown, false, "a top-level toc: is not the plugin's: its settings are under plugins:")
  await page.goto(proj.url('plain'))
  await page.waitForSelector('h2')
  // the frontmatter changes while the page is open: it comes
  proj.page('plain', `---\nplugins:\n  toc: true\n---\n${BODY}`)
  await until('it came with the frontmatter', async () => (await shown()) || null)
  assert.deepEqual(errors, [])
})

test(
  'toc({ always: true }): on every page, a page says plugins: { toc: false } to go without',
  { timeout: 60000 },
  async t => {
    const proj = await project({ config: CONFIG, pages: { off: `---\nplugins:\n  toc: false\n---\n${PAGE}` } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1400, height: 800 })
    await page.goto(proj.url('off'))
    await page.waitForSelector('h2')
    await still()
    await becomes(
      async () => (await page.locator('.wp-toc').isHidden()) && (await page.locator('.wp-toc-toggle').isHidden()),
      true,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'toc: the panel fits its items, between bounds the options set and a page overrides',
  { timeout: 60000 },
  async t => {
    const BOUNDED = `import toc from '@bigmistqke/workpad/toc'\nexport default { plugins: [toc({ maxWidth: 300 })] }\n`
    const short = `# Short\n\n## One\n\n${filler(5, 'One')}\n\n## Two\n\n${filler(5, 'Two')}\n`
    const long = `# Long\n\n## A heading that goes on for quite a while, longer than any panel would be\n\n${filler(5, 'One')}\n\n## Two\n\n${filler(5, 'Two')}\n`
    const proj = await project({
      config: BOUNDED,
      pages: {
        short: `---\nplugins:\n  toc: true\n---\n${short}`,
        long: `---\nplugins:\n  toc: true\n---\n${long}`,
        narrow: `---\nplugins:\n  toc:\n    maxWidth: 200px\n---\n${long}`,
        broken: `---\ntoc: [unclosed\n---\n${short}`,
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 1500, height: 800 })
    const panel = async (name: string) => {
      await page.goto(proj.url(name))
      await until(`contents on ${name}`, async () => (await page.locator('.wp-toc a').count()) === 2 || null)
      // at the window's left edge, and the page centred in the space right of it: as far from the
      // panel as from the window's right edge
      return page.evaluate(() => {
        const r = document.querySelector('.wp-toc')!.getBoundingClientRect()
        const m = document.querySelector('#wp-main')!.getBoundingClientRect()
        const balance = Math.round(m.left - r.right - (document.body.clientWidth - m.right))
        return { width: Math.round(r.width), left: Math.round(r.left), balance }
      })
    }
    assert.deepEqual(await panel('short'), { width: 160, left: 16, balance: 0 }, 'short items: the minimum')
    assert.deepEqual(await panel('long'), { width: 300, left: 16, balance: 0 }, "long ones: the project's maximum")
    assert.equal((await panel('narrow')).width, 200, "the page's own maximum, from YAML")

    // frontmatter that isn't YAML: said on the page, and read as none
    await page.goto(proj.url('broken'))
    await page.waitForSelector('h1')
    await becomes(async () => /^frontmatter: /.test((await page.textContent('pre.wp-error'))!), true)
    assert.deepEqual(errors, [])
  },
)

test('toc: docked, a figure wider than the text stays clear of it', { timeout: 60000 }, async t => {
  // long titles: the panel at its widest, so a figure centred on the page would run under it
  const long = (n: number) => `## A section with a rather long title, number ${n}\n\n${filler(5, 'Text')}`
  // an image alone in its paragraph is a figure (base.css), wider than the text
  const wide = '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="40"><rect width="3000" height="40"/></svg>'
  const proj = await project({
    config: CONFIG,
    pages: { p: `# Figures\n\n${long(1)}\n\n![A wide figure](wide.svg)\n\n${long(2)}\n` },
    files: { '.workpad/pages/wide.svg': wide },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.goto(proj.url('p'))
  await until('the contents', async () => (await page.$$('.wp-toc a')).length === 2 || null)
  let docked = 0
  for (let width = 900; width <= 1500; width += 50) {
    await page.setViewportSize({ width, height: 800 })
    await frames(page)
    if (await page.locator('.wp-toc').isHidden()) continue
    docked++
    const toc = await page.$eval('.wp-toc', e => e.getBoundingClientRect().right)
    const fig = await page.$eval('p:has(> img:only-child)', e => e.getBoundingClientRect().left)
    assert.ok(fig >= toc, `at ${width}px the figure starts at ${fig}, under the panel (to ${toc})`)
  }
  assert.ok(docked > 0, 'docked at some width')
  assert.deepEqual(errors, [])
})

test('toc: docked, a grid keeps the columns it asks for in the room left', { timeout: 60000 }, async t => {
  const card = (n: number) => `:::item[Card ${n}]\nSome text.\n:::`
  const proj = await project({
    config: CONFIG,
    pages: { p: `# Grid\n\n## One\n\n${filler(3, 'Text')}\n\n::::grid{cols=2}\n${[1, 2, 3, 4].map(card).join('\n\n')}\n::::\n\n## Two\n\nMore.\n` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.goto(proj.url('p'))
  await until('the contents', async () => (await page.$$('.wp-toc a')).length === 2 || null)
  let checked = 0
  for (let width = 1000; width <= 1500; width += 50) {
    await page.setViewportSize({ width, height: 800 })
    await frames(page)
    if (await page.locator('.wp-toc').isHidden()) continue
    const { grid, columns } = await page.$eval('.wp-grid', g => ({
      grid: g.getBoundingClientRect().width,
      columns: new Set([...g.children].map(c => Math.round(c.getBoundingClientRect().left))).size,
    }))
    // room for two of at least 200px: two, as asked
    if (grid < 500) continue
    checked++
    assert.equal(columns, 2, `at ${width}px the grid (${grid}px wide) has ${columns} columns`)
  }
  assert.ok(checked > 0, 'docked with room for two at some width')
  assert.deepEqual(errors, [])
})
