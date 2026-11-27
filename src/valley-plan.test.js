import assert from 'node:assert/strict'
import test from 'node:test'
import { planBatch, windowCapacity } from './valley-plan.js'
import { formatLocal, internal, normalizeWindows } from './valley-window.js'

const SHANGHAI = 'Asia/Shanghai'
const deepseek = normalizeWindows([{ start: '00:30', end: '08:30' }])
const shortWindow = normalizeWindows([{ start: '01:00', end: '02:00' }])

/**
 * Zone primitives for one configured zone, matching what the Host passes in.
 * @param {string} timeZone - IANA zone name.
 * @returns {object} Planner zone context.
 */
function zoneContext(timeZone) {
  return {
    timeZone,
    offsetOf: internal.zoneOffsetMs,
    dayOf: (ms, zone) => {
      const clock = internal.zoneClock(ms, zone)
      return internal.civilDay(clock.year, clock.month, clock.day, 0)
    },
    civilDay: internal.civilDay,
  }
}

/** Planning defaults: 5-minute stagger, 1-minute lead, no tail requirement. */
const base = {
  ...zoneContext(SHANGHAI),
  staggerSeconds: 300,
  minLeadSeconds: 60,
  minWindowRemainingSeconds: 0,
  maxPerWindow: 0,
}

test('capacity accounts for the tail a task must leave in the window', () => {
  const start = Date.parse('2026-11-17T16:30:00Z')
  const end = Date.parse('2026-11-18T00:30:00Z')
  assert.equal(windowCapacity(start, end, 300_000, 0), 96)
  assert.equal(windowCapacity(start, end, 300_000, 900_000), 94)
  assert.equal(windowCapacity(end, end, 300_000, 0), 0)
  assert.equal(windowCapacity(end + 1, end, 300_000, 0), 0)
})

test('a batch spills into the following windows instead of waiting a day', () => {
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-17T00:00:00Z'),
    count: 5,
    windows: shortWindow,
    staggerSeconds: 1800,
  })
  assert.equal(plan.shortfall, 0)
  assert.equal(plan.windows.length, 3)
  assert.deepEqual(plan.windows.map(window => window.capacity), [2, 2, 1])
  assert.deepEqual(plan.slots.map(slot => new Date(slot.at).toISOString()), [
    '2026-11-17T17:00:00.000Z',
    '2026-11-17T17:30:00.000Z',
    '2026-11-18T17:00:00.000Z',
    '2026-11-18T17:30:00.000Z',
    '2026-11-19T17:00:00.000Z',
  ])
  assert.equal(formatLocal(plan.slots[0].at, SHANGHAI), '2026-11-18 01:00:00 (Asia/Shanghai)')
})

test('the current window is used from now when it still has capacity', () => {
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-18T00:00:00Z'),
    count: 5,
    windows: deepseek,
    minWindowRemainingSeconds: 900,
  })
  assert.equal(plan.windows.length, 2)
  assert.deepEqual(plan.windows.map(window => window.capacity), [3, 2])
  assert.equal(new Date(plan.slots[0].at).toISOString(), '2026-11-18T00:01:00.000Z')
  assert.equal(new Date(plan.slots[2].at).toISOString(), '2026-11-18T00:11:00.000Z')
  assert.equal(new Date(plan.slots[3].at).toISOString(), '2026-11-18T16:30:00.000Z')
})

test('a window that cannot hold one task is skipped for the next one', () => {
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-18T00:20:00Z'),
    count: 1,
    windows: deepseek,
    minWindowRemainingSeconds: 900,
  })
  assert.equal(plan.shortfall, 0)
  assert.equal(plan.windows.length, 1)
  assert.equal(new Date(plan.slots[0].at).toISOString(), '2026-11-18T16:30:00.000Z')
})

test('maxPerWindow caps every window of one plan', () => {
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-17T00:00:00Z'),
    count: 5,
    windows: deepseek,
    maxPerWindow: 2,
  })
  assert.equal(plan.shortfall, 0)
  assert.deepEqual(plan.windows.map(window => window.capacity), [2, 2, 1])
  // The instant is inside the current window, so the first two slots start now.
  assert.equal(new Date(plan.slots[0].at).toISOString(), '2026-11-17T00:01:00.000Z')
  assert.equal(new Date(plan.slots[1].at).toISOString(), '2026-11-17T00:06:00.000Z')
  assert.equal(formatLocal(plan.slots[2].at, SHANGHAI), '2026-11-18 00:30:00 (Asia/Shanghai)')
  assert.equal(formatLocal(plan.slots[4].at, SHANGHAI), '2026-11-19 00:30:00 (Asia/Shanghai)')
})

test('a capped plan reports the tail of its horizon as shortfall', () => {
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-17T00:00:00Z'),
    count: 400,
    windows: deepseek,
    maxPerWindow: 2,
  })
  assert.equal(plan.shortfall > 0, true)
  assert.equal(plan.windows.length, 14)
  assert.equal(plan.slots.length + plan.shortfall, 400)
})

test('weekday windows keep their weekly rhythm', () => {
  const mondayOnly = normalizeWindows([{ start: '00:30', end: '08:30', weekdays: [1] }])
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-22T12:00:00Z'),
    count: 2,
    windows: mondayOnly,
  })
  assert.equal(new Date(plan.slots[0].at).toISOString(), '2026-11-22T16:30:00.000Z')
  assert.equal(new Date(plan.slots[1].at).toISOString(), '2026-11-22T16:35:00.000Z')
})

test('weekday windows are found across the days the sweep covers', () => {
  // 2026-11-18 is a Wednesday; the next configured Friday window is two days out.
  const fridays = normalizeWindows([{ start: '00:30', end: '08:30', weekdays: [5] }])
  const plan = planBatch({
    ...base,
    nowMs: Date.parse('2026-11-18T12:00:00Z'),
    count: 1,
    windows: fridays,
  })
  assert.equal(new Date(plan.slots[0].at).toISOString(), '2026-11-19T16:30:00.000Z')
})