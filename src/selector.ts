/**
 * Selectors: how `workpad set`, `get`, `remove` and `anchors` name the blocks of a page.
 *
 * An anchor (`#form:logger`, `#open-questions`) or a bare name names one block; a selector names the
 * blocks of a type, or those whose attributes fit, as CSS's attribute selectors do:
 *
 *   form                    every form (every block of that type: the types `workpad anchors` prints)
 *   form[parked]            presence of an attribute (a flag, or any value)
 *   form[name=logger]       equal;  [a^=v] starts with;  [a$=v] ends with;  [a*=v] contains
 *   form[name^=start-][parked]   several parts: all of them (AND)
 *
 * The attributes are those a block is written with (`:::form{name=logger parked}`); `name` is the
 * anchor's name, so it is there for a block that is named by its label or by its type alone. Nothing
 * more than that: no pseudo-classes, no descendants, no commas.
 */

/** One attribute test: `[name^=start-]`. */
export interface AttrTest {
  attr: string
  /** `` for presence */
  op: '' | '=' | '^=' | '$=' | '*='
  value: string
}

/** A selector as parsed: an optional type and the attribute tests all of which must hold. */
export interface Selector {
  type?: string
  tests: AttrTest[]
}

/** What an error about a selector shows: the forms that are accepted. */
export const SELECTOR_FORMS = `accepted forms:
  #form:logger          one block by its anchor (a heading: #open-questions)
  logger                one block by its name, when only one has it
  form                  every block of a type (the types \`workpad anchors\` prints)
  form[parked]          ... with an attribute, whatever its value
  form[name=logger]     ... equal to a value; also [a^=v] starts with, [a$=v] ends with, [a*=v] contains
  form[name^=a][parked] several parts must all hold
no pseudo-classes, descendants or commas`

const TYPE = /^[a-z][\w-]*/i
const ATTR = /^\[\s*([\w-]+)\s*(?:(\^=|\$=|\*=|=)\s*("[^"]*"|'[^']*'|[^\]]*?)\s*)?\]/

/** Does `text` look like a selector with attributes (`form[name=x]`, `[parked]`) rather than an anchor or a name? */
export const hasAttrs = (text: string): boolean => /[[\]]/.test(text)

/** Is `text` a lone word (`form`)? Whether it is a type or a name depends on the page. */
export const isWord = (text: string): boolean => /^[a-z][\w-]*$/i.test(text.trim())

/** `text` as a selector with attributes: throws, showing the accepted forms, when it isn't one. */
export function parseSelector(text: string): Selector {
  const bad = (): never => {
    throw new Error(`can't read the selector ${JSON.stringify(text)}; ${SELECTOR_FORMS}`)
  }
  let rest = text.trim()
  const type = TYPE.exec(rest)?.[0]
  if (type) rest = rest.slice(type.length)
  const tests: AttrTest[] = []
  while (rest) {
    const m = ATTR.exec(rest)
    if (!m) return bad()
    const [whole, attr, op, raw] = m
    let value = raw ?? ''
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1)
    tests.push({ attr, op: (op ?? '') as AttrTest['op'], value })
    rest = rest.slice(whole.length)
  }
  if (!type && !tests.length) return bad()
  return { type: type?.toLowerCase(), tests }
}

/** Does a block of `type` with these attributes fit the selector? */
export function matches(sel: Selector, type: string, attrs: Record<string, string>): boolean {
  if (sel.type && sel.type !== type) return false
  return sel.tests.every(({ attr, op, value }) => {
    if (!Object.hasOwn(attrs, attr)) return false
    const has = attrs[attr]
    switch (op) {
      case '':
        return true
      case '=':
        return has === value
      // as in CSS, an empty value matches nothing
      case '^=':
        return value !== '' && has.startsWith(value)
      case '$=':
        return value !== '' && has.endsWith(value)
      case '*=':
        return value !== '' && has.includes(value)
    }
  })
}
