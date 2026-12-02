// What a live block shows: the value its script returns, as HTML for its frame. `table(rows)` and
// `number(value)` are in the script's scope and return a view; anything else it returns shows as
// text. Plain functions of their input, run in the frame (frame.ts) and in the tests alike.

export interface TableView {
  view: 'table'
  rows: unknown[]
  columns: string[] | null
}

export interface NumberView {
  view: 'number'
  value: unknown
  label: string | null
  /** the values before it (the last one compared), or the change itself */
  trend: number[] | number | null
}

export type View = TableView | NumberView

/** `table(rows, { columns })`: a row per item, a column per key (all of them, in the order they come, unless `columns` says which). */
export function table(rows: unknown, options: { columns?: string[] } = {}): TableView {
  if (!Array.isArray(rows)) throw new TypeError(`table(rows): rows is a list, not ${describe(rows)}`)
  const columns = options.columns
  if (columns != null && (!Array.isArray(columns) || !columns.every(c => typeof c === 'string')))
    throw new TypeError('table(rows, { columns }): columns is a list of keys')
  return { view: 'table', rows, columns: columns ?? null }
}

/** `number(value, { label, trend })`: one value, large, with how it moved: `trend` the values before it, or the change. */
export function number(value: unknown, options: { label?: string; trend?: number[] | number } = {}): NumberView {
  const trend = options.trend
  if (trend != null && typeof trend !== 'number' && !(Array.isArray(trend) && trend.every(t => typeof t === 'number')))
    throw new TypeError('number(value, { trend }): trend is the values before it, or the change, as numbers')
  return { view: 'number', value, label: options.label ?? null, trend: trend ?? null }
}

const describe = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v)

export const escape = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const isView = (v: unknown): v is View =>
  !!v && typeof v === 'object' && ((v as View).view === 'table' || (v as View).view === 'number')

/** A cell's text: a string or number as it is, nothing for null, anything else as JSON. */
function cell(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v)
  return JSON.stringify(v)
}

/** The rows' keys, in the order they first come; a row that is no object is one `value`. */
function columnsOf(rows: unknown[]): string[] {
  const seen = new Set<string>()
  for (const row of rows)
    if (row && typeof row === 'object' && !Array.isArray(row)) for (const k of Object.keys(row)) seen.add(k)
    else seen.add('value')
  return [...seen]
}

const field = (row: unknown, key: string) =>
  row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>)[key] : key === 'value' ? row : undefined

/** `1,234`, `-3`: a number as the reader's locale writes it. */
const formatted = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : cell(v))

function renderTable(t: TableView, before: ReadonlySet<string> | null, keys: Set<string>): string {
  if (!t.rows.length) return '<p class="empty">no rows</p>'
  const columns = t.columns ?? columnsOf(t.rows)
  const head = columns.map(c => `<th>${escape(c)}</th>`).join('')
  const body = t.rows
    .map(row => {
      const key = JSON.stringify(row) ?? ''
      keys.add(key)
      // a row that wasn't there the last time it showed lights up
      const changed = before && !before.has(key) ? ' class="changed"' : ''
      return `<tr${changed}>${columns.map(c => `<td>${escape(cell(field(row, c)))}</td>`).join('')}</tr>`
    })
    .join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

function renderNumber(n: NumberView): string {
  const value = `<div class="value">${escape(formatted(n.value))}</div>`
  const label = n.label ? `<div class="label">${escape(n.label)}</div>` : ''
  let trend = ''
  const previous = Array.isArray(n.trend) ? n.trend.at(-1) : null
  const delta =
    typeof n.trend === 'number' ? n.trend : previous != null && typeof n.value === 'number' ? n.value - previous : null
  if (delta != null) {
    const way = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
    const mark = delta > 0 ? '▲' : delta < 0 ? '▼' : '–'
    const amount = delta > 0 ? `+${delta.toLocaleString()}` : delta < 0 ? `−${(-delta).toLocaleString()}` : '0'
    trend = `<span class="trend ${way}" title="${escape(way === 'flat' ? 'unchanged' : way)}">${mark} ${amount}</span>`
  }
  return `<div class="number"><div class="line">${value}${trend}</div>${label}</div>`
}

/**
 * What a script returned, as HTML: a view drawn, a string as text, anything else as JSON. `before`:
 * the keys of the rows shown the last time (null the first time), so a row that is new lights up;
 * returns the keys of the rows shown now.
 */
export function render(value: unknown, before: ReadonlySet<string> | null = null): { html: string; keys: Set<string> } {
  const keys = new Set<string>()
  if (isView(value)) {
    const html = value.view === 'table' ? renderTable(value, before, keys) : renderNumber(value)
    return { html, keys }
  }
  if (value === undefined) return { html: '<p class="empty">the script returned nothing</p>', keys }
  if (typeof value === 'string') return { html: `<p class="text">${escape(value)}</p>`, keys }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null)
    return { html: `<p class="text">${escape(String(value))}</p>`, keys }
  let json: string
  try {
    json = JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    json = String(value)
  }
  return { html: `<pre class="text">${escape(json)}</pre>`, keys }
}

/** An error as the frame shows it: its message, where the script went wrong. */
export function renderError(err: unknown): string {
  const message = err instanceof Error ? `${err.name === 'Error' ? '' : `${err.name}: `}${err.message}` : String(err)
  return `<pre class="error" role="alert">${escape(message)}</pre>`
}
