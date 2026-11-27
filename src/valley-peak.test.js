import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizePeak, valleyWindowsFromPeak } from './valley-peak.js'
import { normalizeWindows, valleyState } from './valley-window.js'

const SHANGHAI = 'Asia/Shanghai'

/** The peak sheet the running cost-meter keeps for DeepSeek's discount policy. */
const deepseekPeak = {
  enabled: true,
  windows: [
    { start: 1, end: 4 },
    { start: 6, end: 10 },
  ],
  schedule: 'deepseek',
  holidays: ['2026-10-01', '2026-10-02'],
}

/** True when the wall-clock instant is inside one of the recurring windows. */
function inValley(windows, text, zone = SHANGHAI) {
  return valleyState(Date.parse(text), normalizeWindows(windows), zone) !== null
}

test('normalizePeak defaults the schedule to deepseek and keeps holidays', () => {
  const peak = normalizePeak({ enabled: true, windows: [{ start: 1, end: 4 }] })
  assert.equal(peak.schedule, 'deepseek')
  assert.equal(peak.holidays.length, 0)
  const withHolidays = normalizePeak(deepseekPeak)
  assert.deepEqual(withHolidays.holidays, ['2026-10-01', '2026-10-02'])
})

test('normalizePeak drops holidays for schedules that ignore them', () => {
  for (const schedule of ['daily', 'utc-weekdays', 'ollama', 'volcengine']) {
    const peak = normalizePeak({ enabled: true, schedule, windows: [{ start: 1, end: 4 }], holidays: ['2026-10-01'] })
    assert.deepEqual(peak.holidays, [], schedule)
  }
})

test('normalizePeak falls back to the ollama preset when no windows are given', () => {
  const peak = normalizePeak({ enabled: true, schedule: 'ollama' })
  assert.deepEqual(peak.windows, [{ start: 12, end: 18 }])
})

test('a deepseek peak sheet becomes weekday gaps plus an all-day weekend window', () => {
  const { windows, zone, schedule, holidayDays } = valleyWindowsFromPeak(deepseekPeak)
  assert.equal(zone, SHANGHAI)
  assert.equal(schedule, 'deepseek')
  assert.deepEqual(holidayDays, ['2026-10-01', '2026-10-02'])
  assert.deepEqual(windows, [
    { start: '00:00', end: '09:00', weekdays: [1, 2, 3, 4, 5] },
    { start: '12:00', end: '14:00', weekdays: [1, 2, 3, 4, 5] },
    { start: '18:00', end: '00:00', weekdays: [1, 2, 3, 4, 5] },
    { start: '00:00', end: '00:00', weekdays: [6, 7] },
    { start: '00:00', end: '00:00', weekdays: [], dates: ['2026-10-01', '2026-10-02'] },
  ])
  normalizeWindows(windows)
})

test('a holiday is off-peak all day and does not repeat the next week', () => {
  const { windows } = valleyWindowsFromPeak(deepseekPeak)
  // 2026-10-01 is a Thursday, so its 10:00 Beijing hour is a peak hour on an
  // ordinary Thursday; the holiday list is what makes it a valley.
  assert.equal(inValley(windows, '2026-10-01T02:00:00.000Z'), true) // 10:00 Beijing, holiday
  assert.equal(inValley(windows, '2026-10-02T05:00:00.000Z'), true) // 13:00 Beijing, second holiday
  // The following Thursday is an ordinary workday again: only the gaps are valley.
  assert.equal(inValley(windows, '2026-10-08T02:00:00.000Z'), false)
  // And the day before the holiday keeps its weekday rules.
  assert.equal(inValley(windows, '2026-09-30T02:00:00.000Z'), false)
})

test('a holiday list is deduplicated and drops values a date window cannot express', () => {
  const { holidayDays } = valleyWindowsFromPeak({
    ...deepseekPeak,
    holidays: ['2026-10-02', '2026-10-01', '2026-10-02', 'not-a-date', ''],
  })
  assert.deepEqual(holidayDays, ['2026-10-01', '2026-10-02'])
})

test('the derived windows really exclude the peak hours', () => {
  const { windows } = valleyWindowsFromPeak(deepseekPeak)
  // 2026-11-18 is a Wednesday: 02:00Z = 10:00 Beijing, inside the 09:00-12:00 peak.
  assert.equal(inValley(windows, '2026-11-18T02:00:00.000Z'), false)
  assert.equal(inValley(windows, '2026-11-18T06:00:00.000Z'), false) // 14:00 Beijing, inside 14:00-18:00
  assert.equal(inValley(windows, '2026-11-18T05:00:00.000Z'), true) // 13:00 Beijing, the midday gap
  assert.equal(inValley(windows, '2026-11-18T09:30:00.000Z'), false) // 17:30 Beijing, still inside 14:00-18:00
  assert.equal(inValley(windows, '2026-11-18T20:00:00.000Z'), true) // 04:00 Beijing Thursday
})

test('the weekend is a valley for the whole day', () => {
  const { windows } = valleyWindowsFromPeak(deepseekPeak)
  // 2026-11-21 is a Saturday; every instant is off-peak that day.
  assert.equal(inValley(windows, '2026-11-21T02:00:00.000Z'), true) // 10:00 Beijing, a peak hour on weekdays
  assert.equal(inValley(windows, '2026-11-21T06:00:00.000Z'), true) // 14:00 Beijing Saturday
  assert.equal(inValley(windows, '2026-11-20T23:00:00.000Z'), true) // 07:00 Beijing Saturday
  assert.equal(inValley(windows, '2026-11-22T02:00:00.000Z'), true) // 10:00 Beijing Sunday
})

test('a utc-weekdays schedule keeps the UTC frame and the UTC weekend', () => {
  const { windows, zone, holidaysIgnored } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'utc-weekdays',
    windows: [{ start: 1, end: 4 }],
    holidays: ['2026-10-01'],
  })
  assert.equal(zone, 'UTC')
  assert.equal(holidaysIgnored, 0)
  assert.deepEqual(windows, [
    { start: '00:00', end: '01:00', weekdays: [1, 2, 3, 4, 5] },
    { start: '04:00', end: '00:00', weekdays: [1, 2, 3, 4, 5] },
    { start: '00:00', end: '00:00', weekdays: [6, 7] },
  ])
  // 2026-11-18 02:00Z is a Wednesday inside the UTC peak.
  assert.equal(inValley(windows, '2026-11-18T02:00:00.000Z', 'UTC'), false)
  assert.equal(inValley(windows, '2026-11-18T05:00:00.000Z', 'UTC'), true)
})

test('a daily schedule plans every day of the week', () => {
  const { windows } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'daily',
    windows: [{ start: 1, end: 4 }],
  })
  assert.deepEqual(windows, [
    { start: '00:00', end: '09:00', weekdays: [] },
    { start: '12:00', end: '00:00', weekdays: [] },
  ])
  // Saturday is not special under `daily`: 10:00 Beijing stays peak.
  assert.equal(inValley(windows, '2026-11-21T02:00:00.000Z'), false)
})

test('peak pricing switched off makes the whole day a valley', () => {
  const { windows } = valleyWindowsFromPeak({ enabled: false })
  assert.deepEqual(windows, [{ start: '00:00', end: '00:00', weekdays: [] }])
  assert.equal(inValley(windows, '2026-11-18T02:00:00.000Z'), true)
})

test('an empty peak list makes the whole day a valley', () => {
  const { windows } = valleyWindowsFromPeak({ enabled: true, schedule: 'daily', windows: [] })
  assert.deepEqual(windows, [{ start: '00:00', end: '00:00', weekdays: [] }])
})

test('a peak window that crosses midnight is inverted correctly', () => {
  const { windows } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'daily',
    windows: [{ start: 22, end: 2 }],
  })
  // 22:00-02:00 UTC is 06:00-10:00 Beijing, so the valley is 00:00-06:00 and 10:00-24:00.
  assert.deepEqual(windows, [
    { start: '00:00', end: '06:00', weekdays: [] },
    { start: '10:00', end: '00:00', weekdays: [] },
  ])
  assert.equal(inValley(windows, '2026-11-18T04:00:00.000Z'), true) // 12:00 Beijing, outside the 06:00-10:00 peak
  assert.equal(inValley(windows, '2026-11-18T23:00:00.000Z'), false) // 07:00 Beijing Thursday, inside it
})

test('overlapping peak windows are merged before inverting', () => {
  const { windows } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'daily',
    windows: [
      { start: 1, end: 6 },
      { start: 4, end: 8 },
    ],
  })
  // 01:00-08:00 UTC is 09:00-16:00 Beijing: a single peak block.
  assert.deepEqual(windows, [
    { start: '00:00', end: '09:00', weekdays: [] },
    { start: '16:00', end: '00:00', weekdays: [] },
  ])
})

test('a peak that covers the whole day leaves no valley window', () => {
  const { windows } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'daily',
    windows: [{ start: 0, end: 24 }],
  })
  assert.deepEqual(windows, [])
})

test('fractional peak hours are honoured', () => {
  const { windows } = valleyWindowsFromPeak({
    enabled: true,
    schedule: 'daily',
    windows: [{ start: 1.5, end: 2.25 }],
  })
  // 01:30-02:15 UTC is 09:30-10:15 Beijing.
  assert.deepEqual(windows, [
    { start: '00:00', end: '09:30', weekdays: [] },
    { start: '10:15', end: '00:00', weekdays: [] },
  ])
})