import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown } from './markdown.ts'

const chat = {
  name: 'chat',
  html: (ctx: any) => `<section data-chat="${ctx.attrs.name}"${'fill' in ctx.attrs ? ' data-fill' : ''}></section>`,
} as any
const form = {
  name: 'form',
  html: async (ctx: any) => `<form name="${ctx.attrs.name}">${await ctx.toHtml(ctx.children)}</form>`,
} as any
const resolve = (name: string) => (name === 'chat' ? chat : name === 'form' ? form : null)

const SOURCE =
  '# Plan\n\nIntro.\n\n## The pieces\n\nPieces, see [the next](#next).\n\n### Detail\n\nDeep.\n\n:::form{name=pick}\nWhich?\n:::\n\n## Next\n\nNext.\n\n::chat{name=notes}\n'
// what a plugin adds at the end of every page (Plugin.end): the page's chat
const ENDED = `${SOURCE.trimEnd()}\n\n::chat{name=page}\n`
const part = (id: string) =>
  renderMarkdown(ENDED, { page: 'p', file: '', resolve, part: { id, end: SOURCE.trimEnd().length } })

test('a section alone: its heading and what follows, to the next heading of its level or higher', async () => {
  const section = await part('the-pieces')
  assert.deepEqual(section.part, { found: true, label: 'The pieces' })
  assert.match(section.html, /Pieces/)
  assert.match(section.html, /Deep\./)
  assert.match(section.html, /<form name="pick">/)
  assert.doesNotMatch(section.html, /Intro|Next\./)
  // a link to the rest of the page is no problem: the rest is there, just not shown
  assert.deepEqual(section.problems, [])
  // the last section: up to where the page as written ends, not what the plugins add after it
  const last = await part('next')
  assert.match(last.html, /data-chat="notes"/)
  assert.doesNotMatch(last.html, /data-chat="page"/)
})

test('a form alone, and a chat alone, which fills what holds it', async () => {
  const pick = await part('form:pick')
  assert.equal(pick.html.trim(), '<form name="pick"><p>Which?</p></form>')
  assert.deepEqual(pick.part, { found: true, label: 'form:pick' })
  assert.equal((await part('chat:notes')).html.trim(), '<section data-chat="notes" data-fill></section>')
  // the page's own chat, added at its end
  assert.equal((await part('chat:page')).html.trim(), '<section data-chat="page" data-fill></section>')
})

test('a part the page has not: nothing, and the parts it has', async () => {
  const none = await part('form:nope')
  assert.equal(none.html, '')
  assert.deepEqual(none.part, {
    found: false,
    parts: [
      { id: 'plan', label: 'Plan' },
      { id: 'the-pieces', label: 'The pieces' },
      { id: 'detail', label: 'Detail' },
      { id: 'next', label: 'Next' },
      { id: 'form:pick', label: 'form:pick' },
      { id: 'chat:notes', label: 'chat:notes' },
      { id: 'chat:page', label: 'chat:page' },
    ],
  })
})
