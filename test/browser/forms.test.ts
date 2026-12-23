// Named forms in the browser: where each stands, drafts, a submit handed to a wait,
// folding once decided, and live updates.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { START, becomes, browser, project, until } from './project.ts'

const PAGE = `# Test

Intro paragraph.

:::form{name=pick}
**Which?**

- :radio[Apples]{name=fruit}
- :radio[Pears]{name=fruit}

:text[Why]{name=why}
:::
`

test('named forms: waiting, drafts, a submit, decided, live updates', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })

  const state = () =>
    page.evaluate(() => {
      const f = document.querySelector('form[name=pick]')!
      const pill = document.querySelector<HTMLElement>('#wp-bar [data-pill=questions]:not([hidden])')
      return {
        // the page's marks of where it stands (not its version, which the server writes)
        attrs: [...f.attributes].map(a => a.name).filter(n => n.startsWith('data-wp') && n !== 'data-wp-version'),
        summary: !!document.querySelector('.wp-summary'),
        title: document.title,
        pill: pill
          ? `${pill.getAttribute('aria-label')} ${pill.querySelector(':scope > svg') ? '(icon) ' : ''}${pill.querySelector('.wp-bar-pill-count')!.textContent}`
          : null,
      }
    })

  await page.goto(proj.url('q'))
  let s = await until('the form is marked', async () => {
    const x = await state()
    return x.attrs.length ? x : null
  })
  // unanswered, it waits for the reader, whether or not an agent listens
  assert.ok(s.attrs.includes('data-wp-open'), 'open without an answer')
  assert.equal(s.summary, false, 'no line above the page: the bar says what waits')
  s = await until('the title badge', async () => {
    const x = await state()
    return x.title.startsWith('(!1) ') ? x : null
  })
  s = await until('the bar pill', async () => {
    const x = await state()
    return x.pill ? x : null
  })
  // the box with a tick and the number, as the overview's rows show it; named, not "unanswered":
  // that read as unreplied messages
  assert.equal(s.pill, 'open questions: 1 (icon) 1', 'bar pill')

  // a window: framed, and where it stands is a quiet word in its bar, after the title, in the accent
  const look = () => page.$eval('form[name=pick]', f => {
    const bar = f.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-bar')!
    const state = bar.querySelector<HTMLElement>('.wp-form-state')!
    const word = getComputedStyle(state, '::before')
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.color = 'var(--accent)'
    const accent = getComputedStyle(probe).color
    probe.remove()
    const title = bar.querySelector('.wp-window-title')?.getBoundingClientRect()
    const box = state.getBoundingClientRect()
    return {
      frame: getComputedStyle(f).boxShadow.includes('inset') ? 'solid' : getComputedStyle(f).borderLeftStyle,
      word: word.content,
      color: getComputedStyle(state).color === accent,
      after: !title || box.left >= title.right - 1,
    }
  })
  // its colour eases in (a transition): as it ends
  const mark = await until('in the accent', async () => {
    const m = await look()
    return m.color ? m : null
  })
  assert.equal(mark.frame, 'solid', 'framed all round: a window')
  assert.equal(mark.word, '"● open"')
  assert.equal(mark.color, true, 'in the accent')
  assert.ok(mark.after, 'after the title')

  // the header's dot: live, and whether an agent listens
  const dot = () => page.$eval('.wp-live', d => [d.hasAttribute('data-agent'), d.getAttribute('title') ?? ''] as const)
  await until('live, nobody listening', async () => (await dot())[1].startsWith('Live · nobody') || null)
  await becomes(async () => (await dot())[0], false)

  const wait = proj.spawn('listen', '--wait', '--pad', 'q')
  await until(
    'the wait listens',
    async () => (await (await fetch(proj.url('api/wp/listeners?pad=q'))).json()).length === 1 || null,
    START,
  )
  await becomes(
    async () => (await state()).attrs.includes('data-wp-open'),
    true,
    'a wait changes nothing for the reader',
  )
  await until('the dot says an agent listens', async () => {
    const [agent, title] = await dot()
    return (agent && title === 'Live · one listens on this pad') || null
  })
  // a click on the dot lists who listens
  await page.click('.wp-live')
  await page.waitForSelector('.wp-listeners:popover-open')
  await becomes(() => page.$$eval('.wp-listeners li', lis => lis.map(li => li.textContent)), ['unnamed'])
  await page.keyboard.press('Escape')

  // a draft survives a reload
  await page.fill('input[name=why]', 'because')
  await page.reload()
  await until('the draft is back', async () => (await page.inputValue('input[name=why]')) === 'because')

  await page.check('input[value=Pears]')
  await page.click('form[name=pick] button')
  const out = await until('the wait got the submit', () => wait.output())
  const got = JSON.parse(out)
  assert.equal(got.type, 'pick')
  assert.deepEqual(got.data, { fruit: 'Pears', why: 'because' })
  // the wait printed it: received, so no longer the reader's to do, and folded
  s = await until('received and folded', async () => {
    const x = await state()
    return x.attrs.includes('data-wp-folded') && x.attrs.includes('data-wp-received') ? x : null
  })
  await until('says received', () =>
    page.evaluate(() => document.querySelector('.wp-folded-how')?.textContent === 'received' || null),
  )
  // the agent acted on it: handled, the form is decided
  proj.cli('handled', got.id)
  s = await until('decided', async () => {
    const x = await state()
    return x.attrs.includes('data-wp-folded') && x.attrs.includes('data-wp-handled') ? x : null
  })
  assert.ok(!s.title.startsWith('(!'), 'the badge is gone')

  // a live update: the marks stay, the new block is marked new
  const file = `${proj.dir}/.workpad/pads/q.md`
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace('Intro paragraph.', 'Intro paragraph.\n\nA new paragraph.'),
  )
  await until('the new block is marked', () => page.evaluate(() => !!document.querySelector('.wp-new')))
  s = await state()
  assert.ok(s.attrs.includes('data-wp-folded'), 'still folded after a live update')

  // a click on its box unfolds a folded form (not one on its chat bar, which reads the chat in the dock)
  await page.click('form[name=pick]', { position: { x: 20, y: 12 } })
  await until('unfolded', async () => !(await state()).attrs.includes('data-wp-folded'))

  assert.deepEqual(errors, [], 'no console errors')
})

test('event names: a form name with a colon is refused, and its chat is chat:message', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      q: `# Q

:::form{name=pick}
:radio[A]{name=x}
:::

:::form{name=comments:new}
:radio[B]{name=y}
:::
`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cli(
    'append',
    '--pad',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'pick', text: 'about pick' }),
  )

  await page.goto(proj.url('q'))
  await until('the thread shows it', () =>
    page.evaluate(() => (document.querySelector('form[name=pick] .wp-chat')?.textContent ?? '').includes('about pick')),
  )
  await becomes(
    async () => /form name "comments:new" has a colon/.test((await page.textContent('.wp-error')) ?? ''),
    true,
  )
  // the page asks only the one question
  assert.match(proj.cli('status', '--pad', 'q'), /nobody listens for pick\n/)
  assert.deepEqual(errors, [], 'no console errors')
})

test(
  'a chat block: the reader writes, the agent answers, and a wait hands the message out',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { q: '# Q\n\n:::chat{name=notes}\nAnything that is not a decision.\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('q'))
    await page.waitForSelector('[data-chat=notes] .wp-chat textarea')
    await becomes(
      async () => /Anything that is not a decision/.test((await page.textContent('[data-chat=notes]')) ?? ''),
      true,
    )
    await becomes(() => page.getAttribute('[data-chat=notes] textarea', 'placeholder'), 'Write a message')

    const wait = proj.spawn('listen', '--wait', '--pad', 'q')
    await page.fill('[data-chat=notes] textarea', 'a thought')
    await page.keyboard.press('Enter')
    const got = JSON.parse(await until('the wait got the message', () => wait.output(), START))
    assert.equal(got.type, 'chat:message')
    assert.deepEqual(got.data, { chat: 'notes', text: 'a thought' })

    proj.cli(
      'append',
      '--pad',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'notes', text: 'noted' }),
    )
    await until('the answer, as the agent', () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[data-chat=notes] .wp-chat-message[data-from=agent]')].some(m =>
          m.textContent!.includes('noted'),
        ),
      ),
    )
    // a message is markdown
    proj.cli(
      'append',
      '--pad',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'notes', text: 'a **bold** answer with `code`' }),
    )
    await page.waitForSelector('[data-chat=notes] .wp-chat-bubble[data-md] strong')
    await becomes(() => page.textContent('[data-chat=notes] .wp-chat-bubble[data-md] code'), 'code')

    // the agent's message is for the reader: in view, it is read, in the log
    const noted = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'noted')!
    await until(
      'the message is read',
      () => proj.events().some(e => e.type === 'workpad:flag' && e.data.ids.includes(noted.id)) || null,
    )
    // a chat block asks nothing: the page has no open question
    assert.match(proj.cli('status', '--pad', 'q'), /nothing open/)
    assert.deepEqual(errors, [], 'no console errors')
  },
)

test('a message taller than the window is read once it fills the window', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\n:::chat{name=notes}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('q'))
  await page.waitForSelector('[data-chat=notes] .wp-chat textarea')
  const code = Array.from({ length: 40 }, (_, i) => `const line${i} = ${i}`).join('\n')
  const text = ['A long answer.', ...Array.from({ length: 3 }, () => '```ts\n' + code + '\n```')].join('\n\n')
  proj.cli('append', '--pad', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'notes', text }))
  const message = page.locator('[data-chat=notes] [data-wp-message]')
  await message.waitFor()
  await page.waitForSelector('[data-chat=notes] [data-wp-message] pre')
  const box = (await message.boundingBox())!
  const height = page.viewportSize()!.height
  assert.ok(box.height > height * 1.5, `taller than the window (${box.height} against ${height})`)

  // scrolled through, a screen at a time
  await message.evaluate(el => el.scrollIntoView({ block: 'start' }))
  const sent = proj.events().find(e => e.type === 'chat:message' && e.data.text === text)!
  for (let y = 0; y < box.height; y += height / 2) {
    await page.mouse.wheel(0, height / 2)
    await page.waitForTimeout(100)
  }
  await until(
    'the message is read',
    () => proj.events().some(e => e.type === 'workpad:flag' && e.data.ids.includes(sent.id)) || null,
  )
  assert.deepEqual(errors, [], 'no console errors')
})

test(
  'the header lists what waits on other pages, and its link goes to the first waiting form',
  { timeout: 60000 },
  async t => {
    const filler = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join('\n\n')
    const proj = await project({
      pages: {
        here: '# Here\n\n:::form{name=mine}\n:text[Note]{name=note}\n:::\n',
        there: `# Over there\n\n${filler}\n\n:::form{name=first}\n:text[A]{name=a}\n:::\n\n${filler}\n\n:::form{name=second}\n:text[B]{name=b}\n:::\n`,
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })

    const menu = page.locator('.wp-nav .wp-elsewhere')
    await page.goto(proj.url('here'))
    await page.waitForSelector('form[name=mine][data-wp-open]')
    // the other page's questions wait for the reader, whether or not an agent listens
    await menu.waitFor({ state: 'visible' })
    await becomes(() => page.textContent('.wp-elsewhere-toggle'), '2')
    await becomes(
      () => page.getAttribute('.wp-elsewhere-toggle', 'aria-label'),
      'Awaiting you: 2 questions and messages on another pad',
    )
    await becomes(() => page.locator('.wp-elsewhere-list').isHidden(), true, 'closed until clicked')
    await page.click('.wp-elsewhere-toggle')
    // each page by its title, what waits on it as the overview's pills: a count per kind, each a link
    // to the first of its kind on that page
    await becomes(() => page.$$eval('.wp-elsewhere-item > a:not(.wp-count-pill)', as => as.map(a => a.textContent)), [
      'Over there',
    ])
    const pills = await page.$$eval('.wp-elsewhere-item > .wp-count-pill', as =>
      as.map(a => [a.textContent, new URL((a as HTMLAnchorElement).href).hash]),
    )
    assert.equal(
      pills.reduce((n, [count]) => n + Number(count), 0),
      2,
    )
    for (const [, hash] of pills) assert.match(hash!, /^#form:(first|second)$/)

    // the overview: the same inbox, after the page's title, and no word on who listens elsewhere
    const overview = await b.newPage()
    await overview.goto(proj.url(''))
    // every page with something for the reader, this one too: the overview is no page of its own
    // a board of its pages: both wait for the reader, the one with more first; a pill to its first question
    await becomes(
      () => overview.$$eval('.wp-board[data-board=state] .wp-board-waiting .wp-board-card .wp-count-pill', as =>
        as.map(a => [a.textContent, a.getAttribute('href')]),
      ),
      [
        ['2', '/there#form:first'],
        ['1', '/here#form:mine'],
      ],
    )
    await becomes(async () => (await overview.textContent('.wp-board'))!.includes('agent waiting'), false)
    await overview.close()

    // its page has no menu for itself: what waits there is in its bar
    await becomes(
      async () => new URL((await page.getAttribute('.wp-elsewhere-list a', 'href'))!, page.url()).hash,
      '#form:first',
      'the link is the form’s own anchor',
    )
    await page.click('.wp-elsewhere-list a')
    await page.waitForURL(u => u.pathname === '/there')
    assert.equal(new URL(page.url()).hash, '#form:first', 'the address is it from the click on')
    const first = page.locator('form[name=first]')
    await until('scrolled to the first waiting form', async () => {
      const box = await first.boundingBox()
      return box && box.y > 0 && box.y < (page.viewportSize()?.height ?? 720) ? true : null
    })
    assert.equal(new URL(page.url()).hash, '#form:first', 'the address is still the form’s anchor')
    // here, the other page is the first one, with its question
    await menu.waitFor({ state: 'visible' })
    await becomes(() => page.textContent('.wp-elsewhere-toggle'), '1')
    assert.deepEqual(errors, [])
  },
)

test(
  'an answer no agent is listening for says so beside it; one an agent waits for does not',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { q: '# Q\n\n:::form{name=ask}\n:text[Why]{name=why}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const line = () =>
      page.evaluate(() => document.querySelector('form[name=ask] .wp-form-status')?.textContent ?? null)

    await page.goto(proj.url('q'))
    await page.waitForSelector('form[name=ask][data-wp-open]')
    await page.fill('input[name=why]', 'nobody hears this')
    await page.click('form[name=ask] button')
    await until(
      'says nobody follows',
      async () => (await line()) === 'not received: no one follows this pad — it waits until an agent listens' || null,
    )

    // a listen first hands out the answer nobody received yet; the next one waits for a new one
    const first = proj.spawn('listen', '--wait', '--pad', 'q', '--type', 'ask')
    const old = JSON.parse(await until('the first wait got the old answer', () => first.output(), START))
    assert.equal(old.data.why, 'nobody hears this')
    // acted on, and the first wait gone: the next one asks for a new answer
    proj.cli('handled', old.id)
    await until('the first wait ended', () => (first.exitCode != null ? true : null))
    // the page has the first wait gone (handled, no one asking): an answer typed while it still
    // showed the question open for it would land in a decided form, whose button is Change
    await page.waitForSelector('form[name=ask][data-wp-handled]')
    const wait = proj.spawn('listen', '--wait', '--pad', 'q', '--type', 'ask')
    // asked again by name, the decided question is open again
    await page.waitForSelector('form[name=ask][data-wp-open]')
    await page.fill('input[name=why]', 'heard')
    await page.click('form[name=ask] button')
    await until('the wait got it', () => wait.output(), START)
    await until('received', async () => (await page.$('form[name=ask][data-wp-received]')) || null)
    await becomes(async () => await line() !== 'not received: no one follows this pad — it waits until an agent listens', true)
    assert.deepEqual(errors, [])
  },
)

test('a timeline step holding an unanswered question fills its dot', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: {
      t: `# T

:::::timeline
::::item[Asked]
:::form{name=ask}
**Go on?**

- :radio[Yes]{name=go}
:::
::::

::::item[Later]
Nothing to answer.
::::
:::::
`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('t'))
  await page.waitForSelector('form[name=ask][data-wp-open]')
  const dots = () =>
    page.$$eval('.wp-tl-step', steps =>
      steps.map(step => {
        const host = step.querySelector<HTMLElement>(':scope > .wp-tl-title') ?? step
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.color = 'var(--accent)'
        const accent = getComputedStyle(probe).color
        probe.remove()
        return getComputedStyle(host, '::before').backgroundColor === accent
      }),
    )
  assert.deepEqual(await dots(), [true, false], 'the step with the question, filled; the other not')
  // the form in it says so too
  await becomes(
    () => page.$eval('form[name=ask] .wp-form-state', el => getComputedStyle(el, '::before').content),
    '"● open"',
  )
  // answered: the dot is plain again
  await page.check('input[value=Yes]')
  await page.click('form[name=ask] button')
  await until('plain again', async () => (await dots()).every(d => !d) || null)
  assert.deepEqual(errors, [])
})
