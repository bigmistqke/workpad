// Anchors: what a link's `#…` goes to on a page. A heading's id is its slug, as GitHub and GitLab
// make it (`#open-questions`); a block's is `<type>:<name>` (`#form:logger`, `#chat:notes`,
// `#step:intro`), given out while the page renders (BaseContext.anchor). A slug never holds a colon,
// so the two never meet; ids starting `wb-` are the page's own.
import { html, type Html } from './html.ts'

/** Text as a forge makes it an anchor, without numbering repeats: lowercased, punctuation dropped, spaces as hyphens. */
export const slugText = (text: string): string =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')

/** What a block shows in place of its id when the page has one of that type and name already. */
export const anchorTaken = (type: string, name: string): Html =>
  html`<p class="wb-error" role="note">
    another ${type} on this page is named "${name}" already: links to #${type}:${name} go to that one
  </p>`
