// Selectors: the forms parsed, matched as CSS matches, and refused with the accepted forms shown.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasAttrs, matches, parseSelector } from './selector.ts'
import { unifiedDiff } from './diff.ts'

test('a type alone, and a type with one attribute test of each kind', () => {
  assert.deepEqual(parseSelector('form'), { type: 'form', tests: [] })
  assert.deepEqual(parseSelector('form[parked]'), { type: 'form', tests: [{ attr: 'parked', op: '', value: '' }] })
  assert.deepEqual(parseSelector('form[name=logger]').tests, [{ attr: 'name', op: '=', value: 'logger' }])
  assert.deepEqual(parseSelector('form[name^=start-]').tests, [{ attr: 'name', op: '^=', value: 'start-' }])
  assert.deepEqual(parseSelector('form[name$=-mr]').tests, [{ attr: 'name', op: '$=', value: '-mr' }])
  assert.deepEqual(parseSelector('form[name*=ock]').tests, [{ attr: 'name', op: '*=', value: 'ock' }])
})

test('attribute parts combine, quotes hold spaces, a type is optional', () => {
  assert.deepEqual(parseSelector("details[name^=a][parked][title='a b']"), {
    type: 'details',
    tests: [
      { attr: 'name', op: '^=', value: 'a' },
      { attr: 'parked', op: '', value: '' },
      { attr: 'title', op: '=', value: 'a b' },
    ],
  })
  assert.deepEqual(parseSelector('[parked]'), { type: undefined, tests: [{ attr: 'parked', op: '', value: '' }] })
  assert.ok(hasAttrs('form[x]') && !hasAttrs('form') && !hasAttrs('#form:logger'))
})

test('what is not a selector is refused, with the accepted forms', () => {
  for (const bad of ['form[', 'form[name^]', 'form[]', 'form:hover', 'form,chat', 'form chat', 'form > chat', 'form[a=b]x', '[x=1] y', ''])
    assert.throws(
      () => parseSelector(bad),
      /can't read the selector[\s\S]*accepted forms:[\s\S]*form\[name\^=a\]\[parked\][\s\S]*no pseudo-classes/,
      bad,
    )
})

test('matching: type, presence, equal, prefix, suffix, substring, all parts', () => {
  const attrs = { name: 'start-docker', parked: '' }
  const fits = (s: string, type = 'form') => matches(parseSelector(s), type, attrs)
  assert.ok(fits('form') && !fits('chat') && fits('[parked]'))
  assert.ok(fits('form[parked]') && !fits('form[hidden]'))
  assert.ok(fits('form[name=start-docker]') && !fits('form[name=start]'))
  assert.ok(fits('form[name^=start-]') && !fits('form[name^=docker]'))
  assert.ok(fits('form[name$=docker]') && !fits('form[name$=start]'))
  assert.ok(fits('form[name*=-doc]') && !fits('form[name*=x]'))
  assert.ok(fits('form[name^=start-][parked]') && !fits('form[name^=start-][hidden]'))
  assert.ok(fits('form[parked=]') && !fits('form[name^=]') && !fits('form[name*=]'))
})

test('a unified diff: hunks with context, nothing for equal texts', () => {
  assert.equal(unifiedDiff('#form:a', 'x', 'x'), '')
  const diff = unifiedDiff('#form:a', ':::form\nold\nmore\n:::', ':::form\nnew\nmore\n:::')
  assert.equal(diff, '--- #form:a\n+++ #form:a\n@@ -1,4 +1,4 @@\n :::form\n-old\n+new\n more\n :::')
  assert.equal(unifiedDiff('#x', 'gone', ''), '--- #x\n+++ #x\n@@ -1,1 +0,0 @@\n-gone')
})
