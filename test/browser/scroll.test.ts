// `workpad scroll`: an agent shows the reader a place on a page they have open.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join('\n\n')
const PAGE = `# Scroll\n\n${filler(60, 'Top')}\n\n## The far heading\n\n${filler(60, 'Middle')}\n\n:::details[Closed details]\n${filler(20, 'Inside')}\n\nThe hidden sentence.\n:::\n\n${filler(40, 'Lower')}\n\n:::form{name=far-question}\n:text[Why]{name=why}\n:::\n\n${filler(20, 'End')}\n`

test(
  'workpad scroll: to a heading, into a closed details, to a form; nothing matching or no tab open says so',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { s: PAGE, other: '# Other\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('s'))
    await page.waitForSelector('h2')
    const inView = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate(el => {
          const r = el.getBoundingClientRect()
          return r.top >= 0 && r.bottom <= innerHeight
        })

    assert.match(proj.cli('scroll', 's', 'the far heading'), /scrolled 1 tab of s/)
    await until('the heading in view', () => inView('h2') || null)

    proj.cli('scroll', 's', 'The hidden sentence')
    await until(
      'the details opened, the sentence in view',
      async () =>
        ((await page.$eval('details', d => (d as HTMLDetailsElement).open)) &&
          (await inView('text=The hidden sentence.'))) ||
        null,
    )

    proj.cli('scroll', 's', 'far-question')
    await until('the form in view', () => inView('form[name=far-question]') || null)

    const fails = (...args: string[]) => {
      try {
        proj.cli(...args)
        return null
      } catch (err) {
        return String((err as { stderr?: Buffer }).stderr ?? err)
      }
    }
    assert.match(fails('scroll', 's', 'no such words anywhere') ?? '', /nothing on s matches/)
    assert.match(fails('scroll', 'other', 'Other') ?? '', /no tab of other is connected now/)
    assert.deepEqual(errors, [])
  },
)

test(
  'a link (#<id>) opens the page at a heading, a form, a chat, a step or a details, showing what hides it',
  { timeout: 60000 },
  async t => {
    const extra = [
      ':::chat{name=far-chat}\n:::',
      '::::tabs\n:::item[First]\nOne.\n:::\n:::item[Second]\nThe second step.\n:::\n::::',
      ':::details[Why so far?]\nBecause.\n:::',
    ].join('\n\n')
    const proj = await project({ pages: { s: PAGE.replace('## The far heading', `## The far heading\n\n${extra}`) } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    const inView = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate(el => {
          const r = el.getBoundingClientRect()
          return r.top >= 0 && r.top <= innerHeight && r.height > 0
        })
    const go = (hash: string) => page.evaluate(h => (location.hash = h), hash)

    // the commands that give the link: from the server root, the whole URL, and what there is
    const fails = (...args: string[]) => {
      try {
        proj.cli(...args)
        return null
      } catch (err) {
        return String((err as { stderr?: Buffer }).stderr ?? err)
      }
    }
    assert.equal(proj.cli('url', 's', 'form:far-question').trim(), '/s#form:far-question')
    assert.equal(proj.cli('url', 's', 'form:far-question', '--full').trim(), `${proj.url('s')}#form:far-question`)
    // --dock: the window the link docks, before the place it goes to
    assert.equal(proj.cli('url', 's', '--dock', 'task:probe').trim(), '/s?dock=task:probe')
    assert.equal(proj.cli('url', 's', 'form:far-question', '--dock', 'chat:a b').trim(), '/s?dock=chat:a%20b#form:far-question')
    assert.equal(proj.cli('show', 's', '--dock', 'chat:talk').trim(), `${proj.url('s')}?dock=chat:talk`)
    assert.match(
      fails('url', 's', 'form:no-such') ?? '',
      /no anchor #form:no-such on s; there are:[\s\S]*#form:far-question/,
    )
    const listed = proj.cli('anchors', 's')
    for (const line of [
      /^#the-far-heading {2}heading {2}The far heading$/m,
      /^#form:far-question {2}form$/m,
      /^#chat:far-chat {2}chat$/m,
      /^#tab:second {2}tab {2}Second$/m,
      /^#details:why-so-far {2}details {2}Why so far\?$/m,
    ])
      assert.match(listed, line)

    await page.goto(`${proj.url('s')}#form:far-question`)
    await until('the form in view', () => inView('form[name=far-question]') || null)
    await go('#the-far-heading')
    await until('the heading in view', () => inView('h2#the-far-heading') || null)
    await go('#chat:far-chat')
    await until('the chat in view', () => inView('[data-chat=far-chat]') || null)
    await go('#tab:second')
    await until('the second tab shows', () => inView('[id="tab:second"]') || null)
    await go('#details:why-so-far')
    await until(
      'the details opened',
      () => page.$eval('[id="details:why-so-far"]', d => (d as HTMLDetailsElement).open) || null,
    )
    // a chat's messages are drawn after the page: a link to one waits for it
    proj.cli(
      'append',
      '--page',
      's',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'far-chat', text: 'here' }),
    )
    const message = proj.events().find(e => e.type === 'chat:message')!
    assert.equal(proj.cli('url', 's', `message:${message.id}`).trim(), `/s#message:${message.id}`)
    await page.goto(`${proj.url('s')}#message:${message.id}`)
    await until('the message in view', () => inView(`[id="message:${message.id}"]`) || null)
    assert.deepEqual(errors, [])
  },
)

test('a link to a chat taller than the view opens it at its end: the newest messages and the box to write in', { timeout: 90000 }, async t => {
  const proj = await project({
    pages: {
      s: `# Long chats\n\n${filler(30, 'Top')}\n\n:::chat{name=long height=auto}\n:::\n\n${filler(30, 'Between')}\n\n:::form{name=asked}\n:button[Yes]\n:::\n\n${filler(30, 'End')}\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // many messages each, so either chat is much taller than the view once they are drawn
  for (const chat of ['long', 'asked'])
    for (let i = 0; i < 30; i++)
      proj.cli('append', '--page', 's', '--type', 'chat:message', '--data', JSON.stringify({ chat, text: `${chat} message ${i}.\n\n${filler(3, 'Line')}` }))
  const boxInView = (chat: string) =>
    page.evaluate(c => {
      const el = document.getElementById(`chat:${c}`)
      const box = (el?.closest('.wp-chat-window') ?? el?.querySelector('.wp-chat-window'))?.querySelector('textarea')
      const r = box?.getBoundingClientRect()
      return r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight ? Math.round(r.top) : null
    }, chat)
  for (const chat of ['long', 'asked']) {
    await page.goto(`${proj.url('s')}#chat:${chat}`)
    await until(`the box of ${chat} in view`, () => boxInView(chat))
    // and still once every message is drawn, the chat taller than the view
    await becomes(
      () =>
        page.evaluate(c => {
          const el = document.getElementById(`chat:${c}`)!
          const win = (el.closest('.wp-chat-window') ?? el.querySelector('.wp-chat-window'))!
          return win.querySelectorAll('.wp-chat-message').length === 30 && win.getBoundingClientRect().height > innerHeight
        }, chat),
      true,
      `${chat} drawn whole, taller than the view`,
    )
    await becomes(async () => (await boxInView(chat)) !== null, true, `the box of ${chat} stays in view`)
  }
  assert.deepEqual(errors, [])
})
