import assert from 'node:assert/strict'
import test from 'node:test'
import {
  admissionRefusal, claimedInstants, createdToday, freeSeats, isQueuedTask, planAroundClaims, planResume,
  queueSummary, queuedTasks,
} from './valley-queue.js'
import { normalizeWindows, valleyState } from './valley-window.js'

const SHANGHAI = 'Asia/Shanghai'
/** Queued tasks carry this title prefix, exactly as the plugin writes it. */
const PREFIX = '\u3010\u8c37\u4ef7\u3011'
const deepseek = normalizeWindows([{ start: '00:30', end: '08:30' }])

/** Planning defaults shared by the claim tests: 5-minute stagger, 30-minute tail. */
const plan = {
  windows: deepseek,
  timeZone: SHANGHAI,
  staggerSeconds: 300,
  minLeadSeconds: 60,
  minWindowRemainingSeconds: 1800,
  maxPerWindow: 0,
}

/** An instant 15:00 Shanghai on 2026-11-17, comfortably outside the valley. */
const afternoon = Date.parse('2026-11-17T07:00:00.000Z')

/** One queued task, as the Host task page shapes it. */
function task(id, scheduledAt, status = 'active', extra = {}) {
  return { id, title: `${PREFIX}${id}`, scheduledAt, status, target: { kind: 'new', create: {} }, ...extra }
}

test('recognizes only tasks carrying the prefix', () => {
  assert.equal(isQueuedTask({ title: `${PREFIX}alpha` }, PREFIX), true)
  assert.equal(isQueuedTask({ title: 'unrelated' }, PREFIX), false)
  assert.equal(isQueuedTask({}, PREFIX), false)
  assert.deepEqual(queuedTasks({ items: [{ title: `${PREFIX}a` }, { title: 'b' }] }, PREFIX), [{ title: `${PREFIX}a` }])
})

test('summarizes the queue by Host status', () => {
  const summary = queueSummary([
    task('a', '2026-11-17T16:30:00.000Z'),
    task('b', '2026-11-18T16:30:00.000Z', 'paused'),
    task('c', '2026-11-16T16:30:00.000Z', 'ended'),
  ], 40)
  assert.deepEqual(summary, { active: 1, paused: 1, ended: 1, maxQueued: 40 })
})

test('collects claimed instants of pending tasks only', () => {
  const instants = claimedInstants([
    task('a', '2026-11-18T16:35:00.000Z'),
    task('b', '2026-11-17T16:30:00.000Z'),
    task('c', '2026-11-16T16:30:00.000Z', 'ended'),
    task('d', 'not-a-date'),
  ])
  assert.deepEqual(instants, [
    Date.parse('2026-11-17T16:30:00.000Z'),
    Date.parse('2026-11-18T16:35:00.000Z'),
  ])
})

test('counts the free seats of a stretch of window', () => {
  // 2026-11-18 00:30 Shanghai, the start of a valley window.
  const start = Date.parse('2026-11-17T16:30:00.000Z')
  const end = start + 2 * 3_600_000
  const seats = claimed => freeSeats({
    fromMs: start,
    toMs: end,
    staggerSeconds: 300,
    minWindowRemainingSeconds: 0,
    claimed,
  })
  // Two hours of five-minute stagger: 24 seats, since a seat on the closing
  // instant itself is never taken (the planner stops one millisecond earlier).
  assert.equal(seats([]), 25 - 1)
  // A tail kept clear costs one seat per stagger step it covers.
  assert.equal(freeSeats({
    fromMs: start,
    toMs: end,
    staggerSeconds: 300,
    minWindowRemainingSeconds: 900,
    claimed: [],
  }), 22)
  // An armed task pushes the seats around it out of reach: the planner keeps a
  // full stagger between two starts, so a claimed instant inside the grid can
  // not be used and its neighbours cannot close up on it.
  assert.equal(seats([start + 600_000]), 23)
  assert.equal(seats([start + 600_000, start + 630_000]), 22)
  // Nothing fits once the stretch is shorter than one seat.
  assert.equal(freeSeats({ fromMs: end, toMs: end, staggerSeconds: 300, claimed: [] }), 0)
})

test('counts tasks created since local midnight', () => {
  const tasks = [
    task('a', '2026-11-18T16:30:00.000Z', 'active', { createdAt: '2026-11-17T00:10:00.000Z' }),
    task('b', '2026-11-18T16:35:00.000Z', 'active', { createdAt: '2026-11-16T15:59:00.000Z' }),
    task('c', '2026-11-18T16:40:00.000Z', 'active'),
  ]
  assert.equal(createdToday(tasks, afternoon, SHANGHAI), 1)
})

test('admission reports the first limit a batch breaks', () => {
  const config = { maxQueued: 2, maxTasksPerDay: 0, timeZone: SHANGHAI, dailyBudgetUsd: 0 }
  const full = admissionRefusal({ tasks: [task('a', 'x')], batchSize: 2, nowMs: afternoon, config, budget: null })
  assert.equal(full.code, 'queue_full')

  const daily = admissionRefusal({
    tasks: [task('a', 'x', 'ended', { createdAt: new Date(afternoon).toISOString() })],
    batchSize: 1,
    nowMs: afternoon,
    config: { ...config, maxQueued: 10, maxTasksPerDay: 1 },
    budget: null,
  })
  assert.equal(daily.code, 'daily_limit')
  assert.equal(daily.createdToday, 1)

  const budget = admissionRefusal({
    tasks: [],
    batchSize: 2,
    nowMs: afternoon,
    config: { ...config, maxQueued: 10, dailyBudgetUsd: 1 },
    budget: { spentTodayUsd: 0.75, dailyBudgetUsd: 1, averageRunCostUsd: 0.15 },
  })
  assert.equal(budget.code, 'budget_exceeded')
  assert.equal(budget.estimatedCostUsd, 0.3)

  assert.equal(admissionRefusal({ tasks: [], batchSize: 1, nowMs: afternoon, config, budget: null }), null)
})

test('the budget guard refuses only on facts when nothing has been measured', () => {
  const config = { maxQueued: 10, maxTasksPerDay: 0, timeZone: SHANGHAI, dailyBudgetUsd: 1 }
  // No measured per-task cost and money still left: there is nothing to project
  // with, so the batch is admitted rather than refused on a guessed price.
  assert.equal(admissionRefusal({
    tasks: [],
    batchSize: 3,
    nowMs: afternoon,
    config,
    budget: { spentTodayUsd: 0.4, dailyBudgetUsd: 1, averageRunCostUsd: null },
  }), null)
  // Already at the ceiling: that fact alone is enough to refuse.
  const spent = admissionRefusal({
    tasks: [],
    batchSize: 1,
    nowMs: afternoon,
    config,
    budget: { spentTodayUsd: 1, dailyBudgetUsd: 1, averageRunCostUsd: null },
  })
  assert.equal(spent.code, 'budget_exceeded')
  assert.equal(spent.averageRunCostUsd, null)
  assert.equal(spent.estimatedCostUsd, 0)
})

test('budget refusal text keeps non-zero sub-cent amounts visible', () => {
  const config = { maxQueued: 10, maxTasksPerDay: 0, timeZone: SHANGHAI, dailyBudgetUsd: 0.001 }
  const measured = admissionRefusal({
    tasks: [],
    batchSize: 1,
    nowMs: afternoon,
    config,
    budget: { spentTodayUsd: 0.001975986, dailyBudgetUsd: 0.001, averageRunCostUsd: 0.001975986 },
  })
  assert.equal(measured.code, 'budget_exceeded')
  assert.equal(measured.message, "today's spend is $0.001976; adding 1 task(s) at the measured average of $0.001976 each is $0.001976, over dailyBudgetUsd 0.001")
  assert.equal(measured.spentTodayUsd, 0.001975986)
  assert.equal(measured.dailyBudgetUsd, 0.001)

  const noSamples = admissionRefusal({
    tasks: [],
    batchSize: 1,
    nowMs: afternoon,
    config,
    budget: { spentTodayUsd: 0.001, dailyBudgetUsd: 0.001, averageRunCostUsd: null },
  })
  assert.equal(noSamples.code, 'budget_exceeded')
  assert.equal(noSamples.message, "today's spend is $0.001, already at dailyBudgetUsd 0.001; no task has been measured yet, so the remaining cost of a batch cannot be projected")
  assert.equal(noSamples.averageRunCostUsd, null)

  const microscopic = admissionRefusal({
    tasks: [],
    batchSize: 1,
    nowMs: afternoon,
    config: { ...config, dailyBudgetUsd: 4e-7 },
    budget: { spentTodayUsd: 4e-7, dailyBudgetUsd: 4e-7, averageRunCostUsd: null },
  })
  assert.equal(microscopic.code, 'budget_exceeded')
  assert.equal(microscopic.message, "today's spend is $4.00e-7, already at dailyBudgetUsd 4.00e-7; no task has been measured yet, so the remaining cost of a batch cannot be projected")
})

test('plans and the live valley check agree on second-precision boundaries', () => {
  const windows = normalizeWindows([{ start: '00:30:45', end: '01:30:15' }])
  const input = { ...plan, windows, timeZone: 'UTC', nowMs: Date.parse('2026-12-25T23:59:00Z'), count: 1 }
  const [first] = planAroundClaims(input).slots
  assert.equal(new Date(first.at).toISOString(), '2026-12-26T00:30:45.000Z')
  assert.equal(new Date(first.windowEnd).toISOString(), '2026-12-26T01:30:15.000Z')
  assert.ok(valleyState(first.at, windows, 'UTC'))
  assert.equal(valleyState(first.at - 1000, windows, 'UTC'), null)
  assert.equal(valleyState(first.windowEnd, windows, 'UTC'), null)
})

test('a batch without claims fills the next window from its start', () => {
  const result = planAroundClaims({ ...plan, nowMs: afternoon, count: 2 })
  assert.equal(result.shortfall, 0)
  assert.deepEqual(result.slots.map(slot => new Date(slot.at).toISOString()), [
    '2026-11-17T16:30:00.000Z',
    '2026-11-17T16:35:00.000Z',
  ])
  assert.equal(result.windows.length, 1)
  // 91 seats fit the window once the closing tail is reserved; this batch holds two.
  assert.equal(result.windows[0].capacity, 89)
})

test('a batch plans around the tasks that are already armed', () => {
  const claimed = [
    Date.parse('2026-11-17T16:30:00.000Z'),
    Date.parse('2026-11-17T16:35:00.000Z'),
  ]
  const result = planAroundClaims({ ...plan, nowMs: afternoon, count: 2, claimed })
  assert.equal(result.shortfall, 0)
  assert.deepEqual(result.slots.map(slot => new Date(slot.at).toISOString()), [
    '2026-11-17T16:40:00.000Z',
    '2026-11-17T16:45:00.000Z',
  ])
})

test('gaps between armed tasks are filled before the tail of the window', () => {
  const claimed = [Date.parse('2026-11-17T16:30:00.000Z')]
  const result = planAroundClaims({
    ...plan,
    nowMs: afternoon,
    count: 1,
    claimed,
    minWindowRemainingSeconds: 0,
  })
  assert.deepEqual(result.slots.map(slot => new Date(slot.at).toISOString()), ['2026-11-17T16:35:00.000Z'])
})

test('a window packed to its closing tail spills the batch into the next one', () => {
  const claimed = []
  const start = Date.parse('2026-11-17T16:30:00.000Z')
  // Ninety-three of the window's ninety-one usable seats are armed. The seats
  // left over sit inside the closing tail, which `minWindowRemainingSeconds`
  // reserves so a task never starts with less than half an hour of valley left:
  // the batch must not be squeezed into them, because the panel reports the same
  // window as full and a task placed there would run into peak pricing. It spills
  // to the next window instead of reporting a shortfall.
  for (let index = 0; index < 93; index++) claimed.push(start + index * 300_000)
  const result = planAroundClaims({ ...plan, nowMs: afternoon, count: 2, claimed })
  assert.equal(result.shortfall, 0)
  assert.equal(result.slots.length, 2)
  assert.deepEqual(result.slots.map(slot => new Date(slot.at).toISOString()), [
    '2026-11-18T16:30:00.000Z',
    '2026-11-18T16:35:00.000Z',
  ])
  // The saturated window is reported as full, which is what the panel shows.
  assert.equal(result.windows[0].capacity, 0)
})

test('one window shares its cap across claims, the lead and all new starts', () => {
  const start = Date.parse('2026-11-17T16:30:00.000Z')
  const end = start + 8 * 3_600_000
  const nowMs = start + 15 * 60_000
  const claimed = [start, end]
  const options = { ...plan, nowMs, maxPerWindow: 2, claimed }
  assert.equal(freeSeats({ ...options, fromMs: nowMs + 60_000, toMs: end, windowStart: start }), 1)
  const batch = planAroundClaims({ ...options, count: 2 })
  assert.deepEqual(batch.slots.map(s => s.windowStart), [start, start + 86_400_000])
  assert.deepEqual(batch.windows.map(w => w.capacity), [0, 1])
  assert.equal(planAroundClaims({ ...options, count: 1, maxPerWindow: 1 }).slots[0].windowStart, start + 86_400_000)
})

test('keeping the original time on resume and repair also observes the cap', () => {
  const start = Date.parse('2026-11-17T16:30:00.000Z')
  for (const reserveExisting of [false, true]) {
    const result = planResume({
      ...plan, maxPerWindow: 1, nowMs: afternoon, claimed: [start], reserveExisting,
      tasks: [{ id: 'other', scheduledAt: new Date(start + 900_000).toISOString() }],
    })
    assert.deepEqual(result.kept, [])
    assert.equal(result.placed[0].at, start + 86_400_000)
  }
})

test('the resume horizon counts windows even when they are a week apart', () => {
  const first = Date.parse('2026-11-17T16:30:00.000Z')
  const week = 7 * 86_400_000
  const options = {
    ...plan, nowMs: afternoon, maxPerWindow: 1,
    windows: normalizeWindows([{ start: '00:30', end: '08:30', weekdays: [3] }]),
    tasks: [{ id: 'paused', scheduledAt: new Date(first).toISOString() }],
    claimed: [first, first + week, first + 2 * week],
  }
  const preview = planAroundClaims({ ...options, count: 1 })
  assert.equal(preview.slots[0].at, first + 3 * week)
  assert.equal(planResume(options).placed[0].at, preview.slots[0].at)
})

test('a capped horizon starts one task per window and keeps the order', () => {
  // Twenty tasks with a cap of one per window need twenty windows, and the plan
  // only looks MAX_HORIZON_WINDOWS ahead. The cap therefore has to hold at
  // placement time. All fourteen available windows must be considered, and
  // the remaining tasks must come back as a shortfall.
  const result = planAroundClaims({ ...plan, maxPerWindow: 1, nowMs: afternoon, count: 20 })
  assert.equal(result.slots.length + result.shortfall, 20)
  assert.equal(result.shortfall, 6)
  const instants = result.slots.map(slot => slot.at)
  assert.deepEqual(instants, [...instants].sort((left, right) => left - right))
  for (const instant of instants) assert.equal(valleyState(instant, deepseek, SHANGHAI) !== null, true)
  const windowsUsed = new Set(result.slots.map(slot => slot.windowStart))
  assert.equal(windowsUsed.size, result.slots.length)
})

test('a batch larger than the horizon reports the part that did not fit', () => {
  // Two windows a week: the horizon covers four of them, so a long batch must
  // end early instead of pretending every task found a seat.
  const weekly = normalizeWindows([{ start: '00:30', end: '08:30', weekdays: [1, 4] }])
  const result = planAroundClaims({ ...plan, windows: weekly, nowMs: afternoon, count: 2000 })
  assert.equal(result.slots.length < 2000, true)
  assert.equal(result.slots.length + result.shortfall, 2000)
  assert.equal(result.shortfall > 0, true)
})

test('resuming a task whose seat is still free keeps its instant', () => {
  const result = planResume({
    ...plan,
    nowMs: afternoon,
    claimed: [],
    tasks: [{ id: 'p1', scheduledAt: '2026-11-17T16:30:00.000Z' }],
  })
  assert.deepEqual(result.kept, [{ id: 'p1', at: Date.parse('2026-11-17T16:30:00.000Z') }])
  assert.deepEqual(result.placed, [])
  assert.deepEqual(result.rejected, [])
})

test('resuming a task whose seat another batch took moves it to the next free seat', () => {
  const result = planResume({
    ...plan,
    nowMs: afternoon,
    // A task armed after the pause already holds the paused task's old seat.
    claimed: [Date.parse('2026-11-17T16:30:00.000Z')],
    tasks: [{ id: 'p1', scheduledAt: '2026-11-17T16:30:00.000Z' }],
  })
  assert.deepEqual(result.kept, [])
  assert.deepEqual(result.placed.map(entry => [entry.id, new Date(entry.at).toISOString()]), [
    ['p1', '2026-11-17T16:35:00.000Z'],
  ])
  assert.deepEqual(result.placed[0].previousAt, Date.parse('2026-11-17T16:30:00.000Z'))
})

test('the margin is measured to the real peak for new, resumed and repaired tasks', () => {
  const start = Date.parse('2026-12-26T00:00:00Z')
  const input = {
    ...plan, timeZone: 'UTC', nowMs: start - 60000, count: 2, minWindowRemainingSeconds: 900,
    windows: normalizeWindows([{ start: '00:00', end: '00:10' }, { start: '00:10', end: '00:20' }]),
  }
  const planned = planAroundClaims(input)
  assert.deepEqual(planned.slots.map(slot => slot.at), [start, start + 300000])
  assert.equal(freeSeats({ ...input, fromMs: start, toMs: start + 600000 }), 2)
  const tasks = planned.slots.map((slot, i) => ({ id: String(i), scheduledAt: new Date(slot.at).toISOString() }))
  for (const reserveExisting of [true, false]) {
    assert.deepEqual(planResume({ ...input, tasks, reserveExisting }).kept.map(x => x.at), [start, start + 300000])
  }
  const gap = normalizeWindows([{ start: '00:00', end: '00:10' }, { start: '00:10:01', end: '00:20' }])
  assert.equal(planAroundClaims({ ...input, windows: gap }).slots.length, 0)
})

test('continuity crosses midnight without combining individual caps or admitting a peak start', () => {
  const start = Date.parse('2026-12-25T23:50:00Z')
  const input = {
    ...plan, timeZone: 'UTC', nowMs: start - 60000, count: 3, minWindowRemainingSeconds: 900,
    maxPerWindow: 1, windows: normalizeWindows([
      { start: '23:50', end: '00:00' }, { start: '00:00', end: '00:10' }, { start: '00:10', end: '00:30' },
    ]),
  }
  const slots = planAroundClaims(input).slots
  assert.deepEqual(slots.map(slot => slot.at), [start, start + 600000, start + 1200000])
  assert.equal(freeSeats({ ...input, fromMs: start, toMs: start + 600000, claimed: [start] }), 0)
  assert.equal(planAroundClaims({ ...input, claimed: [start] }).slots[0].at, start + 600000)
  const overlap = normalizeWindows([{ start: '23:50', end: '00:00' }, { start: '23:55', end: '00:15' }])
  const continuous = planAroundClaims({ ...input, maxPerWindow: 0, windows: overlap }).slots
  assert.deepEqual(continuous.map(slot => slot.at), [start, start + 300000, start + 600000])
})

test('repair moves late starts but keeps seats inside uninterrupted cheap time', () => {
  const late = Date.parse('2026-11-18T00:10:00.000Z')
  const input = {
    ...plan,
    nowMs: Date.parse('2026-11-17T23:50:00.000Z'),
    claimed: [],
    tasks: [{ id: 'p1', scheduledAt: new Date(late).toISOString() }],
  }
  const margin = planResume(input)
  assert.deepEqual(margin.kept, [])
  assert.equal(margin.placed.length, 1)

  assert.equal(new Date(margin.placed[0].at).toISOString(), '2026-11-18T16:30:00.000Z')
  const adjoining = planResume({
    ...input, windows: normalizeWindows([{ start: '00:30', end: '08:30' }, { start: '08:30', end: '10:00' }]),
  })
  assert.deepEqual(adjoining.kept.map(entry => entry.at), [late])
  assert.deepEqual(adjoining.placed, [])
})

test('resuming outside the valley moves the task into the next window', () => {
  // The paused task was planned for a window that has since passed, so the
  // seat is unusable even though nothing else claims it.
  const result = planResume({
    ...plan,
    nowMs: Date.parse('2026-11-18T02:00:00.000Z'),
    claimed: [],
    tasks: [{ id: 'p1', scheduledAt: '2026-11-17T16:30:00.000Z' }],
  })
  assert.deepEqual(result.kept, [])
  assert.equal(result.placed.length, 1)
  assert.equal(valleyState(result.placed[0].at, deepseek, SHANGHAI) !== null, true)
  assert.equal(result.placed[0].at > Date.parse('2026-11-18T02:00:00.000Z'), true)
})

test('resuming several tasks at once respects their mutual stagger', () => {
  const result = planResume({
    ...plan,
    nowMs: afternoon,
    claimed: [Date.parse('2026-11-17T16:30:00.000Z')],
    tasks: [
      { id: 'p1', scheduledAt: '2026-11-17T16:30:00.000Z' },
      { id: 'p2', scheduledAt: '2026-11-17T16:35:00.000Z' },
    ],
  })
  const instants = [...result.kept.map(entry => entry.at), ...result.placed.map(entry => entry.at)]
    .sort((left, right) => left - right)
  assert.equal(instants.length, 2)
  assert.equal(instants[1] - instants[0] >= 300_000, true)
  assert.deepEqual(result.placed.map(entry => new Date(entry.at).toISOString()), [
    '2026-11-17T16:35:00.000Z',
    '2026-11-17T16:40:00.000Z',
  ])
})

test('resuming reports a task that finds no seat instead of dropping it silently', () => {
  // An empty window set leaves nowhere to place anything.
  const result = planResume({ ...plan, windows: [], nowMs: afternoon, claimed: [], tasks: [{ id: 'p1', scheduledAt: '2026-11-17T16:30:00.000Z' }] })
  assert.deepEqual(result.kept, [])
  assert.deepEqual(result.placed, [])
  assert.deepEqual(result.rejected, [{ id: 'p1', reason: 'capacity_exceeded' }])
})
