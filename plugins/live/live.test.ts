import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refusal } from './doors.ts'
import { number, render, renderError, table } from './views.ts'

test('views: a table of the rows, every key a column unless columns say; a row new since the last run lights up', () => {
  const rows = [
    { iid: '!2152', title: 'theme <tokens>' },
    { iid: '!2145', title: 'goldens', age: 5 },
  ]
  const first = render(table(rows))
  assert.match(first.html, /<th>iid<\/th><th>title<\/th><th>age<\/th>/)
  assert.match(first.html, /theme &lt;tokens&gt;/, 'escaped')
  assert.doesNotMatch(first.html, /changed/, 'nothing lights up the first time')
  const next = render(table([rows[0], { iid: '!2145', title: 'goldens', age: 6 }]), first.keys)
  assert.equal((next.html.match(/class="changed"/g) ?? []).length, 1, 'the row that changed')
  assert.match(render(table(rows, { columns: ['title'] })).html, /<thead><tr><th>title<\/th><\/tr>/)
  assert.match(render(table([])).html, /no rows/)
  assert.throws(() => table('rows' as any), /rows is a list/)
})

test('views: a number with its trend, from the values before it or the change', () => {
  const up = render(number(12, { label: 'open MRs', trend: [9, 10] })).html
  assert.match(up, /class="value">12</)
  assert.match(up, /trend up[^>]*>▲ \+2</)
  assert.match(up, /open MRs/)
  assert.match(render(number(3, { trend: -4 })).html, /trend down[^>]*>▼ −4</)
  assert.match(render(number(3, { trend: 0 })).html, /trend flat/)
  assert.doesNotMatch(render(number(3)).html, /trend/)
  assert.throws(() => number(1, { trend: 'up' as any }), /trend is/)
})

test('views: anything else as text, an object as JSON; an error as its message', () => {
  assert.match(render('3 waiting').html, /<p class="text">3 waiting<\/p>/)
  assert.match(render(42).html, /<p class="text">42<\/p>/)
  assert.match(render({ a: 1 }).html, /<pre class="text">\{\n {2}&quot;a&quot;: 1\n\}<\/pre>/)
  assert.match(render(undefined).html, /returned nothing/)
  assert.match(renderError(new Error('fetch "x": refused')), /role="alert">fetch &quot;x&quot;: refused</)
  assert.match(renderError(new TypeError('x is not a function')), /TypeError: x is not a function/)
})

test("doors: reads with GET go ahead; a write with POST only under write; anything else is said", () => {
  assert.equal(refusal('GET', 'forms', 'read'), null)
  assert.equal(refusal('get', 'stream', 'read'), null)
  assert.match(refusal('POST', 'forms/hold', 'read')!, /may only read .*workpad: 'write'/)
  assert.equal(refusal('POST', 'forms/settle', 'write'), null)
  assert.match(refusal('POST', 'forms', 'write')!, /no such call/)
  assert.match(refusal('GET', 'forms/hold', 'write')!, /no such call/)
  assert.match(refusal('GET', 'docs', 'write')!, /no such call/)
})
