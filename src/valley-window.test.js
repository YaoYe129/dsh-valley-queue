import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clockText, formatLocal, nextValleyStart, normalizeWindows, parseClock, valleyState, wallTimeToUtc, zoneClock,
} from './valley-window.js'

const SHANGHAI = 'Asia/Shanghai'
const NEW_YORK = 'America/New_York'
const deepseek = normalizeWindows([{ start: '00:30', end: '08:30' }])

/** ISO text of one instant, for readable assertions. */
const iso = ms => new Date(ms).toISOString()

test('parses clock times and rejects malformed text', () => {
  assert.deepEqual(parseClock('00:30'), { hour: 0, minute: 30, second: 0 })
  assert.deepEqual(parseClock('8:05:09'), { hour: 8, minute: 5, second: 9 })
  assert.equal(clockText({ hour: 0, minute: 30 }), '00:30')
  assert.throws(() => parseClock('24:00'), /out of range/)
  assert.throws(() => parseClock('00:60'), /out of range/)
  assert.throws(() => parseClock('midnight'), /invalid clock time/)
})

test('reads Shanghai wall-clock fields', () => {
  const clock = zoneClock(Date.parse('2026-11-17T07:15:39Z'), SHANGHAI)
  assert.deepEqual(clock, { year: 2026, month: 11, day: 17, hour: 15, minute: 15, second: 39, weekday: 2 })
  assert.equal(formatLocal(Date.parse('2026-11-17T16:30:00Z'), SHANGHAI), '2026-11-18 00:30:00 (Asia/Shanghai)')
})

test('finds the next valley start from the afternoon', () => {
  const next = nextValleyStart(Date.parse('2026-11-17T07:15:39Z'), deepseek, SHANGHAI)
  assert.equal(iso(next.start), '2026-11-17T16:30:00.000Z')
})

test('detects the valley window across midnight', () => {
  const now = Date.parse('2026-11-17T18:00:00Z')
  const current = valleyState(now, deepseek, SHANGHAI)
  assert.equal(iso(current.start), '2026-11-17T16:30:00.000Z')
  assert.equal(iso(current.end), '2026-11-18T00:30:00.000Z')
  const next = nextValleyStart(now, deepseek, SHANGHAI)
  assert.equal(iso(next.start), '2026-11-18T16:30:00.000Z')
  assert.equal(valleyState(Date.parse('2026-11-17T12:00:00Z'), deepseek, SHANGHAI), null)
})

test('a window whose end precedes its start crosses midnight', () => {
  const night = normalizeWindows([{ start: '22:00', end: '06:00' }])
  const current = valleyState(Date.parse('2026-11-17T15:00:00Z'), night, SHANGHAI)
  assert.equal(iso(current.start), '2026-11-17T14:00:00.000Z')
  assert.equal(iso(current.end), '2026-11-17T22:00:00.000Z')
  assert.equal(valleyState(Date.parse('2026-11-17T22:30:00Z'), night, SHANGHAI), null)
})

test('weekday filters pick the next allowed day', () => {
  const mondayOnly = normalizeWindows([{ start: '00:30', end: '08:30', weekdays: [1] }])
  const next = nextValleyStart(Date.parse('2026-11-22T12:00:00Z'), mondayOnly, SHANGHAI)
  assert.equal(iso(next.start), '2026-11-22T16:30:00.000Z')
  assert.equal(zoneClock(next.start, SHANGHAI).weekday, 1)
  assert.equal(valleyState(Date.parse('2026-11-22T12:00:00Z'), mondayOnly, SHANGHAI), null)
})

test('respects the minimum lead time', () => {
  const now = Date.parse('2026-11-17T16:29:30Z')
  assert.equal(iso(nextValleyStart(now, deepseek, SHANGHAI, 60_000).start), '2026-11-18T16:30:00.000Z')
  assert.equal(iso(nextValleyStart(now, deepseek, SHANGHAI, 0).start), '2026-11-17T16:30:00.000Z')
})

test('converts wall time across a daylight-saving change', () => {
  assert.equal(iso(wallTimeToUtc({ year: 2026, month: 3, day: 8, hour: 1, minute: 30 }, NEW_YORK)), '2026-03-08T06:30:00.000Z')
  assert.equal(iso(wallTimeToUtc({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 }, NEW_YORK)), '2026-03-08T07:30:00.000Z')
  assert.equal(iso(wallTimeToUtc({ year: 2026, month: 3, day: 9, hour: 1, minute: 30 }, NEW_YORK)), '2026-03-09T05:30:00.000Z')
})

test('finds the next valley start across a daylight-saving change', () => {
  const newYorkWindow = normalizeWindows([{ start: '01:30', end: '08:30' }])
  assert.equal(iso(nextValleyStart(Date.parse('2026-03-08T06:00:00Z'), newYorkWindow, NEW_YORK).start), '2026-03-08T06:30:00.000Z')
  assert.equal(iso(nextValleyStart(Date.parse('2026-03-08T07:30:00Z'), newYorkWindow, NEW_YORK).start), '2026-03-09T05:30:00.000Z')
})
