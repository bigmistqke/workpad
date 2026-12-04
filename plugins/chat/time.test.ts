import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clock, dayLabel, dayStarts } from './time.ts'

// Wednesday 2 December 2026, mid-afternoon, local time
const now = new Date(2026, 11, 2, 15, 30)
const at = (month: number, day: number, hour = 10, year = 2026) => new Date(year, month, day, hour, 5)

test('a day is named as short as it can be: today, yesterday, the weekday, the date, with its year', () => {
  assert.equal(dayLabel(at(11, 2, 0), now, 'en-GB'), 'Today')
  assert.equal(dayLabel(at(11, 1, 23), now, 'en-GB'), 'Yesterday')
  assert.equal(dayLabel(at(10, 30), now, 'en-GB'), 'Monday')
  assert.equal(dayLabel(at(10, 26), now, 'en-GB'), 'Thursday')
  assert.equal(dayLabel(at(10, 25), now, 'en-GB'), 'Wed 25 Nov')
  assert.equal(dayLabel(at(11, 31, 10, 2025), now, 'en-GB'), '31 Dec 2025')
})

test('by the calendar, not 24 hours: last night is yesterday; in English whatever the browser says', () => {
  assert.equal(dayLabel(new Date(2026, 11, 1, 23, 59), new Date(2026, 11, 2, 0, 1)), 'Yesterday')
  assert.equal(dayLabel(at(10, 25), now), 'Wed 25 Nov')
  assert.equal(clock(new Date(2026, 11, 2, 18, 44)), '18:44')
})

test("a message's time of day, as the locale writes it", () => {
  assert.equal(clock(new Date(2026, 11, 2, 9, 4), 'en-GB'), '09:04')
  assert.match(clock(new Date(2026, 11, 2, 21, 4), 'en-US'), /^9:04\sPM$/)
})

test('a divider where the day changes, and before the first; one still being sent starts none', () => {
  const starts = dayStarts([at(11, 1, 9), at(11, 1, 16), null, at(11, 2, 8), at(11, 2, 9)], at(11, 2, 12))
  assert.deepEqual(
    starts.map(s => s !== null),
    [true, false, false, true, false],
  )
})

test('a chat all of today has no divider: Today only shows after an earlier day', () => {
  assert.deepEqual(dayStarts([at(11, 2, 8), null, at(11, 2, 9)], at(11, 2, 12)), [null, null, null])
})
