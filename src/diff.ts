/**
 * A unified diff of two texts, for `--dry-run`: what a command would change, without writing it.
 */

type Op = { op: ' ' | '-' | '+'; line: string }

/** The lines of `a` and `b` as a script of kept, removed and added lines (longest common subsequence). */
function script(a: string[], b: string[]): Op[] {
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const out: Op[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ op: ' ', line: a[i++] })
      j++
    } else if (j < b.length && (i === a.length || lcs[i][j + 1] > lcs[i + 1][j])) out.push({ op: '+', line: b[j++] })
    else out.push({ op: '-', line: a[i++] })
  }
  return out
}

/** `a` to `b` as a unified diff under the header `label` (empty when they are the same). */
export function unifiedDiff(label: string, a: string, b: string, context = 3): string {
  if (a === b) return ''
  const ops = script(a === '' ? [] : a.split('\n'), b === '' ? [] : b.split('\n'))
  const out = [`--- ${label}`, `+++ ${label}`]
  const near = ops.map((_, k) => ops.some((o, m) => o.op !== ' ' && Math.abs(m - k) <= context))
  let k = 0
  while (k < ops.length) {
    if (!near[k]) {
      k++
      continue
    }
    let end = k
    while (end < ops.length && near[end]) end++
    const hunk = ops.slice(k, end)
    const before = ops.slice(0, k).filter(o => o.op !== '+').length
    const after = ops.slice(0, k).filter(o => o.op !== '-').length
    const oldN = hunk.filter(o => o.op !== '+').length
    const newN = hunk.filter(o => o.op !== '-').length
    out.push(`@@ -${before + (oldN ? 1 : 0)},${oldN} +${after + (newN ? 1 : 0)},${newN} @@`)
    for (const o of hunk) out.push(o.op + o.line)
    k = end
  }
  return out.join('\n')
}
