/** A block's version id, `<anchor>@<hash>`, apart from the parser: a plugin's migration step names one without loading markdown. */

/** The version of a block named `anchor` whose markdown, as written, is `text` (set.ts, versionsOf). */
export function blockVersion(anchor: string, text: string): string {
  return `${anchor}@${shortHash(text)}`
}

/** FNV-1a of `text`, six hex digits: enough to tell one version of a block from another. */
function shortHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6)
}
