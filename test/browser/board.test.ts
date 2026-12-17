// The shared server's overview as columns: a column per state (what waits for you, what changed
// lately, the rest) or, switched, a column per project; projects without pages folded at the end.
// A shared server in-process (src/hub.ts) over a throwaway machine folder with several projects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHub } from '../../src/hub.ts'
import { becomes, browser, until } from './project.ts'

// a parked form beside the question: set aside, it waits for no one, so the page counts one open
const QUESTION = `# Plan\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n:::form[Later]{name=later chat=false parked}\n:button[Start it]\n:::\n`

test(
  'overview: columns by state, the switch to a column per project, projects without pages folded; live, and the view in the address only',
  { timeout: 60000 },
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-board-')))
    const page = (rel: string, name: string, text: string, hoursAgo = 0) => {
      const file = path.join(root, rel, '.workpad', 'pages', `${name}.md`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
      if (hoursAgo) {
        const when = new Date(Date.now() - hoursAgo * 3_600_000)
        fs.utimesSync(file, when, when)
      }
    }
    const bare = (rel: string) => fs.mkdirSync(path.join(root, rel, '.workpad', 'pages'), { recursive: true })
    page('jobs/asks', 'plan', QUESTION, 1)
    page('jobs/asks', 'notes', '# Asks notes\n', 2)
    page('jobs/busy', 'draft', '# Draft\n')
    page('jobs/old', 'report', '# Old report\n', 5)
    // enough projects that the columns run wider than the window
    for (const n of [1, 2, 3, 4, 5, 6]) page(`jobs/more-${n}`, 'page', `# More ${n}\n`, 6 + n)
    bare('worktrees/empty-a')
    bare('worktrees/empty-b')
    // no pages, but documents to read: a column of its own by project, folded with the rest by state
    bare('worktrees/docs-only')
    fs.writeFileSync(path.join(root, 'worktrees/docs-only/README.md'), '# Docs only\n')
    const machine = path.join(root, 'machine')
    fs.mkdirSync(machine)
    fs.writeFileSync(
      path.join(machine, 'config.json'),
      JSON.stringify({ entries: { box: { include: ['~/jobs/*', '~/worktrees/*'] } } }),
    )
    const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
    const server = http.createServer((req, res) => void hub.handle(req, res))
    server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const { browser: b, page: tab, errors } = await browser()
    t.after(async () => {
      await b.close()
      hub.close()
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    })
    await tab.setViewportSize({ width: 1200, height: 800 })
    await tab.goto(`${base}/`)

    // no heading: the layout's select and the search start right under the page's top bar, which names it
    await becomes(() => tab.locator('#wp-main h1').count(), 0)
    await becomes(async () => (await tab.textContent('.wp-nav'))?.includes('workpad'), true)
    const navBottom = await tab.locator('.wp-nav').evaluate(el => el.getBoundingClientRect().bottom)
    const barTop = await tab.locator('.wp-board-bar').evaluate(el => el.getBoundingClientRect().top)
    assert.ok(
      barTop - navBottom >= 0 && barTop - navBottom <= 24,
      `the bar starts under the top bar: ${barTop - navBottom}px`,
    )

    // a column per state: each a window, its title in its bar and how many pages where a form's
    // state goes; each page a row in it, with its project and what waits on it
    const columns = (view: string) =>
      tab.$$eval(`.wp-board[data-board=${view}] > .wp-board-column`, cols =>
        cols.map(col => ({
          title: col.querySelector('.wp-window-bar .wp-window-title')?.textContent?.trim(),
          state: col.querySelector('.wp-window-bar .wp-window-state')?.textContent?.trim(),
          window: col.classList.contains('wp-window'),
          visible: (col as HTMLElement).offsetParent !== null,
          waits: col.classList.contains('wp-board-waits'),
          cards: [...col.querySelectorAll('.wp-board-card')].map(
            c =>
              `${c.querySelector('.wp-board-title')!.textContent} @ ${c.querySelector('.wp-board-project')?.textContent ?? ''}`,
          ),
          counts: [...col.querySelectorAll('.wp-board-head .wp-count-pill')].map(c => c.textContent),
        })),
      )
    let state = await columns('state')
    assert.deepEqual(
      state.map(c => c.title),
      ['Waiting for you', 'Active', 'Quiet', 'Without pages'],
    )
    assert.deepEqual(
      state.map(c => c.state),
      ['1 page', '2 pages', '7 pages', '3 projects'],
    )
    assert.ok(
      state.every(c => c.window),
      'each column is the shared window',
    )
    assert.ok(
      state.every(c => c.visible),
      'the columns by state show first',
    )
    assert.deepEqual(state[0]!.cards, ['Plan @ jobs › asks'])
    assert.ok(state[0]!.waits, 'the column of what waits is marked')
    // what the column holds, said on hover
    await becomes(
      async () => /changed in the last 3 hours/.test((await tab.getAttribute('.wp-board-active > .wp-window-bar', 'title'))!),
      true,
    )
    // what waits on a page: a pill per kind at the top right, its icon and count, said in full on
    // hover, linked to the first of its kind on the page
    const badge = '.wp-board-waiting .wp-board-card .wp-count-pill[data-kind=question]'
    await becomes(() => tab.textContent(badge), '1')
    await becomes(() => tab.getAttribute(badge, 'title'), '1 question waiting for you')
    await becomes(() => tab.getAttribute(badge, 'href'), '/box/jobs/asks/plan#form:pick')
    await becomes(() => tab.locator('.wp-board-waiting .wp-board-card .wp-count-pill svg').count(), 1)
    // soft: the colour as its text over a tint of it; hovered, a link pill fills (the page's colour as its text)
    const look = () =>
      tab.$eval(badge, el => {
        const s = getComputedStyle(el)
        return { color: s.color, background: s.backgroundColor, bg: getComputedStyle(document.body).getPropertyValue('--bg') }
      })
    const soft = await look()
    await tab.hover(badge)
    await until('filled on hover', async () => {
      const hovered = await look()
      return hovered.background === soft.color && hovered.color !== soft.color || null
    })
    // its age, short and muted; the rows ruled apart, no box of their own
    await becomes(
      async () => /^updated (1h|\d+m) ago$/.test((await tab.textContent('.wp-board-waiting .wp-board-when'))!),
      true,
    )
    await becomes(
      async () => /^updated \d+h ago$/.test((await tab.textContent('.wp-board-quiet .wp-board-card:last-child .wp-board-when'))!),
      true,
    )
    const rows = await tab.$$eval('.wp-board[data-board=state] .wp-board-quiet .wp-board-card', lis =>
      lis.map(li => {
        const s = getComputedStyle(li)
        return {
          top: s.borderTopWidth,
          left: s.borderLeftWidth,
          title: getComputedStyle(li.querySelector('.wp-board-title')!).fontFamily,
        }
      }),
    )
    assert.equal(rows[0]!.top, '0px', 'no rule above the first row')
    assert.ok(
      rows.slice(1).every(r => r.top !== '0px' && r.left === '0px'),
      'a rule between rows, no box',
    )
    const serif = await tab.$eval('.wp-board-active .wp-window-title', el => getComputedStyle(el).fontFamily)
    assert.equal(rows[0]!.title, serif, 'the page titles in the window title face')
    // a click anywhere on a row opens its page
    await tab.click('.wp-board[data-board=state] .wp-board-quiet .wp-board-card:last-child', {
      position: { x: 250, y: 8 },
    })
    await tab.waitForURL(u => u.pathname === '/box/jobs/more-6/page')
    await tab.goBack()
    await tab.waitForSelector('.wp-board-card')
    // changed in the last three hours, nothing waiting: newest first
    assert.deepEqual(state[1]!.cards, ['Draft @ jobs › busy', 'Asks notes @ jobs › asks'])
    assert.deepEqual(state[2]!.cards.slice(0, 2), ['Old report @ jobs › old', 'More 1 @ jobs › more-1'])
    assert.equal(state[2]!.cards.length, 7)
    // the projects without pages: one folded column, their names inside
    await becomes(() => tab.isVisible('.wp-board[data-board=state] .wp-board-empty li'), false)
    await tab.click('.wp-board[data-board=state] .wp-board-empty summary')
    await becomes(
      () => tab.$$eval('.wp-board[data-board=state] .wp-board-empty li', lis => lis.map(l => l.textContent)),
      ['worktrees › docs-only', 'worktrees › empty-a', 'worktrees › empty-b'],
    )

    // the layout's select: a column per project, the one changed last first, what waits in its header
    await tab.selectOption('select.wp-board-view', 'project')
    await becomes(() => tab.inputValue('select.wp-board-view'), 'project')
    assert.match(tab.url(), /\?columns=project$/)
    await becomes(
      async () => (await columns('state')).every(c => !c.visible),
      true,
      'the columns by state are hidden',
    )
    let projects = await columns('project')
    assert.ok(projects.every(c => c.visible))
    assert.deepEqual(
      projects.map(c => c.title),
      [
        'jobs › busy',
        'jobs › asks',
        'jobs › old',
        ...[1, 2, 3, 4, 5, 6].map(n => `jobs › more-${n}`),
        'worktrees › docs-only',
        'Without pages',
      ],
    )
    // the column of a project with only documents: its files aren't in the overview (a checkout can
    // hold thousands); opening the fold lists them, each a link to it
    const docsFold = '.wp-board[data-board=project] .wp-board-docs .wp-folded-documents'
    await becomes(() => tab.$$eval(`${docsFold} .wp-index a`, as => as.length), 0, 'not listed while rendering')
    await tab.click(`${docsFold} summary`)
    await until('the files listed', () => tab.$(`${docsFold} .wp-index a`))
    await becomes(() => tab.$$eval(`${docsFold} .wp-index a`, as => as.map(a => a.textContent)), ['Docs only'])
    await becomes(() => tab.textContent(`${docsFold} > summary .wp-meta`), '1')
    assert.deepEqual(projects[1]!.cards, ['Plan @ ', 'Asks notes @ '])
    // a project's bar only names it: no pills, no count of its pages
    assert.deepEqual(projects[1]!.counts, [])
    assert.equal(projects[1]!.state, undefined)
    assert.deepEqual(
      projects.map(c => c.waits),
      projects.map((_, i) => i === 1),
      'only the column with something waiting is marked',
    )
    // the search: what matches every word stays, by page, project or file; empty columns go;
    // a fold with a match opens; the query is in the address; Esc clears it
    await tab.fill('.wp-board-search', 'docs')
    assert.match(tab.url(), /[?&]q=docs/)
    projects = await columns('project')
    assert.deepEqual(
      projects.filter(c => c.visible).map(c => c.title),
      ['worktrees › docs-only'],
      'only the project whose name or files match',
    )
    await tab.fill('.wp-board-search', 'asks plan')
    projects = await columns('project')
    assert.deepEqual(
      projects.filter(c => c.visible).map(c => c.title),
      ['jobs › asks'],
    )
    await becomes(
      () => tab.$$eval('.wp-board[data-board=project] .wp-board-card:not([hidden]) .wp-board-title', as =>
        as.map(a => a.textContent),
      ),
      ['Plan'],
    )
    await tab.fill('.wp-board-search', 'empty-b')
    await becomes(
      () => tab.isVisible('.wp-board[data-board=project] .wp-board-empty li:not([hidden])'),
      true,
      'the fold opened',
    )
    await tab.fill('.wp-board-search', 'nothing like this')
    await becomes(() => tab.isVisible('.wp-board-nomatch'), true)
    await tab.press('.wp-board-search', 'Escape')
    assert.doesNotMatch(tab.url(), /[?&]q=/)
    await becomes(() => tab.isVisible('.wp-board-nomatch'), false)
    projects = await columns('project')
    assert.ok(
      projects.every(c => c.visible),
      'all back',
    )
    await becomes(
      () => tab.isVisible('.wp-board[data-board=project] .wp-board-empty li'),
      false,
      'the fold closed again',
    )

    // the columns scroll sideways, the page itself does not
    const widths = await tab.$eval('.wp-board[data-board=project]', el => ({
      board: el.scrollWidth,
      shown: el.clientWidth,
      page: document.documentElement.scrollWidth,
      window: window.innerWidth,
    }))
    assert.ok(widths.board > widths.shown, 'the columns run wider than the window')
    assert.ok(widths.shown > 1000, 'the board takes the window’s width')
    assert.ok(widths.page <= widths.window, 'the page has no sideways scroll of its own')

    // live: a new page shows in its column, and the view stays
    page('jobs/old', 'fresh', '# Fresh one\n')
    await until('the new page', () => tab.$('.wp-board[data-board=project] .wp-board-card:has-text("Fresh one")'))
    projects = await columns('project')
    assert.equal(projects[0]!.title, 'jobs › old', 'the project changed last comes first')
    assert.ok(
      projects.every(c => c.visible),
      'still by project after the update',
    )
    await becomes(() => tab.inputValue('select.wp-board-view'), 'project')
    state = await columns('state')
    assert.deepEqual(state[1]!.cards[0], 'Fresh one @ jobs › old')

    // the view is the address's alone: the bare address shows the columns by state
    await tab.goto(`${base}/`)
    await becomes(async () => (await columns('state')).every(c => c.visible), true)
    await tab.goto(`${base}/?columns=project`)
    await becomes(async () => (await columns('project')).every(c => c.visible), true)
    await tab.selectOption('select.wp-board-view', 'state')
    await becomes(() => new URL(tab.url()).search, '')
    await becomes(async () => (await columns('state')).every(c => c.visible), true)
    assert.deepEqual(errors, [])
  },
)
