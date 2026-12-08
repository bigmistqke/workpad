// A task list's chat: an ordinary chat of the page, `task-<id>`, under the steps of the window its
// card docks. Never in the corner card. A message sent in it is a `chat:message` of that chat on the
// page; the agent's unread messages are counted as a chat's.
// With TASK_SHOTS set to a folder, screenshots land there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from 'playwright'
import { browser, folded, project, still, until } from './project.ts'

const SHOTS = process.env.TASK_SHOTS
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of what the page says besides.`).join('\n\n')

const PAGE = `# Goldens

Nothing of it in the text.

${filler}
`

const PLAN = `# Faster tests

:::timeline
- [ ] Baseline
- [ ] Setup in-process
- [ ] Parallel files
- [ ] Measure again
:::
`

const CHAT = 'task-faster'

async function withTasklist(t: { after: (fn: () => Promise<void>) => void }, text = PAGE) {
  const proj = await project({ pages: { goldens: text } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.md')
  fs.writeFileSync(plan, PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  proj.cli('task', 'log', 'goldens', 'faster', 'starting')
  await page.setViewportSize({ width: 1000, height: 800 })
  return { proj, page, errors }
}

/** Where the window's chat is: in it, after its steps (its body), and how far below them. */
const chatUnderSteps = (win: Locator) =>
  win.evaluate(el => {
    const body = el.querySelector(':scope > .wp-window-body')
    const chat = el.querySelector<HTMLElement>(`.wp-chat-window[data-chat="task-faster"]`)
    if (!body || !chat) return null
    const after = !!(body.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING) && !body.contains(chat)
    const b = body.getBoundingClientRect()
    const c = chat.getBoundingClientRect()
    return { after, below: c.top >= b.bottom - 1, visible: c.height > 0 && c.top < innerHeight && c.bottom > 0 }
  })

/**
 * How the chat's band and the progress line sit in the window, in px: how far the band is from the
 * window's inner edges (inside its border) left, right and below, and how far the line is under the
 * bar. All 0: the band across the window and down to its edge, as a form's chat at a form's foot; the
 * line directly under the bar.
 */
const fit = (win: Locator) =>
  win.evaluate(el => {
    const band = el.querySelector<HTMLElement>(':scope > .wp-task-chat .wp-chat-window')
    const bar = el.querySelector(':scope > .wp-window-bar')
    const line = el.querySelector(':scope > .wp-toast-bar')
    if (!band || !bar || !line) return null
    const w = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    const inner = {
      left: w.left + parseFloat(style.borderLeftWidth),
      right: w.right - parseFloat(style.borderRightWidth),
      bottom: w.bottom - parseFloat(style.borderBottomWidth),
    }
    const b = band.getBoundingClientRect()
    const round = (n: number) => Math.round(n * 2) / 2 || 0
    return {
      left: round(b.left - inner.left),
      right: round(inner.right - b.right),
      below: round(inner.bottom - b.bottom),
      line: round(line.getBoundingClientRect().top - bar.getBoundingClientRect().bottom),
    }
  })
const FLUSH = { left: 0, right: 0, below: 0, line: 0 }

/** Unfold the chat from its bar, and wait until it is. */
async function unfold(chat: Locator) {
  await until('drawn folded or not', async () => ((await chat.locator(':scope > .wp-window-bar').count()) ? true : null))
  if (!(await folded(chat))) return
  await chat.locator(':scope > .wp-window-bar .wp-window-name').click()
  await until('unfolded', async () => !(await folded(chat)) || null)
}

test("tasklist chat: docked, it starts folded to its bar, the unread count on it; unfolded, read and kept so until the next docking", { timeout: 60000 }, async t => {
  const { proj, page, errors } = await withTasklist(t)
  proj.cli('append', '--page', 'goldens', '--type', 'chat:message', '--data', JSON.stringify({ chat: CHAT, text: 'Will do.' }))
  const id = proj.events().find(e => e.type === 'chat:message' && e.data?.text === 'Will do.')!.id
  const read = () => proj.events().some(e => e.type === 'workpad:flag' && (e.data.ids as string[]).includes(id))
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.waitFor()
  await card.click()
  const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  await docked.waitFor({ state: 'visible' })
  const chat = docked.locator(`.wp-chat-window[data-chat="${CHAT}"]`)
  await chat.waitFor()
  // folded to its bar, which counts the message; not read
  await until('its badge', async () => (await chat.locator('.wp-unread-badge').textContent().catch(() => null)) === '1' || null)
  assert.equal(await folded(chat), true, 'docked, it starts folded')
  await still()
  assert.equal(read(), false, 'folded: unread')
  await shot(page, 'tasklist-chat-docked-folded')

  // unfolded from its bar: the message shows, read
  await unfold(chat)
  await until('read', () => read() || null)
  await until('no badge', async () => (await chat.locator('.wp-unread-badge').count()) === 0 || null)
  // the reader's unfold holds while it stays docked: a move of the task list leaves it
  proj.cli('task', 'log', 'goldens', 'faster', 'still going')
  await still()
  assert.equal(await folded(chat), false, 'unfolded as the reader left it')

  // docked again: folded again
  await card.click()
  await until('undocked', async () => ((await page.locator('[id="task-window:faster"]').count()) === 0 ? true : null))
  await card.click()
  await docked.waitFor({ state: 'visible' })
  await chat.waitFor()
  await still()
  assert.equal(await folded(chat), true, 'docked again, folded again')
  assert.equal(await page.locator('.wp-chats-gone').count(), 0)
  assert.deepEqual(errors, [])
})

test("tasklist chat: never in the corner card; the window the card docks has it under its steps, and a message sent there is the page's chat:message", { timeout: 60000 }, async t => {
  const { proj, page, errors } = await withTasklist(t)
  await page.goto(proj.url('goldens'))
  const card = page.locator('.wp-toasts [data-toast=task-faster]')
  await card.waitFor()
  await still()
  assert.equal(await card.locator('.wp-chat-window, .wp-chat').count(), 0, 'no chat in the card')
  await shot(page, 'tasklist-chat-card')
  await card.click()
  const docked = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  await docked.waitFor({ state: 'visible' })
  // the chat under its steps, a chat like any, named after the task list
  assert.deepEqual(await until("the chat under the card's window's steps", () => chatUnderSteps(docked)), {
    after: true,
    below: true,
    visible: true,
  })
  const chat = docked.locator(`.wp-chat-window[data-chat="${CHAT}"]`)
  await unfold(chat)
  assert.equal(await chat.getAttribute('data-title'), 'Faster tests', "titled by the task list's title")
  assert.equal(await chat.getAttribute('data-wp-dockable'), '', 'dockable, as any chat')
  assert.equal(await page.locator(`[id="chat:${CHAT}"]`).count(), 1, `#chat:${CHAT} reaches it`)
  await still()
  await shot(page, 'tasklist-chat-card-docked')
  assert.deepEqual(await until('drawn', () => fit(docked)), FLUSH, "the card's window")
  assert.equal(await card.locator('.wp-chat-window, .wp-chat').count(), 0, 'still none in the card')

  // a message sent there is the page's chat:message of the task list's chat, shown in it
  const box = chat.locator('.wp-chat-input textarea')
  await box.fill('From the card window.')
  await box.press('Enter')
  const sent = await until('the message in the log', () =>
    proj.events().find(e => e.type === 'chat:message' && e.data?.text === 'From the card window.') ?? null,
  )
  assert.equal(sent.page, 'goldens')
  assert.equal(sent.data.chat, CHAT)
  // the task list's chat was born with its plan: the task plugin's, never gone from the page
  const born = proj.events().filter(e => e.type === 'chat:new' && e.data?.chat === CHAT)
  assert.deepEqual(born.map(e => [e.page, e.data.source]), [['goldens', 'task']])
  await until('shown in the chat', async () => (await chat.locator('.wp-chat-message').count()) === 1 || null)
  assert.equal(await page.locator('.wp-chats-gone').count(), 0, 'not listed as a chat gone from the page')
  assert.deepEqual(errors, [])
})

// The task list's chat has a size of its own: unfolded, the glimpse's height (base.css
// --wp-chat-glimpse) whatever it holds, its messages scrolling in it; folded, its bar. Its maximize
// button makes it the whole page, as a maximized window is. It has no dock button (↘); another chat
// keeps its. In the docked task list, the steps scroll above it and it stays whole at the bottom.
const LONG_PLAN = `# Faster tests

:::timeline
${Array.from({ length: 12 }, (_, i) => `- [ ] Step ${i + 1} of the work`).join('\n')}
:::
`

/** The glimpse's height in px, as the page resolves it. */
const glimpse = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.height = 'var(--wp-chat-glimpse)'
    document.body.append(probe)
    const h = probe.getBoundingClientRect().height
    probe.remove()
    return h
  })

/** The chat's box in its task list's window: its height, its bar's, how far its bottom is inside the window's, whether the steps scroll. */
const chatBox = (win: Locator) =>
  win.evaluate(el => {
    const chat = el.querySelector<HTMLElement>(':scope > .wp-task-chat .wp-chat-window')!
    const bar = chat.querySelector<HTMLElement>(':scope > .wp-window-bar')!
    const body = el.querySelector<HTMLElement>(':scope > .wp-window-body')!
    const c = chat.getBoundingClientRect()
    const w = el.getBoundingClientRect()
    return {
      height: c.height,
      bar: bar.getBoundingClientRect().height,
      inside: w.bottom - c.bottom,
      stepsScroll: body.scrollHeight > body.clientHeight + 1,
    }
  })

const near = (a: number, b: number) => Math.abs(a - b) <= 1

/**
 * Where the maximized chat is: its left, width and top under the header, its bar's top in it, how far its bottom is above
 * the view's, and whether it is what shows near the top, in the middle and at the bottom right (where
 * a docked window is).
 */
const placed = (chat: Locator) =>
  chat.evaluate(el => {
    const r = el.getBoundingClientRect()
    const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
    const points = [
      [innerWidth / 2, nav + 60],
      [innerWidth / 2, innerHeight / 2],
      [innerWidth - 120, innerHeight - 160],
    ]
    const over = points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return !!hit && el.contains(hit)
    })
    const bar = el.querySelector(':scope > .wp-window-bar')!.getBoundingClientRect()
    return { left: r.left, width: r.width, top: r.top - nav, bar: bar.top - r.top, above: innerHeight - r.bottom, over, vw: innerWidth }
  })
/** Whether `placed` says the whole page: edge to edge, from the header (its bar at its top) down to near the view's bottom (above the page's bar). */
const wholePage = (p: Awaited<ReturnType<typeof placed>>) =>
  near(p.left, 0) && near(p.width, p.vw) && near(p.top, 0) && near(p.bar, 0) && p.above >= 0 && p.above < 100 && p.over


/** A page with a task list (a long plan, half of it ticked) docked by its card, its chat with a dozen messages, and another chat on the page. */
async function withLongTasklist(t: { after: (fn: () => Promise<void>) => void }) {
  const proj = await project({ pages: { goldens: `# Goldens\n\n:::chat{name=other}\n:::\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser({ colorScheme: 'dark' })
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const plan = path.join(proj.dir, 'plan.md')
  fs.writeFileSync(plan, LONG_PLAN)
  proj.cli('task', 'new', 'goldens', 'faster', '--file', plan)
  for (let i = 1; i <= 6; i++) {
    const reflection = path.join(proj.dir, `reflection-${i}.md`)
    fs.writeFileSync(reflection, `**Happened:** step ${i} went.\n**Next:** step ${i + 1}.\n`)
    proj.cli('task', 'tick', 'goldens', 'faster', `Step ${i} of the work`, '--reflection', reflection)
  }
  for (let i = 1; i <= 12; i++)
    proj.cli('append', '--page', 'goldens', '--type', 'chat:message', '--data', JSON.stringify({ chat: CHAT, text: `Line ${i} from the agent, long enough to take a row of its own.` }))
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('goldens'))
  await page.locator('.wp-toasts [data-toast=task-faster]').click()
  const win = page.locator('[id="task-window:faster"][data-wp-docked]:popover-open')
  await win.waitFor({ state: 'visible' })
  const chat = win.locator(`.wp-chat-window[data-chat="${CHAT}"]`)
  await chat.waitFor()
  await unfold(chat)
  await until('its messages', async () => (await chat.locator('.wp-chat-message').count()) === 12 || null)
  await still()
  const tall = await glimpse(page)
  assert.ok(tall > 100, `the glimpse resolves (${tall})`)
  return { proj, page, errors, win, chat, tall }
}

test("tasklist chat size: unfolded, the glimpse's height, its messages scrolling in it; folded, its bar", { timeout: 90000 }, async t => {
  const { page, errors, win, chat, tall } = await withLongTasklist(t)
  const docked = await chatBox(win)
  assert.ok(near(docked.height, tall), `docked, the glimpse's height: ${docked.height} vs ${tall}`)
  // the wheel over its messages scrolls them, not the page
  const list = chat.locator('.wp-chat-messages')
  await list.evaluate(l => (l.scrollTop = 0))
  await still()
  const pageY = await page.evaluate(() => scrollY)
  const lb = (await list.boundingBox())!
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
  await page.mouse.wheel(0, 200)
  await until('its messages scrolled by the wheel', async () => (await list.evaluate(l => l.scrollTop)) > 0 || null)
  assert.equal(await page.evaluate(() => scrollY), pageY, 'the page stays where it is')
  await page.mouse.move(5, 5)
  await still()
  await shot(page, 'tasklist-chat-size-unfolded')
  // folded: its bar alone
  await chat.locator(':scope > .wp-window-bar .wp-window-name').click()
  await until('folded', async () => (await folded(chat)) || null)
  const fold = await chatBox(win)
  assert.ok(fold.height <= fold.bar + 2, `folded, its bar alone: ${fold.height} vs ${fold.bar}`)
  assert.deepEqual(errors, [])
})

test('tasklist chat size: no dock button on it; another chat keeps its', { timeout: 90000 }, async t => {
  const { page, errors, chat } = await withLongTasklist(t)
  assert.equal(await chat.locator(':scope > .wp-window-bar [data-wp-dock]').isVisible(), false, 'no ↘ on the task list chat')
  const other = page.locator('.wp-chat-window[data-chat="other"]')
  await other.scrollIntoViewIfNeeded()
  assert.equal(await other.locator(':scope > .wp-window-bar [data-wp-dock]').isVisible(), true, 'another chat keeps its ↘')
  assert.deepEqual(errors, [])
})

test('tasklist chat size: in the docked task list the steps scroll above it, and it is whole at the bottom', { timeout: 90000 }, async t => {
  const { page, errors, win, tall } = await withLongTasklist(t)
  const d = await chatBox(win)
  assert.ok(near(d.height, tall), `docked, the chat the glimpse's height: ${d.height} vs ${tall}`)
  assert.ok(d.inside >= -1 && d.inside < 3, `docked, the chat whole at the window's bottom (${d.inside})`)
  assert.ok(d.stepsScroll, 'docked, the steps scroll above it')
  await shot(page, 'tasklist-chat-size-docked')

  assert.deepEqual(errors, [])
})

test('tasklist chat size: its maximize button makes it the whole page from the docked task list', { timeout: 90000 }, async t => {
  const { page, errors, chat } = await withLongTasklist(t)
  const maximize = chat.locator(':scope > .wp-window-bar [data-wp-chat-maximize]')
  await maximize.click()
  await until('maximized from the dock', async () => (await chat.getAttribute('data-wp-chat-maximized')) !== null || null)
  await still()
  const fromDock = await placed(chat)
  assert.ok(
    wholePage(fromDock),
    `from the dock, the whole page: ${JSON.stringify(fromDock)}`,
  )
  await page.mouse.move(5, 5)
  await still()
  await shot(page, 'tasklist-chat-size-maximized')
  assert.deepEqual(errors, [])
})
