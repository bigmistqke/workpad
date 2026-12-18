/**
 * Says when a chat's messages were written: a time of day per message and a divider per new day.
 *
 * When a chat's messages were written, as the chat says it: each message its time of day (`09:14`),
 * and a divider where a new day starts, named as short as it can be: Today, Yesterday, the weekday
 * within the past week, the date this year, the date with its year before that. In English, as all
 * of workpad's interface is, on a 24-hour clock, in the reader's own time zone; the moment itself is
 * the event's `ts`, stamped by the server.
 */

/** The language and clock the chat writes times in: English, 24-hour, whatever the browser's locale. */
export const LOCALE = 'en-GB'

/** The day a moment falls on, in the reader's time zone: equal for two moments on the same day. */
export function dayOf(at: Date): string {
  return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`
}

/** Whole days from `at`'s day to `now`'s, by the calendar (not 24-hour spans): yesterday is 1. */
function daysBefore(at: Date, now: Date): number {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((start(now) - start(at)) / 86_400_000)
}

/** A message's time of day: `09:14` (`9:14 AM` for a locale that counts to 12). */
export function clock(at: Date, locale = LOCALE): string {
  const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
  const hour = cycle === 'h23' || cycle === 'h24' ? '2-digit' : 'numeric'
  return new Intl.DateTimeFormat(locale, { hour, minute: '2-digit' }).format(at)
}

/** The full date and time, for a time's tooltip. */
export function fullTime(at: Date, locale = LOCALE): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short' }).format(at)
}

/** A day divider's label: Today, Yesterday, Monday, Tue 3 Sep, 3 Sep 2025 . */
export function dayLabel(at: Date, now: Date, locale = LOCALE): string {
  const days = daysBefore(at, now)
  if (days === 0 || days === 1) {
    // "today", "yesterday" in the locale's words, with a capital where the label starts
    const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')
    return word.charAt(0).toLocaleUpperCase(locale) + word.slice(1)
  }
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(at)
  if (at.getFullYear() === now.getFullYear())
    return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(at)
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(at)
}

/**
 * Where the days change in a list of moments: for each, the day it starts (its divider's key), or
 * null when it is on the same day as the one before. One without a moment (still being sent) starts
 * none and is passed over. A chat all of today has none: today goes without saying until an
 * earlier day is there to tell it from.
 */
export function dayStarts(moments: (Date | null)[], now = new Date()): (string | null)[] {
  const today = dayOf(now)
  if (moments.every(at => !at || dayOf(at) === today)) return moments.map(() => null)
  let last: string | null = null
  return moments.map(at => {
    if (!at) return null
    const day = dayOf(at)
    if (day === last) return null
    last = day
    return day
  })
}
