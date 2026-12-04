// Markdown → HTML, with directives and fences handed to blocks.
//
// A block with a component becomes an island:
//   <div class="wp-island" data-wp-island="3">fallback html</div>
// and its props go into the `islands` map the page embeds for the client to mount.
// A block with only server.ts html() is inlined as static HTML.
import path from 'node:path'
import crypto from 'node:crypto'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'
import remarkRehype from 'remark-rehype'
import rehypeStringify from 'rehype-stringify'
import { toString } from 'mdast-util-to-string'
import { html, raw, type Html } from '../html.ts'
import { anchorsOf, nearest, slugText } from '../anchors.ts'
import { agentMessagesIn, isQuestionName } from '../status.ts'
import type { ResolvedBlock } from './blocks.ts'
import { isWorkpadFile } from './theme.ts'
import type { Plugin, TextLink, WpEvent } from '../define.ts'

/**
 * An mdast node, loosely: the pipeline hands nodes between remark, the directive plugin and
 * blocks, and replaces some in place with `html` nodes.
 */
export interface MdNode {
  type: string
  children?: MdNode[]
  value?: string
  [key: string]: any
}

type LinkFor = (absolutePath: string) => string | null

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective).freeze()

// A line starting with `:::` inside a code fence would close the container directive around the
// fence: the directive parser looks for its closing fence on every line before the code fence's
// content. So inside code fences, a line's leading colons are hidden from it (as a character no
// page uses), and put back in the parsed tree.
const HIDDEN_COLON = '\uE000'
const FENCE = /^(\s*)(`{3,}|~{3,})/

function hideColonsInFences(source: string): string {
  let open: { char: string; length: number } | null = null
  return source
    .split('\n')
    .map(line => {
      const fence = FENCE.exec(line)
      if (!open) {
        if (fence) open = { char: fence[2][0], length: fence[2].length }
        return line
      }
      if (fence && fence[2][0] === open.char && fence[2].length >= open.length && !line.slice(fence[0].length).trim()) {
        open = null
        return line
      }
      return line.replace(
        /^(\s*)(:+)/,
        (_, space: string, colons: string) => space + HIDDEN_COLON.repeat(colons.length),
      )
    })
    .join('\n')
}

function showColons(node: MdNode) {
  if (typeof node.value === 'string' && node.value.includes(HIDDEN_COLON))
    node.value = node.value.replaceAll(HIDDEN_COLON, ':')
  node.children?.forEach(showColons)
}

/** A message's raw HTML, as text: it shows as written, and runs nothing. */
function asText(node: MdNode) {
  if (node.type === 'html') {
    node.type = 'text'
    return
  }
  node.children?.forEach(asText)
}

/**
 * A heading's anchor as GitHub and GitLab make it: lowercased, punctuation dropped, spaces as
 * hyphens. `taken` holds those given out on the page: a repeat gets -1, -2 and on.
 */
export function slug(text: string, taken: Map<string, number>): string {
  const base = slugText(text)
  let id = base
  if (taken.has(base)) {
    let n = taken.get(base)!
    do id = `${base}-${++n}`
    while (taken.has(id))
    taken.set(base, n)
  }
  taken.set(id, 0)
  return id
}

/**
 * Each container's content as written (DirectiveContext.source): the lines between its opening
 * and its closing `:::`, without the indent the container itself has (in a list item). Kept on the
 * node, from the source the tree was parsed from.
 */
function keepSources(node: MdNode, source: string) {
  for (const child of node.children ?? []) {
    const [start, end] = [child.position?.start?.offset, child.position?.end?.offset]
    if (child.type === 'containerDirective' && start != null && end != null) {
      const lines = source.slice(start, end).split('\n').slice(1)
      // not closed: it runs to the end of what holds it, its last line content
      if (lines.length && /^\s*:{3,}\s*$/.test(lines[lines.length - 1]!)) lines.pop()
      const indent = (child.position.start.column ?? 1) - 1
      const unindent = (line: string) => line.replace(new RegExp(`^[ \\t]{0,${indent}}`), '')
      child.data = { ...child.data, source: lines.map(unindent).join('\n') }
    }
    keepSources(child, source)
  }
}

/** Markdown → mdast: GFM and directives, with code fences safe inside containers. */
export function parseMarkdown(source: string): MdNode {
  const tree = parser.parse(hideColonsInFences(source)) as MdNode
  showColons(tree)
  keepSources(tree, source)
  return tree
}
const toHast = unified()
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeStringify, { allowDangerousHtml: true })
  .freeze()

/**
 * `cols=3 open title="a b"` → { cols: '3', open: '', title: 'a b' } (bare words get '' like directive
 * attrs). In braces too, as a fence writes them: `{compose=window}` (an unquoted value ends at `}`).
 */
export function parseAttrs(s: unknown) {
  const out: Record<string, string> = {}
  for (const m of String(s ?? '').matchAll(/([\w-]+)(?:=("[^"]*"|'[^']*'|[^\s}]+))?/g))
    out[m[1]] = m[2] ? m[2].replace(/^["']|["']$/g, '') : ''
  return out
}

/** A heading's text as a key: lowercase, words joined by - */
const slugOf = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')

/** The blocks that, directly inside a block that takes items (a grid), are an item as they are: their label its title. */
const ITEM_BLOCKS = new Set(['form', 'details'])
/** The containers whose label is a title, where an inline block ending it (a badge) sits at its right (endTitles). */
const TITLED = new Set(['item', 'form'])

const DIRECTIVES = new Set(['containerDirective', 'leafDirective', 'textDirective'])
const PHRASING = new Set([
  'text',
  'emphasis',
  'strong',
  'delete',
  'inlineCode',
  'break',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'footnoteReference',
  'textDirective',
])

const SCHEME = /^[a-z][a-z0-9+.-]*:/i

/**
 * Point relative links and images at what they name on disk: each is resolved from the markdown
 * file's own folder and handed to `linkFor(absolutePath)`, which returns the URL that serves it
 * (or null to leave the link as written).
 */
// where text is not linked: it is code, a link already, or an inline directive (a button, a field)
const NO_TEXT_LINKS = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'textDirective', 'definition'])

/** Turn the plugins' text links (`#12`) into links, in plain text only. */
function linkText(tree: MdNode, links: TextLink[]) {
  if (!links.length) return
  const split = (text: string): MdNode[] => {
    let parts: MdNode[] = [{ type: 'text', value: text }]
    for (const link of links) {
      const flags = link.pattern.flags.includes('g') ? link.pattern.flags : link.pattern.flags + 'g'
      parts = parts.flatMap(part => {
        if (part.type !== 'text') return [part]
        const out: MdNode[] = []
        const value = part.value as string
        const re = new RegExp(link.pattern.source, flags)
        let at = 0
        for (let m = re.exec(value); m; m = re.exec(value)) {
          if (!m[0]) {
            re.lastIndex++
            continue
          }
          const href = link.href(m)
          if (!href) continue
          if (m.index > at) out.push({ type: 'text', value: value.slice(at, m.index) })
          out.push({
            type: 'link',
            url: href,
            title: link.title?.(m) ?? null,
            children: [{ type: 'text', value: m[0] }],
          })
          at = m.index + m[0].length
        }
        if (at < value.length) out.push({ type: 'text', value: value.slice(at) })
        return out
      })
    }
    return parts
  }
  const walk = (node: MdNode) => {
    if (!node.children || NO_TEXT_LINKS.has(node.type)) return
    node.children = node.children.flatMap(child =>
      child.type === 'text' ? split(child.value as string) : (walk(child), [child]),
    )
  }
  walk(tree)
}

/**
 * The address of something named relative to the page (a link, an image, a block's `src`): resolved
 * from the page's folder and handed to `linkFor`. A URL, an address from the root, an anchor, or
 * something nothing serves stays as written.
 */
function addressOf(ref: string, file: string, linkFor?: LinkFor): string {
  if (!linkFor || !file || !ref || SCHEME.test(ref) || /^[/#]/.test(ref)) return ref
  const [, target, rest] = /^([^?#]*)(.*)$/s.exec(ref)!
  let decoded = target
  try {
    decoded = decodeURIComponent(target)
  } catch {
    /* keep as written */
  }
  const url = decoded && linkFor(path.resolve(path.dirname(file), decoded))
  return url ? url + rest : ref
}

/** Raw HTML's references to files beside the page (`<img src>`, `<video poster>`, `<a href>`). */
const HTML_REFS = /(\b(?:src|href|poster)=")([^"]*)(")/g

function rewriteLinks(tree: MdNode, file: string, linkFor?: LinkFor) {
  if (!linkFor || !file) return
  const walk = (node: MdNode) => {
    if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && node.url)
      node.url = addressOf(node.url as string, file, linkFor)
    // raw HTML the page writes itself, as the markdown it is in: before it is a string
    if (node.type === 'html' && typeof node.value === 'string')
      node.value = node.value.replace(HTML_REFS, (_, open, ref, close) => open + addressOf(ref, file, linkFor) + close)
    node.children?.forEach(walk)
  }
  walk(tree)
}

/**
 * A quote that is an alert, `> [!WARNING] A title` and its lines below (GitHub's, and Obsidian's
 * title and fold marker): as the container directive its block renders, `[!TYPE]` its `type`, the
 * title its label, the rest its content. Else null: a quote like any other.
 */
function alertOf(quote: MdNode): ((name: string) => MdNode) | null {
  const [first, ...rest] = quote.children ?? []
  const head = first?.type === 'paragraph' ? first.children?.[0] : null
  const text = head?.type === 'text' ? (head.value ?? '') : ''
  const m = /^\[!([A-Za-z]+)\][+-]?[ \t]*/.exec(text)
  if (!m) return null
  // the paragraph's nodes after [!TYPE]: up to its first line break the title, the rest content
  const after = [{ ...head!, value: text.slice(m[0].length) }, ...(first!.children ?? []).slice(1)]
  const title: MdNode[] = []
  const body: MdNode[] = []
  for (const node of after) {
    if (body.length) body.push(node)
    else if (node.type === 'break') body.push({ type: 'text', value: '' })
    else if (node.type === 'text' && node.value?.includes('\n')) {
      const at = node.value.indexOf('\n')
      if (at > 0) title.push({ ...node, value: node.value.slice(0, at) })
      body.push({ ...node, value: node.value.slice(at + 1) })
    } else title.push(node)
  }
  const label = title.filter(n => n.type !== 'text' || n.value?.trim())
  const content = body.filter(n => n.type !== 'text' || n.value !== '')
  const children = [
    ...(label.length ? [{ type: 'paragraph', data: { directiveLabel: true }, children: label }] : []),
    ...(content.length ? [{ type: 'paragraph', children: content }] : []),
    ...rest,
  ]
  return name => ({ type: 'containerDirective', name, attributes: { type: m[1].toLowerCase() }, children })
}

/** Separate a directive's `[label]` (remark-directive stores it as a flagged first paragraph). */
function splitLabel(node: MdNode): { label: MdNode[] | null; children: MdNode[] } {
  const [head, ...rest] = node.children ?? []
  if (node.type === 'containerDirective' && head?.data?.directiveLabel)
    return { label: head.children ?? null, children: rest }
  if (node.type !== 'containerDirective') return { label: node.children?.length ? node.children : null, children: [] }
  return { label: null, children: node.children ?? [] }
}

const MARKER: Record<string, string> = { textDirective: ':', leafDirective: '::', containerDirective: ':::' }

function literalDirective(node: MdNode, label: MdNode[] | null) {
  const marker = MARKER[node.type]
  const attrs = Object.entries(node.attributes ?? {})
    .map(([k, v]) => (v ? `${k}="${v}"` : k))
    .join(' ')
  return `${marker}${node.name}${label ? `[${toString({ type: 'root', children: label } as any)}]` : ''}${attrs ? `{${attrs}}` : ''}`
}

/**
 * A title's own words, as plain text: a heading's, an item's label. The inline blocks in it (a
 * badge, a `:when`) are left out: they mark the title rather than say it, so what is made of its
 * words (a heading's anchor, an item's key) stays while a status or a date changes. An inline
 * directive no block brings (the `:59` in `19:59`) is words, as written.
 */
export function titleWords(nodes: MdNode[], resolve: (name: string) => unknown): string {
  // where a block was, a mark: the spaces around it become one
  const GONE = '\u0000'
  const words = (node: MdNode): string => {
    if (node.type === 'textDirective')
      return resolve(node.name) ? GONE : literalDirective(node, node.children?.length ? node.children : null)
    if (typeof node.value === 'string') return node.value
    if (typeof node.alt === 'string') return node.alt
    return (node.children ?? []).map(words).join('')
  }
  return nodes
    .map(words)
    .join('')
    .replace(/\s*\u0000[\s\u0000]*/g, ' ')
    .trim()
}

/**
 * A title as text, where it is said rather than drawn (the tab, the overview, a menu, search, an
 * agent's status): a badge leaves it, it marks the title; any other inline directive keeps its
 * label (`:kbd[Enter]` says Enter), and one without a label or attributes is words as written
 * (the `:59` in `19:59`). One that ended the heading on the page (endTitles moved it to the
 * front) is said last, where it was written. Spaces trimmed and run together.
 */
export function titleText(nodes: MdNode[]): string {
  const said = (node: MdNode): string => {
    if (node.type === 'textDirective') {
      if (node.name === 'badge') return ' '
      // an inline directive's children are its label
      if (node.children?.length) return node.children.map(said).join('')
      return Object.keys(node.attributes ?? {}).length ? ' ' : literalDirective(node, null)
    }
    if (typeof node.value === 'string') return node.value
    if (typeof node.alt === 'string') return node.alt
    return (node.children ?? []).map(said).join('')
  }
  const ended = nodes.filter(n => n.data?.titleEnd)
  return [...nodes.filter(n => !n.data?.titleEnd), { type: 'text', value: ' ' }, ...ended]
    .map(said)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A badge in a title, as written: its word and its attributes. */
export interface TitleBadge {
  label: string
  attrs: Record<string, string>
}

/** A heading's line (`# …`, without the `#`) as mdast: its inline nodes. */
function headingNodes(heading: string): MdNode[] {
  const h = parseMarkdown(`# ${heading}`).children?.find(n => n.type === 'heading')
  return h?.children ?? []
}

/**
 * A heading's line (what follows its `#`): its text (titleText), and its badges in order, each
 * with its word and attributes; they look as they do on the page once a project's badge block
 * draws them (Pages.titleBadges).
 */
export function headingTitle(heading: string): { text: string; badges: TitleBadge[] } {
  const nodes = headingNodes(heading)
  return {
    text: titleText(nodes),
    badges: badgesIn(nodes).map(b => ({ label: toString(b as any).trim(), attrs: { ...b.attributes } })),
  }
}

/** The badge directives in inline nodes, in order, nested ones (in a link, in emphasis) too. */
function badgesIn(nodes: MdNode[]): MdNode[] {
  return nodes.flatMap(n => (n.type === 'textDirective' && n.name === 'badge' ? [n] : badgesIn(n.children ?? [])))
}

/**
 * A heading's badges as their own inline nodes, a space between each: what Pages.titleBadges
 * renders through the project's blocks. Empty without a badge.
 */
export function headingBadgeNodes(heading: string): MdNode[] {
  return badgesIn(headingNodes(heading)).flatMap((b, i) => (i ? [{ type: 'text', value: ' ' }, b] : [b]))
}

/**
 * The forms a page asks the reader to answer, by name: `:::form{name=…}` containers and
 * hand-written <form name="…"> without an action. Parsed, so a form shown as an example inside a
 * code block doesn't count.
 */
export function formNames(source: string) {
  return formNamesIn(parseMarkdown(String(source ?? '')))
}

/** formNames of a source parsed already. */
function formNamesIn(tree: MdNode) {
  const names: string[] = []
  const walk = (node: MdNode) => {
    if (node.type === 'containerDirective' && node.name === 'form') {
      const attrs = node.attributes ?? {}
      names.push(attrs.name || attrs.id || 'form')
    } else if (node.type === 'html') {
      for (const m of (node.value ?? '').matchAll(/<form\b([^>]*)>/gi)) {
        if (/\baction\s*=/i.test(m[1])) continue
        const name = /\bname\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1])
        if (name) names.push(name[2] ?? name[3] ?? name[4])
      }
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  // a slash is a chat message's form's (`<chat>/<name>`), never a page's
  return [...new Set(names)].filter(n => isQuestionName(n) && !n.includes('/'))
}

/**
 * The `:::form`s in a source by the name they are written with, null for one without; in order, and
 * not those shown in a code fence. For a message's forms, which are named in their chat. Kept: a
 * status asks it of every agent message in every chat, and a message's text never changes.
 */
export const formsIn = byText(5000, (text): readonly { readonly name: string | null; readonly markdown: string }[] => {
  const out: { name: string | null; markdown: string }[] = []
  const walk = (node: MdNode) => {
    if (node.type === 'containerDirective' && node.name === 'form') {
      const attrs = node.attributes ?? {}
      const [start, end] = [node.position?.start?.offset, node.position?.end?.offset]
      out.push({
        name: attrs.name || attrs.id || null,
        markdown: typeof start === 'number' ? text.slice(start, end) : '',
      })
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(parseMarkdown(text))
  return out
})

/** One option of a form's question, as written: `:radio[Label]{name=field value=… recommended other}`. */
export interface FormOption {
  /** the field it sets: its `name` */
  field: string
  /** what it says, as plain text */
  label: string
  /** what it sends: its `value`, else its label ('' for an other-option, which sends what was typed) */
  value: string
  /** a radio, or a checkbox */
  kind: 'radio' | 'checkbox'
  recommended: boolean
  /** an answer not on the list: it sends what the reader types */
  other: boolean
}

/** What a form asks, as written: the question, its options and its buttons. */
export interface FormDetail {
  /** the form's name as written (`form` for one without) */
  name: string
  /** its label (`:::form[…]`), else its first paragraph of text, as plain text; null without either */
  question: string | null
  options: FormOption[]
  /** the labels of its buttons (`:button[…]`); a form without one has a Send button */
  buttons: string[]
  /** written `parked`: set aside, it waits for no one while unanswered */
  parked: boolean
}

/** The text of nodes without the inline blocks in them (a form's inputs). */
const plainText = (nodes: MdNode[]): string =>
  nodes
    .map(n => (n.type === 'textDirective' || n.type === 'leafDirective' ? ' ' : n.children ? plainText(n.children) : (n.value ?? '')))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()

/** What one `:::form` node asks (FormDetail). */
function describeForm(node: MdNode): FormDetail {
  const attrs = node.attributes ?? {}
  const children = node.children ?? []
  const label = children[0]?.data?.directiveLabel ? plainText(children[0].children ?? []) : ''
  const first = children.find(c => c.type === 'paragraph' && !c.data?.directiveLabel && plainText(c.children ?? []))
  const options: FormOption[] = []
  const buttons: string[] = []
  const walk = (n: MdNode) => {
    if (n.type === 'containerDirective' && n.name === 'form' && n !== node) return
    if (n.type === 'textDirective' || n.type === 'leafDirective') {
      const a = n.attributes ?? {}
      const text = toString(n as any).trim()
      if ((n.name === 'radio' || n.name === 'checkbox') && a.name)
        options.push({
          field: a.name,
          label: text || ('other' in a ? 'Other' : ''),
          value: 'other' in a ? '' : (a.value ?? text),
          kind: n.name,
          recommended: 'recommended' in a,
          other: 'other' in a,
        })
      if (n.name === 'button') buttons.push(text || 'Send')
    }
    for (const c of n.children ?? []) walk(c)
  }
  children.forEach(walk)
  return {
    name: attrs.name || attrs.id || 'form',
    question: label || (first ? plainText(first.children ?? []) : null),
    options,
    buttons,
    parked: 'parked' in attrs,
  }
}

/** What each `:::form` in a source asks, in order (not those shown in a code fence). */
export function formDetails(source: string): FormDetail[] {
  return formDetailsIn(parseMarkdown(String(source ?? '')))
}

/** formDetails of a source parsed already. */
function formDetailsIn(tree: MdNode): FormDetail[] {
  const out: FormDetail[] = []
  const walk = (node: MdNode) => {
    if (node.type === 'containerDirective' && node.name === 'form') out.push(describeForm(node))
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return out
}

/** What a page asks: its questions (formNames), its chats (chatNames), what each form asks (formDetails). */
export interface PageAsks {
  questions: string[]
  chats: string[]
  forms: FormDetail[]
}

/**
 * A page's questions, chats and forms, from one parse of its source. The same source is asked again
 * after the config reloads, which a change to a plugin does: its answer is kept.
 */
export const pageAsks = byText(1000, (source): Readonly<PageAsks> => {
  const tree = parseMarkdown(source)
  return { questions: formNamesIn(tree), chats: chatNamesIn(tree), forms: formDetailsIn(tree) }
})

/**
 * `fn` with its answers kept by the text it was asked about, the oldest dropped past `limit`: for
 * what is read from a parse, asked again and again of the same pages and messages. What it answers
 * is shared, never to be changed.
 */
function byText<T>(limit: number, fn: (text: string) => T): (source: string) => T {
  const kept = new Map<string, T>()
  return source => {
    const text = String(source ?? '')
    if (kept.has(text)) return kept.get(text)!
    const value = fn(text)
    if (kept.size >= limit) kept.delete(kept.keys().next().value!)
    kept.set(text, value)
    return value
  }
}

/**
 * The forms in the agent's messages in `chats` (a page's chats, chatNames), by their names there:
 * `<chat>/<name>`, an unnamed one numbered in its chat (Api.message). They are questions of the
 * page as much as its own forms are.
 */
export function messageForms(events: WpEvent[], page: string, chats: string[]): string[] {
  return [...new Set(chats.flatMap(chat => chatForms(events, page, chat).map(f => f.name)))]
}

/**
 * The forms in the agent's messages in one chat, in order: each by its name there (`<chat>/<name>`,
 * or its number), as written, and the message it is in.
 */
export function chatForms(
  events: WpEvent[],
  page: string,
  chat: string,
): { name: string; markdown: string; message: WpEvent }[] {
  const out: { name: string; markdown: string; message: WpEvent }[] = []
  let n = 1
  for (const message of agentMessagesIn(events, page, chat))
    for (const form of formsIn(String(message.data.text ?? ''))) {
      // a name the form block refuses (a colon, a slash) makes no form
      if (form.name && (!isQuestionName(form.name) || form.name.includes('/'))) continue
      out.push({ name: `${chat}/${form.name ?? n++}`, markdown: form.markdown, message })
    }
  return out
}

/**
 * The chats a page shows, by name: every form's own (by the form's name, see formNames), each chat
 * block, `:::chat{name=…}` or `::chat{name=…}`, and each chat block written in a form, named in it:
 * `<form>/<name>` (a bare `::chat` there is the form's own, placed). A chat message (`data.chat`) of
 * any other name is in a chat no longer on the page.
 */
export function chatNames(source: string) {
  return chatNamesIn(parseMarkdown(String(source ?? '')))
}

/** chatNames of a source parsed already. */
function chatNamesIn(tree: MdNode) {
  const names: string[] = formNamesIn(tree)
  // a form without its chat (`chat=false`): no chat of that name
  const without = new Set<string>()
  const walk = (node: MdNode, form: string | null) => {
    if (node.type === 'containerDirective' && node.name === 'form') {
      const attrs = node.attributes ?? {}
      if (attrs.chat === 'false') without.add(attrs.name ?? '')
      form = attrs.name || attrs.id || 'form'
    }
    // `:::chat{name=…}` around what it says, or `::chat{name=…}` alone: a bare chat; in a form, the
    // form's, named in it (its own when it has no name)
    if ((node.type === 'containerDirective' || node.type === 'leafDirective') && node.name === 'chat') {
      const attrs = node.attributes ?? {}
      const written = attrs.name || attrs.id || ''
      names.push(form ? (written ? `${form}/${written}` : form) : written || 'chat')
    }
    for (const child of node.children ?? []) walk(child, form)
  }
  walk(tree, null)
  return [...new Set(names)].filter(name => !without.has(name))
}

/**
 * The form `name` as written on a page: its markdown (the container, fences and all) and the text of
 * the last heading before it, for an answer shown with its question (`workpad thread`). Null when
 * the page has no `:::form` of that name.
 */
export function formSource(source: string, name: string): { heading: string | null; markdown: string } | null {
  const text = String(source ?? '')
  const tree = parseMarkdown(text)
  let heading: string | null = null
  let found: { heading: string | null; markdown: string } | null = null
  const walk = (node: MdNode) => {
    if (found) return
    if (node.type === 'heading') heading = toString(node as any)
    if (node.type === 'containerDirective' && node.name === 'form') {
      const attrs = node.attributes ?? {}
      if ((attrs.name || attrs.id || 'form') === name) {
        const start = node.position?.start?.offset
        const end = node.position?.end?.offset
        found = { heading, markdown: typeof start === 'number' ? text.slice(start, end) : '' }
        return
      }
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return found
}

/**
 * An action as written (the action plugin), with the heading it is under: for a press of `name`
 * with `data`, the container `:::action{name=…}` of that name, or the inline one whose attributes
 * are that data (one per item of a list, the data telling them apart), shown with the item it is in
 * (an `:::item`, else its paragraph or list item). Null when the page has none such.
 */
export function actionSource(
  source: string,
  name: string,
  data: Record<string, unknown>,
): { heading: string | null; markdown: string } | null {
  const text = String(source ?? '')
  const slice = (node: MdNode) => {
    const [start, end] = [node.position?.start?.offset, node.position?.end?.offset]
    return typeof start === 'number' ? text.slice(start, end) : ''
  }
  const RESERVED = ['name', 'compose', 'title', 'id', 'class']
  const same = (attrs: Record<string, string>) => {
    const own = Object.entries(attrs).filter(([k]) => !RESERVED.includes(k))
    return own.length === Object.keys(data).length && own.every(([k, v]) => data[k] === v)
  }
  let heading: string | null = null
  let found: { heading: string | null; markdown: string } | null = null
  const walk = (node: MdNode, around: MdNode[]) => {
    if (found) return
    if (node.type === 'heading') heading = toString(node as any)
    if (node.name === 'action' && node.type.endsWith('Directive') && node.attributes?.name === name) {
      if (node.type === 'containerDirective') return void (found = { heading, markdown: slice(node) })
      if (same(node.attributes ?? {})) {
        const item = around.findLast(n => n.type === 'containerDirective' && n.name === 'item')
        const block = around.findLast(n => ['paragraph', 'listItem', 'tableRow'].includes(n.type))
        return void (found = { heading, markdown: slice(item ?? block ?? node) })
      }
    }
    for (const child of node.children ?? []) walk(child, [...around, node])
  }
  walk(parseMarkdown(text), [])
  return found
}

export interface RenderOptions {
  page: string
  file: string
  /** a block by name, resolved (see blocks.ts) */
  resolve: (name: string) => ResolvedBlock | null
  /** the block for fences no block claims by name; without one they render as plain code */
  code?: ResolvedBlock | null
  /** the name of the block for `> [!TYPE]` alerts (Block.alert), resolved as any; without one they are quotes */
  alert?: string | null
  /** the URL that serves a file on disk, for relative links */
  linkFor?: LinkFor
  /** BaseContext.workpadUrl: the address of `@workpad/<name>`; without it, `/_/<name>` for a file workpad has */
  workpadUrl?: (name: string) => string | null
  /** the plugins' text links (`#12` → an issue), applied to plain text */
  textLinks?: TextLink[]
  /**
   * a message (a comment, a chat message), not a page: raw HTML shows as text, and directives as
   * written (no buttons or forms in a message); code fences (a diagram's too) and text links work as
   * on a page
   */
  message?: boolean
  /** the plugins that compose themselves around blocks (Plugin.compose), by name: a block names them in `compose` */
  composers?: Map<string, NonNullable<Plugin['compose']>>
  /**
   * An agent's message, rendered as a page in the chat `name` (BaseContext.chat): its headings get
   * no ids (the page's own would clash), its islands' ids start with `prefix`, and its unnamed forms
   * are numbered in the chat from `first`.
   */
  chat?: { name: string; first: number; prefix: string }
  /** blocks rendered for a plugin's client (Api.blocks), not a page: its islands' ids start with this */
  prefix?: string
  /**
   * One part of the page, rendered alone (`/<page>/~<part>`, src/parts.ts): `id` as a link names it
   * (`chat:<name>`, `form:<name>`, a heading's anchor). `end`: where the page as written ends in the
   * source, so what the plugins add after it (Plugin.end, the chat every page ends with) is in no
   * section.
   */
  part?: { id: string; end?: number }
}

/** A part the page was asked for (RenderOptions.part): found, with how the header names it, or not, with those the page has. */
export type PartShown = { found: true; label: string } | { found: false; parts: { id: string; label: string }[] }

const nameOf = (node: MdNode, fallback: string): string =>
  node.attributes?.name || node.attributes?.id || fallback

/**
 * A page's parts, in page order: its top-level headings (each a section), its forms, and its chat
 * blocks (a chat in a form is the form's, shown with it). Each with what the reader sees of it.
 */
function partsOf(tree: MdNode, resolve: (name: string) => unknown): { id: string; label: string; node: MdNode }[] {
  const out: { id: string; label: string; node: MdNode }[] = []
  for (const node of tree.children ?? [])
    if (node.type === 'heading' && node.data?.hProperties?.id)
      out.push({ id: node.data.hProperties.id, label: titleWords(node.children ?? [], resolve), node })
  const walk = (node: MdNode) => {
    if (node.type === 'containerDirective' && node.name === 'form') {
      const name = nameOf(node, 'form')
      return void out.push({ id: `form:${name}`, label: `form:${name}`, node })
    }
    if ((node.type === 'containerDirective' || node.type === 'leafDirective') && node.name === 'chat') {
      const name = nameOf(node, 'chat')
      return void out.push({ id: `chat:${name}`, label: `chat:${name}`, node })
    }
    node.children?.forEach(walk)
  }
  walk(tree)
  return out
}

/**
 * The part `id` of a page's tree: a section (its heading, and what follows up to the next heading of
 * its level or higher, or the end of the page as written), a form, or a chat block, which fills
 * what holds it (its `fill`). Null when the page has none such.
 */
function pickPart(
  tree: MdNode,
  { id, end }: { id: string; end?: number },
  resolve: (name: string) => unknown,
): { nodes: MdNode[]; label: string } | null {
  const found = partsOf(tree, resolve).find(p => p.id === id)
  if (!found) return null
  const { node, label } = found
  if (node.type !== 'heading') {
    if (node.name === 'chat') node.attributes = { ...node.attributes, fill: '' }
    return { nodes: [node], label }
  }
  const kids = tree.children ?? []
  const at = kids.indexOf(node)
  let to = at + 1
  while (
    to < kids.length &&
    !(kids[to].type === 'heading' && kids[to].depth <= node.depth) &&
    !(end != null && (kids[to].position?.start?.offset ?? 0) >= end)
  )
    to++
  return { nodes: kids.slice(at, to), label }
}

export interface Island {
  block: string
  client: string
  props: unknown
}

/**
 * Markdown (or an mdast root, rendered as it is) → HTML, with directives and fences handed to
 * blocks. Returns the page's HTML, its first heading, the islands to mount and the blocks'
 * stylesheets.
 */
export async function renderMarkdown(
  source: string | MdNode,
  { page, file, resolve, code = null, alert = null, linkFor, textLinks = [], message = false, composers, chat, prefix, workpadUrl, part }: RenderOptions,
) {
  let nextId = 0
  const islands: Record<string, Island> = {}
  // what is wrong on the page, for whoever wrote it (Rendered.problems): shown above the page, and
  // listed by `workpad check`. Not in a message: nobody there can fix it
  const problems: string[] = []
  const problem = (text: string) => {
    if (!message && !problems.includes(text)) problems.push(text)
  }
  const keyCount: Record<string, number> = {}
  const used = new Map<string, ResolvedBlock>()

  const stringify = (nodes: MdNode[], inline = nodes.length > 0 && nodes.every(n => PHRASING.has(n.type))): string => {
    // inline content (a label, say) is one line: as children of the root, each node would be a block
    // of its own, separated by newlines, which show as spaces
    if (inline) {
      const out = toHast.stringify(
        toHast.runSync({ type: 'root', children: [{ type: 'paragraph', children: nodes }] } as any),
      )
      return out.replace(/^<p>([\s\S]*)<\/p>$/, '$1')
    }
    return toHast.stringify(toHast.runSync({ type: 'root', children: nodes } as any))
  }
  /** Render mdast nodes to HTML. Transforms nested directives first; safe to call twice on the same nodes. */
  const toHtml = async (nodes: MdNode[]) => {
    // inline as written: its directives render as HTML, which is no longer seen as inline (a label's badge)
    const inline = nodes.length > 0 && nodes.every(n => PHRASING.has(n.type))
    await transform({ type: 'root', children: nodes })
    return stringify(nodes, inline)
  }

  /**
   * A block's items (DirectiveContext.items): each `:::item[Title]` container directly in it, its
   * label the title (none: untitled), its content any markdown, headings too. A `:::form` or a
   * `:::details` directly in it is an item as it is: its label the title, the block itself the
   * content. Anything else directly in it shows as an untitled item of its own, and is a problem: a
   * heading or a `---` starts no item. Renders the items once; afterwards the block's children are
   * the items' HTML, so rendering them as they are (Block.html's fallback, defaults()) shows the same.
   */
  async function itemsOf(children: MdNode[]) {
    type Group = { label: MdNode[] | null; body: MdNode[]; block: string | null; loose?: true }
    const groups: Group[] = []
    let loose: Group | null = null
    for (const n of children) {
      if (n.type === 'text' && !String(n.value ?? '').trim()) continue
      // a comment shows nothing: no item of its own
      if (n.type === 'html' && /^\s*<!--[\s\S]*-->\s*$/.test(String(n.value ?? ''))) continue
      if (n.type === 'containerDirective' && n.name === 'item') {
        const { label, children: body } = splitLabel(n)
        groups.push({ label, body, block: null })
        loose = null
      } else if (n.type === 'containerDirective' && ITEM_BLOCKS.has(n.name) && resolve(n.name)) {
        groups.push({ label: splitLabel(n).label, body: [n], block: n.name })
        loose = null
      } else {
        if (!loose) groups.push((loose = { label: null, body: [], block: null, loose: true }))
        loose.body.push(n)
      }
    }
    const taken = new Map<string, number>()
    const items = []
    for (const [i, g] of groups.entries()) {
      // as written, before it renders: for a block that takes it apart (a timeline's `:when`)
      const label = g.label && structuredClone(g.label)
      // its own words, without the inline blocks in it (a badge, a `:when`): the key stays while a status changes
      const text = g.label ? titleWords(g.label, resolve) : null
      // a block's own label renders with it too: the title from a copy
      const title = g.label && (await toHtml(g.block ? structuredClone(g.label) : g.label))
      const base = (text && slugOf(text)) || String(i + 1)
      const n = (taken.get(base) ?? 0) + 1
      taken.set(base, n)
      const html = await toHtml(g.body)
      items.push({
        title,
        text: text || null,
        label,
        html,
        nodes: g.body,
        block: g.block,
        key: n > 1 ? `${base}-${n}` : base,
      })
    }
    children.splice(0, children.length, ...items.map(item => htmlNode(item.html)))
    return { items, loose: groups.some(g => g.loose) }
  }

  /** HTML into the markdown tree, where the rest of the pipeline takes it as it is: the one place it becomes a string. */
  const htmlNode = (markup: Html | string): MdNode => ({ type: 'html', value: String(markup) })

  /**
   * A block's output for one directive or fence: static HTML, or an island around it; then put in
   * what the plugins its `compose` attribute names compose around it (Plugin.compose), in the order
   * written, the first innermost: `{compose=lightbox,window}`. A name no plugin composes is said in
   * place. Not inline blocks, not a block of the composing plugin's own name, not one that renders
   * nothing (left out of a build), and not one that says what's wrong with it instead.
   */
  async function run(block: ResolvedBlock, ctx: any, fallback: () => Promise<Html | string>): Promise<Html> {
    let out = await output(block, ctx, fallback)
    const attrs: Record<string, string> = ctx.attrs ?? {}
    const names = String(attrs.compose ?? '')
      .split(/[\s,]+/)
      .filter(Boolean)
    const shown = String(out).trim()
    if (!names.length || ctx.kind === 'textDirective' || !shown || shown.startsWith('<pre class="wp-error"')) return out
    let open: string | null | undefined
    for (const name of names) {
      if (block.name === name) continue
      const compose = composers?.get(name)
      if (!compose) {
        out = html`<pre class="wp-error">compose: no plugin named "${name}" composes around blocks</pre>
          ${out}`
        continue
      }
      try {
        open ??= block.open?.(ctx) ?? null
        out = raw(String(await compose({ children: out, block: block.name, attrs, label: ctx.label ?? null, open })))
      } catch (err) {
        console.error(`plugin ${name}: compose:`, err)
        out = html`<pre class="wp-error">
plugin "${name}" failed to compose around block "${block.name}": ${(err as Error).message}</pre>`
      }
    }
    return out
  }

  async function output(block: ResolvedBlock, ctx: any, fallback: () => Promise<Html | string>): Promise<Html> {
    used.set(block.name, block)
    try {
      // a block may return a string or an `html` result: either is HTML
      const own = block.html ? await block.html(ctx) : null
      const body = raw(own ?? (await fallback()))
      // the element is span or div, chosen here, never from input
      const tag = raw(ctx.kind === 'textDirective' ? 'span' : 'div')
      if (!block.client) return own != null ? body : html`<${tag} data-block="${ctx.name}">${body}</${tag}>`
      const props = block.props ? await block.props(ctx) : await ctx.defaults()
      const id = `${chat?.prefix ?? prefix ?? ''}${++nextId}`
      islands[id] = { block: block.name, client: block.client, props }
      // stable across re-renders while block + props are unchanged, so the client keeps the mounted island
      const hash = crypto
        .createHash('sha1')
        .update(block.name + '\0' + JSON.stringify(props))
        .digest('hex')
        .slice(0, 12)
      const key = `${hash}-${(keyCount[hash] = (keyCount[hash] ?? 0) + 1)}`
      // an island can carry the id a block asked for (`anchor` attribute: a form's chat), so a link reaches it
      const anchorId = ctx.attrs?.anchor ? html` id="${ctx.attrs.anchor}"` : ''
      const quiet = block.quiet ? raw(' data-wp-quiet') : ''
      return html`<${tag} class="wp-island" data-block="${ctx.name}" data-wp-island="${id}" data-wp-key="${key}"${anchorId}${quiet}>${body}</${tag}>`
    } catch (err) {
      console.error(`block ${block.name}:`, err)
      return html`<pre class="wp-error">block "${block.name}" failed: ${(err as Error).message}</pre>`
    }
  }

  // a page's headings get anchors (#<slug>), as on a forge; a message's don't, so they never clash
  // with the page's own. The slug is the heading's own words (titleWords): a badge or a `:when` in
  // it is not, so a link to it holds while its status changes
  const slugs = new Map<string, number>()
  const anchorHeadings = (node: MdNode) => {
    if (node.type === 'heading') {
      const id = slug(titleWords(node.children ?? [], resolve), slugs)
      // the page's own ids (wp-main, wp-updated) stay its own
      if (id && !id.startsWith('wp-')) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } }
    }
    node.children?.forEach(anchorHeadings)
  }
  /**
   * An inline block that ends a heading (a badge: `### Parser :badge[done]`), or the label of an item
   * or a form (`:::item[Parser :badge[done]]`, TITLED), sits at the title's
   * right, on its first line, the title wrapping beside it: it moves to the heading's start, where a
   * float rises to the first line (at the end it floats on the last, under a title that fills its
   * first). Wrapped as it renders
   * (`wp-title-end`, see `directive`).
   */
  const endTitles = (node: MdNode) => {
    // a heading, and the label of a container whose label is a title: an item's, a form's
    const title =
      node.type === 'heading'
        ? node
        : node.type === 'containerDirective' && TITLED.has(node.name) && node.children?.[0]?.data?.directiveLabel
          ? node.children[0]
          : null
    if (title?.children?.length) {
      const kids = title.children
      let at = kids.length - 1
      while (at > 0 && kids[at].type === 'text' && !kids[at].value?.trim()) at--
      const end = kids[at]
      if (at > 0 && end.type === 'textDirective' && resolve(end.name)) {
        end.data = { ...end.data, titleEnd: true }
        kids.splice(at, 1)
        kids.unshift(end)
        // the space it ended after goes with it
        const last = kids[kids.length - 1]
        if (last?.type === 'text' && last.value) last.value = last.value.replace(/\s+$/, '')
      }
    }
    node.children?.forEach(endTitles)
  }
  const parse = (src: string) => {
    const tree = parseMarkdown(String(src ?? ''))
    if (message) asText(tree)
    else if (!chat) anchorHeadings(tree)
    if (!message) endTitles(tree)
    rewriteLinks(tree, file, linkFor)
    linkText(tree, textLinks)
    return tree
  }
  const markdown = async (src: string) => toHtml(parse(src).children ?? [])
  const inline = async (src: string) => (await markdown(src)).trim().replace(/^<p>([\s\S]*)<\/p>$/, '$1')
  const fileUrl = (src: string) => addressOf(src, file, linkFor)
  // the ids blocks asked for (BaseContext.anchor), and for a repeat of each, the last number given
  const anchors = new Map<string, number>()
  const anchor = (type: string, name: string, { numbered = false } = {}): string | null => {
    if (!name || message) return null
    // in a chat message, under its chat, as its forms are named: never one of the page's
    if (chat && !name.startsWith(`${chat.name}/`)) name = `${chat.name}/${name}`
    const base = `${type}:${name}`
    if (!anchors.has(base)) {
      anchors.set(base, 0)
      return base
    }
    if (!numbered) return null
    let n = anchors.get(base)!
    let id: string
    do id = `${base}-${++n}`
    while (anchors.has(id))
    anchors.set(base, n)
    anchors.set(id, 0)
    return id
  }
  // in a message, the chat it is in; its unnamed forms take the next number there
  let unnamed = chat?.first ?? 1
  const inChat = chat ? { name: chat.name, next: () => unnamed++ } : null
  const base = {
    page,
    file,
    dir: path.dirname(file),
    parseAttrs,
    toHtml,
    toString,
    markdown,
    inline,
    fileUrl,
    workpadUrl: (name: string) => (workpadUrl ? workpadUrl(name) : isWorkpadFile(name) ? `/_/${name}` : null),
    anchor,
    chat: inChat,
    problem,
  }

  /**
   * Attributes a block doesn't read (Block.attrs), when it says which it does: a typo, or one from
   * another block (`wide` on a grid). Those every block takes: `compose` and the composers' own names
   * (and `title`, a window's label), `id`, `class`. A block composed is left be: its composers read
   * attributes of their own (`wide`, `height`).
   */
  function unread(block: ResolvedBlock, attrs: Record<string, unknown> | undefined, written: string) {
    // composed (a window around it): the composers read what they read
    if (!block.attrs || (attrs && 'compose' in attrs)) return
    const unknown = Object.keys(attrs ?? {}).filter(
      k => !block.attrs!.includes(k) && !['compose', 'title', 'id', 'class'].includes(k) && !composers?.has(k),
    )
    for (const k of unknown) problem(`\`${written}\` doesn't read \`${k}\`: it does nothing there`)
  }

  /**
   * Before rendering, what only the whole tree shows: a form's input outside any form or action (a container
   * inside the form one colon short closes it early: what follows shows, and sends nothing), and the
   * links to an anchor on this page (checked once the page is rendered).
   */
  const links: string[] = []
  function survey(node: MdNode, inForm: boolean) {
    const form = resolve('form')
    for (const child of node.children ?? []) {
      if (child.type === 'link' && typeof child.url === 'string' && child.url.startsWith('#')) links.push(child.url)
      // an action around inputs sends them as a form does (the action plugin)
      const within =
        inForm || (child.type === 'containerDirective' && (child.name === 'form' || child.name === 'action'))
      if (child.type === 'textDirective' && !within && form && child.name !== 'form') {
        const block = resolve(child.name)
        if (block && block.source === form.source)
          problem(
            `\`:${child.name}\` is outside any form: it shows, and sends nothing. A block inside the form needs fewer colons than the form (\`::::form\` around \`:::details\`)`,
          )
      }
      survey(child, within)
    }
  }

  async function directive(node: MdNode, quoted = false): Promise<MdNode> {
    const { label, children } = splitLabel(node)
    // a message has no directives: no buttons or forms in it, so they show as written; the alerts'
    // block takes quotes, never a directive of its name
    const found = message ? null : resolve(node.name)
    const block = found && !!found.alerts !== quoted ? null : found
    if (!block) {
      // written as a block (a container, a line, or inline with a label or attributes): a block
      // nobody brings. Not `10:30` or `e.g.:x`, which only look like one
      if (node.type === 'containerDirective' && node.name === 'item')
        problem(
          '`:::item` is an item of a grid, tabs or a timeline, directly inside one: it shows its content as it is here. The block around items takes one colon more than they do (`::::grid` around `:::item`)',
        )
      else if (node.type !== 'textDirective' || label || Object.keys(node.attributes ?? {}).length)
        problem(
          `no block \`${MARKER[node.type]}${node.name}\` here: it shows its content as it is. \`workpad docs\` lists the blocks`,
        )
      if (node.type === 'textDirective') return { type: 'text', value: literalDirective(node, label) }
      // an unknown directive still shows its content: a typo never breaks the page
      const labelHtml = label && html`<p class="wp-label"><strong>${raw(await toHtml(label))}</strong></p>`
      return htmlNode(
        html`<div class="wp-unknown" data-directive="${node.name}">${labelHtml}${raw(await toHtml(children))}</div>`,
      )
    }
    unread(block, node.attributes, `${MARKER[node.type]}${node.name}`)
    const labelHtml = label ? await toHtml(label) : null
    let defaults: Promise<Record<string, unknown>> | undefined
    // rendered once: afterwards the children are the items' HTML (itemsOf)
    let split: ReturnType<typeof itemsOf> | undefined
    const itemsOnce = async () => (await (split ??= itemsOf(children))).items
    const ctx = {
      ...base,
      kind: node.type,
      name: node.name,
      attrs: { ...node.attributes },
      label: labelHtml,
      labelText: label ? toString({ type: 'root', children: label } as any) : null,
      children,
      source: node.type === 'containerDirective' ? ((node.data?.source as string | undefined) ?? null) : null,
      node,
      // what is outside an item is a problem for a block that takes items, not for one whose
      // client gets them only by default (defaults())
      items: async () => {
        const { items, loose } = await (split ??= itemsOf(children))
        if (loose)
          problem(
            `\`:::${node.name}\` takes its items as \`:::item[Title]\` containers (the block one colon more: \`::::${node.name}\`): what is outside one shows as an untitled item, and a heading or a \`---\` starts none`,
          )
        return items
      },
      defaults: () =>
        (defaults ??= (async () => {
          // the items before the content: rendering them makes the children their HTML (itemsOf)
          const list = (await itemsOnce()).map(({ nodes: _, label: _label, ...item }) => item)
          return {
            name: node.name,
            attrs: { ...node.attributes },
            label: labelHtml,
            html: await toHtml(children),
            items: list,
          }
        })()),
    }
    const out = await run(block, ctx, () => toHtml(children))
    // one that ended a heading: at its right (endTitles)
    return htmlNode(node.data?.titleEnd ? html`<span class="wp-title-end">${raw(String(out))}</span>` : out)
  }

  async function fence(node: MdNode): Promise<MdNode> {
    const lang: string | null = node.lang || null
    const plain = async () => html`<pre><code${lang && html` class="language-${lang}"`}>${node.value}</code></pre>`
    // a fence goes to the block of its language only if that block takes fences: ```text is code,
    // not the text field of the same name
    const named = lang ? resolve(lang) : null
    const attrs = parseAttrs(node.meta)
    // or to a block it names as a bare attribute, when that block takes such fences: ```js live
    const flag = named?.fences
      ? null
      : (Object.keys(attrs)
          .filter(word => attrs[word] === '')
          .map(word => resolve(word))
          .find(b => b?.flag) ?? null)
    if (flag) delete attrs[flag.name]
    const block = (named?.fences ? named : null) || flag || code
    if (!block) return htmlNode(await plain())
    const name = flag ? flag.name : code && block === code && lang !== code.name ? code.name : lang
    if (named?.fences || flag) unread(block, attrs, flag ? `\`\`\`${lang} ${flag.name}` : `\`\`\`${lang}`)
    const ctx = {
      ...base,
      kind: 'fence',
      name,
      lang,
      attrs,
      text: node.value,
      node,
      defaults: async () => ({ name, attrs, text: node.value }),
    }
    return htmlNode(await run(block, ctx, plain))
  }

  async function transform(parent: MdNode) {
    const kids = parent.children
    if (!kids) return
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i]
      if (DIRECTIVES.has(node.type)) kids[i] = await directive(node)
      else if (node.type === 'code') kids[i] = await fence(node)
      else if (node.type === 'blockquote' && alert && !message && alertOf(node)) kids[i] = await directive(alertOf(node)!(alert), true)
      else await transform(node)
    }
  }

  const tree = typeof source === 'string' ? parse(source) : source
  const h1 = tree.children?.find(n => n.type === 'heading' && n.depth === 1)
  const title = h1 ? titleText(h1.children ?? []) || null : null
  // one part of the page: only it renders; one it doesn't have, nothing, with the parts it has
  let shown: PartShown | undefined
  if (part) {
    const picked = pickPart(tree, part, resolve)
    if (!picked) {
      const parts = partsOf(tree, resolve).map(({ id, label }) => ({ id, label }))
      return { html: '', title, islands, styles: [] as string[], problems, part: { found: false, parts } as PartShown }
    }
    tree.children = picked.nodes
    shown = { found: true, label: picked.label }
  }
  if (!message && !chat) survey(tree, false)
  await transform(tree)
  const out = stringify(tree.children ?? [])
  // a link to a place on this page that isn't there; a chat message's (#message:) are drawn later.
  // Not in a part alone: the rest of the page is there, just not shown
  if (links.length && !part) {
    const ids = anchorsOf(String(out)).map(a => a.id)
    for (const url of links) {
      let id = url.slice(1)
      try {
        id = decodeURIComponent(id)
      } catch {
        /* as written */
      }
      if (id && !id.startsWith('message:') && !ids.includes(id))
        problem(`a link to \`${url}\`, which this page doesn't have${nearest(id, ids)}`)
    }
  }
  // blocks of one plugin can share a stylesheet (the form and its fields): linked once
  const styles = [...new Set([...used.values()].map(t => t.style).filter((s): s is string => !!s))]
  return { html: out, title, islands, styles, problems, part: shown }
}
