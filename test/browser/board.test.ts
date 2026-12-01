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
import { browser, until } from './project.ts'

const QUESTION = `# Plan\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n`

test(
  'overview: columns by state, the switch to a column per project, projects without pages folded; live and kept',
  { timeout: 60000 },
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-board-')))
    const page = (rel: string, name: string, text: string, hoursAgo = 0) => {
      const file = path.join(root, rel, '.whiteboard', 'pages', `${name}.md`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
      if (hoursAgo) {
        const when = new Date(Date.now() - hoursAgo * 3_600_000)
        fs.utimesSync(file, when, when)
      }
    }
    const bare = (rel: string) => fs.mkdirSync(path.join(root, rel, '.whiteboard', 'pages'), { recursive: true })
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

    // a column per state: each card a page, with its project and what waits on it
    const columns = (view: string) =>
      tab.$$eval(`.wb-board[data-board=${view}] > .wb-board-column`, cols =>
        cols.map(col => ({
          title: col.querySelector('h2, summary')?.textContent?.trim(),
          visible: (col as HTMLElement).offsetParent !== null,
          waits: col.classList.contains('wb-board-waits'),
          cards: [...col.querySelectorAll('.wb-board-card')].map(
            c => `${c.querySelector('.wb-board-title')!.textContent} @ ${c.querySelector('.wb-board-project')?.textContent ?? ''}`,
          ),
          counts: [...col.querySelectorAll('.wb-board-head .wb-count')].map(c => c.textContent),
        })),
      )
    let state = await columns('state')
    assert.deepEqual(
      state.map(c => c.title),
      ['Waiting for you', 'Active', 'Quiet', '3 without pages'],
    )
    assert.ok(state.every(c => c.visible), 'the columns by state show first')
    assert.deepEqual(state[0]!.cards, ['Plan @ jobs › asks'])
    assert.ok(state[0]!.waits, 'the column of what waits is marked')
    assert.equal(await tab.textContent('.wb-board-waiting .wb-count-open'), '1 open')
    assert.equal(
      await tab.getAttribute('.wb-board-waiting .wb-count-open', 'href'),
      '/box/jobs/asks/plan#wb-waiting',
    )
    // changed in the last three hours, nothing waiting: newest first
    assert.deepEqual(state[1]!.cards, ['Draft @ jobs › busy', 'Asks notes @ jobs › asks'])
    assert.deepEqual(state[2]!.cards.slice(0, 2), ['Old report @ jobs › old', 'More 1 @ jobs › more-1'])
    assert.equal(state[2]!.cards.length, 7)
    // the projects without pages: one folded column, their names inside
    assert.equal(await tab.isVisible('.wb-board[data-board=state] .wb-board-empty li'), false)
    await tab.click('.wb-board[data-board=state] .wb-board-empty summary')
    assert.deepEqual(
      await tab.$$eval('.wb-board[data-board=state] .wb-board-empty li', lis => lis.map(l => l.textContent)),
      ['worktrees › docs-only', 'worktrees › empty-a', 'worktrees › empty-b'],
    )

    // the switch: a column per project, the one changed last first, what waits in its header
    await tab.click('button[data-wb-board=project]')
    assert.equal(await tab.getAttribute('button[data-wb-board=project]', 'aria-pressed'), 'true')
    assert.match(tab.url(), /\?columns=project$/)
    assert.ok((await columns('state')).every(c => !c.visible), 'the columns by state are hidden')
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
        '2 without pages',
      ],
    )
    // the column of a project with only documents: its files open, each a link to it
    assert.deepEqual(
      await tab.$$eval('.wb-board[data-board=project] .wb-board-docs .wb-folded-documents[open] .wb-index a', as =>
        as.map(a => a.textContent),
      ),
      ['Docs only'],
    )
    assert.deepEqual(projects[1]!.cards, ['Plan @ ', 'Asks notes @ '])
    assert.deepEqual(projects[1]!.counts, ['1 open'])
    assert.deepEqual(
      projects.map(c => c.waits),
      projects.map((_, i) => i === 1),
      'only the column with something waiting is marked',
    )
    // the search: what matches every word stays, by page, project or file; empty columns go;
    // a fold with a match opens; the query is in the address; Esc clears it
    await tab.fill('.wb-board-search', 'docs')
    assert.match(tab.url(), /[?&]q=docs/)
    projects = await columns('project')
    assert.deepEqual(
      projects.filter(c => c.visible).map(c => c.title),
      ['worktrees › docs-only'],
      'only the project whose name or files match',
    )
    await tab.fill('.wb-board-search', 'asks plan')
    projects = await columns('project')
    assert.deepEqual(projects.filter(c => c.visible).map(c => c.title), ['jobs › asks'])
    assert.deepEqual(
      await tab.$$eval('.wb-board[data-board=project] .wb-board-card:not([hidden]) .wb-board-title', as => as.map(a => a.textContent)),
      ['Plan'],
    )
    await tab.fill('.wb-board-search', 'empty-b')
    assert.equal(await tab.isVisible('.wb-board[data-board=project] .wb-board-empty li:not([hidden])'), true, 'the fold opened')
    await tab.fill('.wb-board-search', 'nothing like this')
    assert.equal(await tab.isVisible('.wb-board-nomatch'), true)
    await tab.press('.wb-board-search', 'Escape')
    assert.doesNotMatch(tab.url(), /[?&]q=/)
    assert.equal(await tab.isVisible('.wb-board-nomatch'), false)
    projects = await columns('project')
    assert.ok(projects.every(c => c.visible), 'all back')
    assert.equal(await tab.isVisible('.wb-board[data-board=project] .wb-board-empty li'), false, 'the fold closed again')

    // the columns scroll sideways, the page itself does not
    const widths = await tab.$eval('.wb-board[data-board=project]', el => ({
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
    await until('the new page', () => tab.$('.wb-board[data-board=project] .wb-board-card:has-text("Fresh one")'))
    projects = await columns('project')
    assert.equal(projects[0]!.title, 'jobs › old', 'the project changed last comes first')
    assert.ok(projects.every(c => c.visible), 'still by project after the update')
    assert.equal(await tab.getAttribute('button[data-wb-board=project]', 'aria-pressed'), 'true')
    state = await columns('state')
    assert.deepEqual(state[1]!.cards[0], 'Fresh one @ jobs › old')

    // kept: the bare address again shows the columns by project
    await tab.goto(`${base}/`)
    assert.ok((await columns('project')).every(c => c.visible))
    await tab.click('button[data-wb-board=state]')
    assert.equal(new URL(tab.url()).search, '')
    assert.ok((await columns('state')).every(c => c.visible))
    // and the address says it, whatever this browser kept
    await tab.goto(`${base}/?columns=project`)
    assert.ok((await columns('project')).every(c => c.visible))
    assert.deepEqual(errors, [])
  },
)
