// Named forms in the browser: where each stands, drafts, a submit handed to a wait,
// folding once decided, and live updates.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { browser, project, until } from './project.ts'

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
      const button = document.querySelector<HTMLElement>('#wp-corner [data-toast=waiting]')
      return {
        attrs: [...f.attributes].map(a => a.name).filter(n => n.startsWith('data-wp')),
        summary: !!document.querySelector('.wp-summary'),
        title: document.title,
        button:
          button && !button.hidden
            ? `${button.querySelector('.wp-toast-text')!.textContent} ${button.querySelector('.wp-toast-meta')?.textContent}`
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
  assert.equal(s.summary, false, 'no line above the page: the corner says what waits')
  s = await until('the title badge', async () => {
    const x = await state()
    return x.title.startsWith('(!1) ') ? x : null
  })
  assert.equal(s.button, 'unanswered – of 1', 'corner pill')

  // no frame around it: it says so in a quiet word at the right of its first line, in the accent
  const mark = await page.$eval('form[name=pick]', f => {
    const first = f.firstElementChild as HTMLElement
    const word = getComputedStyle(first, '::before')
    const text = document.createRange()
    text.selectNodeContents(first)
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.color = 'var(--accent)'
    const accent = getComputedStyle(probe).color
    probe.remove()
    const box = first.getBoundingClientRect()
    return {
      ring: getComputedStyle(f, '::before').content,
      rules: getComputedStyle(f).borderTopStyle,
      word: word.content,
      color: word.color === accent,
      right: word.float,
      width: parseFloat(word.width),
      // the question's text stays left of the word, on the same line
      clear: text.getBoundingClientRect().right <= box.right - parseFloat(word.width) + 1,
      line: Math.round(text.getClientRects()[0].top - box.top),
    }
  })
  assert.equal(mark.ring, 'none', 'no ring around the form')
  assert.equal(mark.rules, 'solid', 'its rules above and below, as any form')
  assert.equal(mark.word, '"● unanswered"')
  assert.equal(mark.color, true, 'in the accent')
  assert.equal(mark.right, 'right')
  assert.ok(mark.width > 40 && mark.clear, `beside the question, at the right (${JSON.stringify(mark)})`)

  // the header's dot: live, and whether an agent listens
  const dot = () => page.$eval('.wp-live', d => [d.hasAttribute('data-agent'), d.getAttribute('title') ?? ''] as const)
  await until('live, nobody listening', async () => (await dot())[1].startsWith('Live · nobody') || null)
  assert.equal((await dot())[0], false)

  const wait = proj.spawn('listen', '--wait', '--page', 'q')
  await until(
    'the wait listens',
    async () => (await (await fetch(proj.url('api/listeners?page=q'))).json()).length === 1 || null,
  )
  assert.ok((await state()).attrs.includes('data-wp-open'), 'a wait changes nothing for the reader')
  await until('the dot says an agent listens', async () => {
    const [agent, title] = await dot()
    return (agent && title === 'Live · one listens on this page') || null
  })
  // a click on the dot lists who listens
  await page.click('.wp-live')
  await page.waitForSelector('.wp-listeners:popover-open')
  assert.deepEqual(await page.$$eval('.wp-listeners li', lis => lis.map(li => li.textContent)), ['unnamed'])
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
    page.evaluate(() => document.querySelector('.wp-folded-change')?.textContent === 'received · change' || null),
  )
  // the agent acted on it: handled, the form is decided
  proj.cli('handled', got.id)
  s = await until('decided', async () => {
    const x = await state()
    return x.attrs.includes('data-wp-folded') && x.attrs.includes('data-wp-handled') ? x : null
  })
  assert.ok(!s.title.startsWith('(!'), 'the badge is gone')

  // a live update: the marks stay, the new block is marked new
  const file = `${proj.dir}/.workpad/pages/q.md`
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace('Intro paragraph.', 'Intro paragraph.\n\nA new paragraph.'),
  )
  await until('the new block is marked', () => page.evaluate(() => !!document.querySelector('.wp-new')))
  s = await state()
  assert.ok(s.attrs.includes('data-wp-folded'), 'still folded after a live update')

  // a click on its answer line reopens a folded form (not one in its chat, which sits under it)
  await page.click('form[name=pick]', { position: { x: 20, y: 12 } })
  await until('reopened', async () => !(await state()).attrs.includes('data-wp-folded'))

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
    '--page',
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
  assert.match((await page.textContent('.wp-error')) ?? '', /form name "comments:new" has a colon/)
  // the page asks only the one question
  assert.match(proj.cli('status', '--page', 'q'), /nobody listens for pick\n/)
  assert.deepEqual(errors, [], 'no console errors')
})

test('a chat whose form is gone shows after the page, until the form is back', { timeout: 60000 }, async t => {
  const FORM = ':::form{name=pick}\n:radio[A]{name=x}\n:::\n'
  const proj = await project({ pages: { q: `# Q\n\n${FORM}` } })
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
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'pick', text: 'about pick' }),
  )
  await page.goto(proj.url('q'))
  await until('the thread under its form', () =>
    page.evaluate(() => document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('about pick')),
  )
  assert.ok(await page.$eval('.wp-orphans', el => (el as HTMLElement).hidden), 'nothing orphaned yet')

  // the writer removes the form: its thread moves to the end of the page
  proj.page('q', '# Q\n\nThe question is gone.\n')
  await until('the thread after the page', () =>
    page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('.wp-orphans')!
      return !box.hidden && box.querySelector('[data-chat=pick]')?.textContent?.includes('about pick')
    }),
  )
  // folded, saying how many and which
  assert.deepEqual(
    await page.$eval('.wp-orphans details', d => [
      (d as HTMLDetailsElement).open,
      d.querySelector('summary')!.textContent!.trim(),
    ]),
    [false, '1 chat no longer on this page: pick (1)'],
  )
  // and the agent can still answer in it
  proj.cli(
    'append',
    '--page',
    'q',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'pick', text: 'still here' }),
  )
  await until('the answer shows', () =>
    page.evaluate(() => document.querySelector('.wp-orphans')!.textContent!.includes('still here')),
  )
  // a record, not something to read: what the agent wrote there is not unread, and no toast counts it
  assert.ok(await page.locator('[data-toast=unread]').isHidden(), 'no toast for it')
  assert.doesNotMatch(await page.title(), /\(!/, 'no badge in the tab title')

  // the form comes back: so does its thread, and the list is gone
  proj.page('q', `# Q\n\n${FORM}`)
  await until('back under its form', () =>
    page.evaluate(
      () =>
        document.querySelector<HTMLElement>('.wp-orphans')!.hidden &&
        !!document.querySelector('form[name=pick] .wp-chat')?.textContent?.includes('still here'),
    ),
  )
  assert.deepEqual(errors, [], 'no console errors')
})

test('the list of chats no longer on the page sits right under the content', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\nThe question is gone.\n' } })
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
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'pick', text: 'about pick' }),
  )
  await page.goto(proj.url('q'))
  await until('the list', () => page.$('.wp-orphans:not([hidden])'))
  const got = await page.evaluate(() => {
    const main = document.getElementById('wp-main')!
    const box = document.querySelector<HTMLElement>('.wp-orphans')!
    // the comments plugin's own list after the page, hidden, comes between the two
    const between = main.nextElementSibling as HTMLElement
    return {
      between: [between.className, between.hidden],
      gap:
        box.querySelector('summary')!.getBoundingClientRect().top -
        main.lastElementChild!.getBoundingClientRect().bottom,
    }
  })
  assert.deepEqual(got.between, ['wp-orphan-comments', true])
  // the page's bottom space goes below the list, not between them
  assert.ok(got.gap > 0 && got.gap < 100, `the list right under the content (${got.gap}px)`)
  assert.deepEqual(errors, [])
})

test('the list of chats no longer on the page names them in one line', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: '# Q\n\nThe questions are gone.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const say = (chat: string, text: string) =>
    proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))
  say('run-section-with-a-long-name', 'one')
  say('run-section-with-a-long-name', 'two')
  say('picker-row', 'one')
  await page.setViewportSize({ width: 600, height: 800 })
  await page.goto(proj.url('q'))
  const summary = page.locator('.wp-orphans summary')
  await until('the list', () => page.$('.wp-orphans:not([hidden])'))
  assert.equal(
    (await summary.textContent())!.trim(),
    '2 chats no longer on this page: run-section-with-a-long-name (2), picker-row (1)',
  )
  // many: the first few by name, the rest counted
  for (const chat of ['c', 'd', 'e']) say(chat, 'one')
  await until('five', () => summary.evaluate(s => s.textContent!.includes('5 chats')))
  assert.equal(
    (await summary.textContent())!.trim(),
    '5 chats no longer on this page: run-section-with-a-long-name (2), picker-row (1), c (1) and 2 more',
  )
  assert.equal(
    await summary.getAttribute('title'),
    '5 chats no longer on this page: run-section-with-a-long-name (2), picker-row (1), c (1), d (1), e (1)',
  )
  // one line, cut short where it doesn't fit
  const lines = await summary.evaluate(s => {
    const title = s.querySelector('.wp-orphans-title')!
    return [
      title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight),
      title.scrollWidth > title.clientWidth,
    ]
  })
  assert.deepEqual([Math.round(lines[0] as number), lines[1]], [1, true])
  assert.deepEqual(errors, [])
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
    assert.match((await page.textContent('[data-chat=notes]')) ?? '', /Anything that is not a decision/)
    assert.equal(await page.getAttribute('[data-chat=notes] textarea', 'placeholder'), 'Write a message')

    const wait = proj.spawn('listen', '--wait', '--page', 'q')
    await page.fill('[data-chat=notes] textarea', 'a thought')
    await page.keyboard.press('Enter')
    const got = JSON.parse(await until('the wait got the message', () => wait.output()))
    assert.equal(got.type, 'chat:message')
    assert.deepEqual(got.data, { chat: 'notes', text: 'a thought' })

    proj.cli(
      'append',
      '--page',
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
      '--page',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'notes', text: 'a **bold** answer with `code`' }),
    )
    await page.waitForSelector('[data-chat=notes] .wp-chat-bubble[data-md] strong')
    assert.equal(await page.textContent('[data-chat=notes] .wp-chat-bubble[data-md] code'), 'code')

    // the agent's message is for the reader: in view, it is read, in the log
    const noted = proj.events().find(e => e.type === 'chat:message' && e.data.text === 'noted')!
    await until(
      'the message is read',
      () => proj.events().some(e => e.type === 'workpad:read' && e.data.ids.includes(noted.id)) || null,
    )
    // a chat block asks nothing: the page has no open question
    assert.match(proj.cli('status', '--page', 'q'), /nothing open/)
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
  proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'notes', text }))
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
    () => proj.events().some(e => e.type === 'workpad:read' && e.data.ids.includes(sent.id)) || null,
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
    assert.equal(await page.textContent('.wp-elsewhere-toggle'), '2')
    assert.equal(
      await page.getAttribute('.wp-elsewhere-toggle', 'aria-label'),
      'Awaiting you: 2 questions and messages on another page',
    )
    assert.ok(await page.locator('.wp-elsewhere-list').isHidden(), 'closed until clicked')
    await page.click('.wp-elsewhere-toggle')
    assert.deepEqual(await page.$$eval('.wp-elsewhere-list a', as => as.map(a => a.textContent)), ['Over there (2)'])

    // the overview: the same inbox, after the page's title, and no word on who listens elsewhere
    const overview = await b.newPage()
    await overview.goto(proj.url(''))
    // every page with something for the reader, this one too: the overview is no page of its own
    // a board of its pages: both wait for the reader, the one with more first
    assert.deepEqual(
      await overview.$$eval('.wp-board[data-board=state] .wp-board-waiting .wp-count-open', as =>
        as.map(a => [a.textContent, a.getAttribute('href')]),
      ),
      [
        ['2 open', '/there#wp-waiting'],
        ['1 open', '/here#wp-waiting'],
      ],
    )
    assert.ok(!(await overview.textContent('.wp-board'))!.includes('agent waiting'))
    await overview.close()

    // its page has no menu for itself: what waits there is in its corner
    await page.click('.wp-elsewhere-list a')
    await page.waitForURL(u => u.pathname === '/there')
    const first = page.locator('form[name=first]')
    await until('scrolled to the first waiting form', async () => {
      const box = await first.boundingBox()
      return box && box.y > 0 && box.y < (page.viewportSize()?.height ?? 720) ? true : null
    })
    assert.equal(new URL(page.url()).hash, '', "the link's #wp-waiting is gone once used")
    // here, the other page is the first one, with its question
    await menu.waitFor({ state: 'visible' })
    assert.equal(await page.textContent('.wp-elsewhere-toggle'), '1')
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
      async () => (await line()) === 'no one follows this page — it waits until an agent listens' || null,
    )

    // a listen first hands out the answer nobody received yet; the next one waits for a new one
    const first = proj.spawn('listen', '--wait', '--page', 'q', '--type', 'ask')
    const old = JSON.parse(await until('the first wait got the old answer', () => first.output()))
    assert.equal(old.data.why, 'nobody hears this')
    // acted on, and the first wait gone: the next one asks for a new answer
    proj.cli('handled', old.id)
    await until('the first wait ended', () => (first.exitCode != null ? true : null))
    const wait = proj.spawn('listen', '--wait', '--page', 'q', '--type', 'ask')
    // asked again by name, the decided question is open again
    await page.waitForSelector('form[name=ask][data-wp-open]')
    await page.fill('input[name=why]', 'heard')
    await page.click('form[name=ask] button')
    await until('the wait got it', () => wait.output())
    await until('received', async () => (await page.$('form[name=ask][data-wp-received]')) || null)
    assert.notEqual(await line(), 'no one follows this page — it waits until an agent listens')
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
  assert.equal(
    await page.$eval('form[name=ask] > :first-child', el => getComputedStyle(el, '::before').content),
    '"● unanswered"',
  )
  // answered: the dot is plain again
  await page.check('input[value=Yes]')
  await page.click('form[name=ask] button')
  await until('plain again', async () => (await dots()).every(d => !d) || null)
  assert.deepEqual(errors, [])
})
