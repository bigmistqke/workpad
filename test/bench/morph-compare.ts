// What a page update does to what the reader has in front of them, measured: a chat with thirty
// messages (one with an iframe sketch, one with a settled form), a form with its own chat, tabs, a
// paragraph and six plain paragraphs (one with a comment on it), and six kinds of edit. Per
// edit it counts the chat blocks taken out of the page and put back, iframe reloads, islands mounted
// again, the chat list's scroll, the focus and what was typed in the chat's box, CSS animations
// started again, mutations inside the chat windows, the plain paragraphs whose text was rewritten,
// which blocks got the new-content mark, and whether a text selection and a comment's highlight in a
// paragraph below survived. It prints them as JSON (`morph-compare`), to compare ways of patching the
// page; it asserts only what every way must keep (the typed text stays). A benchmark, not a test: run
// it with `npm run bench:morph`. (focus.test.ts covers typing in a chat box across an update.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, steady, until } from '../browser/project.ts'

const PARAS = ['one', 'two', 'three', 'four', 'five', 'six'].map(n => `Paragraph ${n} says something plain about ${n}.`)
const QUOTE = 'something plain about four'
const blocks = {
  heading: '## Talk',
  intro: 'An intro paragraph.',
  chat: ':::chat{name=talk}\n:::',
  middle: 'A middle paragraph.',
  form: ':::form[Pick one]{name=pick}\nThe form text.\n\n- (  ) a\n- (  ) b\n:::',
  tabs: '::::tabs\n:::item[One]\nFirst tab.\n:::\n\n:::item[Two]\nSecond tab.\n:::\n::::',
  build: 'Building it.',
  closing: 'A closing paragraph.',
  paras: PARAS.join('\n\n'),
}
type Key = keyof typeof blocks
const ORDER: Key[] = ['intro', 'heading', 'chat', 'middle', 'form', 'tabs', 'build', 'closing', 'paras']
const source = (b: Record<Key, string>, order = ORDER, above = '') =>
  `# Morph\n\n${order.map(k => (k === 'heading' ? `${above}${b[k]}` : b[k])).join('\n\n')}\n`

// `select`: a text selection in a paragraph below instead of the focus in the chat's box
const scenarios: { name: string; text: string; select?: boolean }[] = [
  { name: 'a. paragraph added above the chat', text: source(blocks, ORDER, 'A paragraph added above.\n\n') },
  { name: 'b. an edit below', text: source({ ...blocks, closing: 'A closing paragraph, edited.' }) },
  { name: 'c. heading above renamed', text: source({ ...blocks, heading: '## Talk renamed' }) },
  {
    name: "d. the form's text edited",
    text: source({ ...blocks, form: blocks.form.replace('The form text.', 'The form text, edited.') }),
  },
  {
    name: 'e. two blocks swapped (chat and form)',
    text: source(blocks, ['intro', 'heading', 'form', 'middle', 'chat', 'tabs', 'build', 'closing', 'paras']),
  },
  {
    name: 'f. paragraph added above six plain paragraphs',
    text: source({ ...blocks, paras: `An added paragraph.\n\n${blocks.paras}` }),
    select: true,
  },
]

test('morph compare: what a page update keeps', { timeout: 300000 }, async t => {
  const proj = await project({ pages: { p: source(blocks) } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const say = (text: string) => ['append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text })]
  const messages: string[][] = []
  for (let i = 0; i < 30; i++) {
    if (i === 10) messages.push(say(':::iframe[Sketch]{height=120}\n<p>A sketch.</p>\n:::'))
    else if (i === 20) messages.push(say(':::form[Done?]{name=done}\n- (  ) yes\n- (  ) no\n:::'))
    else messages.push(say(`Message ${i}.\n\nSecond line ${i}.`))
  }
  proj.cliAll(messages, { WORKPAD_AGENT: 'agent-probe' })
  let settled = true
  try {
    proj.cli('settle', 'p', 'talk/done')
  } catch {
    settled = false
  }
  proj.cli(
    'append',
    '--page',
    'p',
    '--type',
    'comments:new',
    '--data',
    JSON.stringify({ quote: QUOTE, before: 'Paragraph four says ', after: '.', text: 'a remark' }),
  )
  await page.setViewportSize({ width: 1100, height: 900 })
  const results: Record<string, unknown>[] = []
  for (const s of scenarios) {
    proj.page('p', source(blocks))
    await page.goto(proj.url('p'))
    const list = page.locator('.wp-chat-window[data-chat=talk] .wp-chat-messages').first()
    await until('the chat messages', async () => (await page.locator('.wp-chat-window[data-chat=talk] .wp-chat-message').count()) >= 30 || null, 15000)
    await until('the sketch', async () => (await page.locator('.wp-chat-window[data-chat=talk] iframe').count()) || null, 10000)
    // the load settled: the sketch loaded, the page done drawing, the chat's list at rest
    const sketch = await (await page.locator('.wp-chat-window[data-chat=talk] iframe').elementHandle())!.contentFrame()
    await sketch!.waitForLoadState('load')
    await until('the page drawn', () => page.evaluate(() => !('wpLoading' in document.documentElement.dataset) || null))
    await steady('the chat at rest', () => list.evaluate(l => [l.scrollTop, l.scrollHeight]))
    // a probe animation on each chat window: started again if taken out of the page
    await page.addStyleTag({
      content: `@keyframes wp-probe { from { outline-color: transparent } to { outline-color: transparent } }
        .wp-chat-window { animation: wp-probe 10s linear infinite }`,
    })
    await list.evaluate(l => (l.scrollTop = (l.scrollHeight - l.clientHeight) / 2))
    // the box keeps a draft across loads: emptied first
    await page.locator('.wp-chat-window[data-chat=talk] textarea').first().fill('')
    if (!s.select) {
      await page.locator('.wp-chat-window[data-chat=talk] textarea').first().focus()
      await page.keyboard.type('abc')
    }
    await steady('the box at rest', () =>
      page.evaluate(() => [document.activeElement?.tagName, (document.activeElement as HTMLTextAreaElement | null)?.value]),
    )
    await page.evaluate(
      ({ select, paras, quote }) => {
        const w = window as any
        const main = document.getElementById('wp-main')!
        const comment = () => {
          const h = (CSS as any).highlights?.get('wp-comment') as Set<Range> | undefined
          return !!h && [...h].some(r => r.toString() === quote)
        }
        w.__comment = comment
        const m = (w.__m = {
          patched: 0,
          loads: 0,
          animations: 0,
          chatMutations: 0,
          removed: new Set<Node>(),
          reattached: new Set<Node>(),
          rewritten: new Set<Element>(),
          movedParas: new Set<Node>(),
          highlightAtPatch: null as boolean | null,
          selectionAtPatch: null as string | null,
        })
        const paraEls = [...main.querySelectorAll(':scope > p')].filter(p => paras.includes(p.textContent ?? ''))
        // right as the patch ends, before plugins draw again (wp-patched is sent at its end)
        document.addEventListener('wp-patched', () => {
          m.patched++
          m.highlightAtPatch = comment()
          m.selectionAtPatch = getSelection()?.toString() ?? ''
        })
        document.addEventListener('load', e => e.target instanceof HTMLIFrameElement && m.loads++, true)
        document.addEventListener('animationstart', () => m.animations++, true)
        const holdsChat = (n: Node) => n instanceof Element && (n.matches('.wp-chat-window') || !!n.querySelector('.wp-chat-window'))
        new MutationObserver(records => {
          for (const r of records) {
            for (const n of r.removedNodes) if (holdsChat(n)) m.removed.add(n)
            for (const n of r.removedNodes) if (paraEls.includes(n as Element)) m.movedParas.add(n)
            for (const n of r.addedNodes) if (m.removed.has(n)) m.reattached.add(n)
            const target = r.target instanceof Element ? r.target : r.target.parentElement
            if (target?.closest('.wp-chat-window')) m.chatMutations++
            const para = paraEls.find(p => p.contains(r.target))
            if (para && r.type !== 'attributes') m.rewritten.add(para)
          }
        }).observe(main, { childList: true, subtree: true, attributes: true, characterData: true })
        const list = document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-messages') as HTMLElement
        if (select) {
          ;(document.activeElement as HTMLElement | null)?.blur()
          const p = paraEls[3]
          const text = p.firstChild as Text
          const at = text.data.indexOf('four')
          const range = document.createRange()
          range.setStart(text, at)
          range.setEnd(text, at + 4)
          getSelection()!.removeAllRanges()
          getSelection()!.addRange(range)
        }
        w.__before = {
          list,
          top: list.scrollTop,
          textarea: document.activeElement,
          islands: [...main.querySelectorAll<HTMLElement>('[data-wp-island][data-wp-mounted]')],
          iframe: document.querySelector('.wp-chat-window[data-chat=talk] iframe'),
          paras: paraEls,
          highlight: comment(),
          selection: getSelection()?.toString() ?? '',
        }
      },
      { select: !!s.select, paras: PARAS, quote: QUOTE },
    )
    proj.page('p', s.text)
    await until('the page patched', () => page.evaluate(() => (window as any).__m.patched > 0 || null), 10000)
    // what the patch set off (plugins drawing again, a reload) over: what is counted stops changing
    await steady('what the patch set off', () =>
      page.evaluate(() => {
        const m = (window as any).__m
        const list = document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-messages') as HTMLElement
        return [m.patched, m.loads, m.animations, m.chatMutations, m.removed.size, m.reattached.size, m.rewritten.size, list.scrollTop]
      }),
    )
    const r = await page.evaluate(select => {
      const w = window as any
      const m = w.__m
      const before = w.__before
      const list = document.querySelector('.wp-chat-window[data-chat=talk] .wp-chat-messages') as HTMLElement
      const textarea = document.querySelector('.wp-chat-window[data-chat=talk] textarea') as HTMLTextAreaElement
      let remounted = 0
      for (const el of before.islands as HTMLElement[]) if (!el.isConnected || !('wpMounted' in el.dataset)) remounted++
      const paras = before.paras as Element[]
      return {
        chatBlocksReattached: m.reattached.size,
        iframeReloads: m.loads,
        sameIframe: document.querySelector('.wp-chat-window[data-chat=talk] iframe') === before.iframe,
        islandsRemounted: remounted,
        sameList: list === before.list,
        scrollBefore: Math.round(before.top),
        scrollAfter: Math.round(list.scrollTop),
        focusKept: select ? 'n/a' : document.activeElement === textarea && textarea.value === 'abc',
        animationsRestarted: m.animations,
        chatMutations: m.chatMutations,
        // of the six plain paragraphs: how many had their text rewritten (an element reused for another's text)
        parasRewritten: `${m.rewritten.size}/${paras.length}`,
        parasStillThere: paras.filter(p => p.isConnected).length,
        // taken out of the page and put back (a move without moveBefore): a selection in one collapses
        parasMoved: [...m.movedParas].filter((p: any) => p.isConnected).length,
        newMarks: [...document.querySelectorAll('#wp-main .wp-new')].map(el => (el.textContent ?? '').trim().slice(0, 24)),
        selection: select ? `${JSON.stringify(before.selection)} → at patch ${JSON.stringify(m.selectionAtPatch)}, after ${JSON.stringify(getSelection()?.toString() ?? '')}` : 'n/a',
        commentHighlight: `${before.highlight} → at patch ${m.highlightAtPatch}, after ${w.__comment()}`,
      }
    }, !!s.select)
    results.push({ scenario: s.name, ...r })
    if (!s.select)
      await becomes(
        () => page.evaluate(() => (document.querySelector('.wp-chat-window[data-chat=talk] textarea') as HTMLTextAreaElement).value),
        'abc',
        `${s.name}: the typed text stays`,
      )
  }
  console.log(`morph-compare ${JSON.stringify({ settled, results, errors }, null, 1)}`)
})
