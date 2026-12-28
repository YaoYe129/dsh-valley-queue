/**
 * Queue bookkeeping for the valley queue.
 *
 * Everything here is derived from `ctx.schedule`: the plugin keeps no queue of
 * its own, so these helpers read the Host task list, recognize the tasks this
 * plugin armed (title prefix), and work out the admission limits that apply to
 * a new batch. Keeping them free of Host services makes the rules that govern
 * admission testable without the schedule service.
 */
import { MAX_HORIZON_WINDOWS, planWindows, reservedTailMs } from './valley-plan.js'
import { continuousValleyEnd, internal, startOfLocalDay, valleyState } from './valley-window.js'

/** Page size used when the plugin reads the Host task list. */
export const LIST_LIMIT = 500

/** Milliseconds in one day. */
const DAY_MS = 86_400_000

/**
 * Bind the zone primitives the batch planner needs to one configured zone.
 * @param {string} timeZone - IANA zone name.
 * @returns {object} Planner arguments for windows in that zone.
 */
function zoneContext(timeZone) {
  return {
    timeZone,
    offsetOf: internal.zoneOffsetMs,
    dayOf: flatDay,
    civilDay: internal.civilDay,
    DAY_MS,
  }
}

/**
 * Read one instant as a flat civil day, so days can be compared and stepped.
 * @param {number} ms - Absolute instant.
 * @param {string} timeZone - IANA zone name.
 * @returns {{year: number, month: number, day: number, weekday: number, flat: number}} Civil day.
 */
function flatDay(ms, timeZone) {
  const clock = internal.zoneClock(ms, timeZone)
  return internal.civilDay(clock.year, clock.month, clock.day, 0)
}

/**
 * Whether one Host task belongs to this plugin's queue.
 *
 * The queue only creates one-shot appointments. Older Hosts can omit the
 * kind. A list of prefixes lets the queue keep managing reservations after
 * a rename without taking over recurring rules that share a title prefix.
 * @param {{title?: unknown, kind?: string}} task - Host schedule catalog entry.
 * @param {string | ReadonlyArray<string>} titlePrefix - Configured prefix, or every prefix still in force.
 * @returns {boolean} True for a compatible reservation with a matching prefix.
 */
export function isQueuedTask(task, titlePrefix) {
  if (typeof task?.title !== 'string' || (task.kind !== undefined && task.kind !== 'at')) return false
  const prefixes = Array.isArray(titlePrefix) ? titlePrefix : [titlePrefix]
  for (const prefix of prefixes) {
    if (typeof prefix === 'string' && prefix !== '' && task.title.startsWith(prefix)) return true
  }
  return false
}

/**
 * Pick the tasks of this plugin's queue out of a Host task page.
 * @param {{items?: ReadonlyArray<object>}} page - `ctx.schedule.list` result.
 * @param {string | ReadonlyArray<string>} titlePrefix - Configured prefix, or every prefix still in force.
 * @returns {Array<object>} Queued tasks in Host order.
 */
export function queuedTasks(page, titlePrefix) {
  const items = Array.isArray(page?.items) ? page.items : []
  return items.filter(task => isQueuedTask(task, titlePrefix))
}

/**
 * Summarize one plugin queue.
 * @param {ReadonlyArray<object>} tasks - Queued tasks.
 * @param {number} maxQueued - Configured pending-task ceiling.
 * @returns {{active: number, paused: number, ended: number, maxQueued: number}} Counts by Host status.
 */
export function queueSummary(tasks, maxQueued) {
  let active = 0
  let paused = 0
  let ended = 0
  for (const task of tasks) {
    if (task?.status === 'active') active += 1
    else if (task?.status === 'paused') paused += 1
    else ended += 1
  }
  return { active, paused, ended, maxQueued }
}

/**
 * Instants already claimed by pending tasks.
 *
 * Already-armed tasks occupy their window slots; a new batch must plan around
 * them or it would book the same instant twice.
 * @param {ReadonlyArray<object>} tasks - Queued tasks.
 * @returns {number[]} Finite scheduled instants of active tasks, ascending.
 */
export function claimedInstants(tasks) {
  const instants = []
  for (const task of tasks) {
    if (task?.status !== 'active') continue
    const at = Date.parse(task.scheduledAt)
    if (Number.isFinite(at)) instants.push(at)
  }
  return instants.sort((left, right) => left - right)
}

/**
 * Count the staggered start seats still free inside one stretch of time.
 *
 * This is the honest capacity: the plain window length says how many tasks a
 * window holds when nothing is queued, but a window that already has armed
 * tasks holds fewer. Seats are counted on the same grid the planner uses
 * (`staggerMs` apart, stopping one step before the reserved window tail), and
 * a seat next to a claimed instant is skipped for the same reason the planner
 * skips it.
 * @param {object} input - Seat-counting input.
 * @param {number} input.fromMs - First instant a start may occupy.
 * @param {number} input.toMs - Exclusive end of the rule where a task may start.
 * @param {object[]} [input.windows] - All rules, including adjacent off-peak time.
 * @param {string} [input.timeZone] - Time zone used by those rules.
 * @param {number} [input.windowStart] - Full window start, even when the lead moves fromMs forward.
 * @param {number} [input.maxPerWindow] - Limit shared by all active batches in this window.
 * @param {number} input.staggerSeconds - Minimum spacing between two starts, in seconds.
 * @param {number} [input.minWindowRemainingSeconds] - Window tail kept clear, in seconds.
 * @param {ReadonlyArray<number>} [input.claimed] - Instants already taken by armed tasks.
 * @returns {number} Number of free seats; zero when the stretch is too short.
 */
export function freeSeats(input) {
  const taken = [...(input.claimed ?? [])].sort((left, right) => left - right)
  let count = 0
  for (const _ of freeStarts(input, taken)) count += 1
  return count
}

/**
 * Count queued tasks created since the local start of today.
 * @param {ReadonlyArray<object>} tasks - Queued tasks.
 * @param {number} nowMs - Current instant.
 * @param {string} timeZone - IANA zone name.
 * @returns {number} Task count created today; tasks without a creation time do not count.
 */
export function createdToday(tasks, nowMs, timeZone) {
  const dayStart = startOfLocalDay(nowMs, timeZone)
  let count = 0
  for (const task of tasks) {
    if (typeof task?.createdAt !== 'string') continue
    const createdAt = Date.parse(task.createdAt)
    if (Number.isFinite(createdAt) && createdAt >= dayStart) count += 1
  }
  return count
}

/** Keep the displayed count and admission in sync at decimal boundaries. */
export function affordableTasks(dailyBudgetUsd, spentTodayUsd, averageRunCostUsd) {
  if (!Number.isFinite(averageRunCostUsd) || averageRunCostUsd <= 0) return null
  if (spentTodayUsd >= dailyBudgetUsd) return 0
  const remaining = dailyBudgetUsd - spentTodayUsd
  const count = Math.floor(remaining / averageRunCostUsd)
  // In binary arithmetic, (0.30 - 0.10) / 0.20 is just below 1. Allow only
  // floating-point noise here, keeping real sub-cent charges in the check.
  const tolerance = 4 * Number.EPSILON * dailyBudgetUsd
  return (count + 1) * averageRunCostUsd - remaining <= tolerance ? count + 1 : count
}

/**
 * Format a USD amount for refusal text without hiding non-zero sub-cent values.
 * @param {number} amount - USD amount.
 * @returns {string} Display amount without the currency symbol.
 */
function formatUsd(amount) {
  if (amount === 0 || Math.abs(amount) >= 0.01) return amount.toFixed(2)
  const fixed = amount.toFixed(6).replace(/\.?0+$/, '')
  return Number(fixed) === 0 ? amount.toExponential(2) : fixed
}

/**
 * Check whether one batch may enter the queue.
 *
 * The rules run in a fixed order so the reported reason is the first limit the
 * batch actually breaks: queue ceiling, daily creation ceiling, then the daily
 * budget. A batch is admitted whole or refused whole.
 * @param {object} input - Admission input.
 * @param {ReadonlyArray<object>} input.tasks - Tasks already queued by this plugin.
 * @param {number} input.batchSize - Number of tasks in the new batch.
 * @param {number} input.nowMs - Current instant.
 * @param {object} input.config - Resolved configuration.
 * @param {{spentTodayUsd: number, dailyBudgetUsd: number, averageRunCostUsd?: number | null} | null}
 *   input.budget - Budget snapshot, or null when unknown. `averageRunCostUsd` is
 *   the measured average of recent runs; null/absent means nothing has been
 *   measured yet, and the guard then refuses only on spend already reached.
 * @param {number} [input.createdToday] - Tasks armed today, when the caller keeps a tally
 *   that outlives the schedule list; defaults to counting the listed tasks.
 * @returns {null | {code: string, message: string, [key: string]: unknown}} Refusal, or null when admitted.
 */
export function admissionRefusal(input) {
  const config = input.config
  const activeCount = input.tasks.filter(task => task?.status === 'active').length
  if (activeCount + input.batchSize > config.maxQueued) {
    return {
      code: 'queue_full',
      message: `the queue already holds ${activeCount} pending task(s); adding ${input.batchSize} would exceed maxQueued ${config.maxQueued}`,
      pending: activeCount,
      maxQueued: config.maxQueued,
    }
  }
  if (config.maxTasksPerDay > 0) {
    // Counting only the tasks still in the schedule list let a user raise the
    // daily ceiling by deleting finished ones, so a caller that tracks the day's
    // creations itself passes its own number in.
    const today = Number.isFinite(input.createdToday)
      ? Math.max(0, Math.round(input.createdToday))
      : createdToday(input.tasks, input.nowMs, config.timeZone)
    if (today + input.batchSize > config.maxTasksPerDay) {
      return {
        code: 'daily_limit',
        message: `${today} queued task(s) were created today; adding ${input.batchSize} would exceed maxTasksPerDay ${config.maxTasksPerDay}`,
        createdToday: today,
        maxTasksPerDay: config.maxTasksPerDay,
      }
    }
  }
  const dailyBudgetUsd = config.dailyBudgetUsd ?? input.budget?.dailyBudgetUsd
  if (dailyBudgetUsd > 0) {
    const { spentTodayUsd, averageRunCostUsd } = input.budget ?? {}
    if (!Number.isFinite(spentTodayUsd) || spentTodayUsd < 0) {
      return {
        code: 'budget_unavailable',
        message: "Today's spend is unavailable. No new tasks were queued. Retry when the cost meter is available.",
        dailyBudgetUsd,
      }
    }
    // The projection uses what past tasks actually cost. With no measurement
    // there is nothing to project with, so the only refusal left is the one fact
    // available: today's spend already reached the budget.
    const affordable = affordableTasks(dailyBudgetUsd, spentTodayUsd, averageRunCostUsd)
    if (affordable !== null) {
      const estimatedUsd = input.batchSize * averageRunCostUsd
      if (input.batchSize > affordable) {
        return {
          code: 'budget_exceeded',
          message: `today's spend is $${formatUsd(spentTodayUsd)}; adding ${input.batchSize} task(s) at the measured average of $${formatUsd(averageRunCostUsd)} each is $${formatUsd(estimatedUsd)}, over dailyBudgetUsd ${formatUsd(dailyBudgetUsd)}`,
          spentTodayUsd,
          estimatedCostUsd: estimatedUsd,
          dailyBudgetUsd,
          averageRunCostUsd,
        }
      }
    } else if (spentTodayUsd >= dailyBudgetUsd) {
      return {
        code: 'budget_exceeded',
        message: `today's spend is $${formatUsd(spentTodayUsd)}, already at dailyBudgetUsd ${formatUsd(dailyBudgetUsd)}; no task has been measured yet, so the remaining cost of a batch cannot be projected`,
        spentTodayUsd,
        estimatedCostUsd: 0,
        dailyBudgetUsd,
        averageRunCostUsd: null,
      }
    }
  }
  return null
}

/**
 * Index of the first element of an ascending array that is at least `value`.
 * @param {ReadonlyArray<number>} sorted - Ascending values.
 * @param {number} value - Probe.
 * @returns {number} Insertion index.
 */
function lowerBound(sorted, value) {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * Whether one instant is free: not equal to, and at least `staggerMs` away
 * from, every instant that is already taken.
 * @param {number} candidate - Instant the planner proposed.
 * @param {ReadonlyArray<number>} taken - Ascending taken instants.
 * @param {number} staggerMs - Minimum spacing between two starts.
 * @returns {boolean} True when the instant can host a start.
 */
function isFree(candidate, taken, staggerMs) {
  if (taken.length === 0) return true
  const index = lowerBound(taken, candidate)
  if (index < taken.length && taken[index] - candidate < staggerMs) return false
  if (index > 0 && candidate - taken[index - 1] < staggerMs) return false
  return true
}

/** Count active starts across the entire half-open window, including earlier batches. */
function remainingWindowSlots(taken, start, end, limit) {
  if (!(limit > 0)) return Infinity
  const occupied = lowerBound(taken, end) - lowerBound(taken, start)
  return Math.max(0, limit - occupied)
}

/** The panel and the planner walk the same grid and stop at the same tail. */
function *freeStarts(input, taken) {
  const { fromMs, toMs, windowStart = fromMs, maxPerWindow } = input
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return
  const stagger = Math.max(1000, Math.round(input.staggerSeconds * 1000))
  const tail = input.tailMs ?? reservedTailMs(toMs,
    Math.round((input.minWindowRemainingSeconds ?? 0) * 1000), input.windows, input.timeZone)
  let available = remainingWindowSlots(taken, windowStart, toMs, maxPerWindow)
  for (let at = fromMs; available > 0 && at <= toMs - tail; at += stagger) {
    if (!isFree(at, taken, stagger)) continue
    available -= 1
    yield at
  }
}

/**
 * Merge sorted instants into one ascending array.
 * @param {ReadonlyArray<number>} left - Ascending instants.
 * @param {ReadonlyArray<number>} right - Ascending instants.
 * @returns {number[]} Ascending union.
 */
function mergeSorted(left, right) {
  const merged = []
  let i = 0
  let j = 0
  while (i < left.length || j < right.length) {
    if (j >= right.length || (i < left.length && left[i] <= right[j])) merged.push(left[i++])
    else merged.push(right[j++])
  }
  return merged
}

/**
 * Whether one instant is still a usable seat.
 * @param {number} at - Instant under test.
 * @param {object} options - Admission windows and the instants already claimed.
 * @returns {boolean} True when a task may keep that instant.
 */
function seatIsUsable(at, options) {
  if (at < options.earliest) return false
  if (options.limitMs > 2 * DAY_MS) return false
  const until = at + Math.max(1, options.limitMs)
  const end = continuousValleyEnd(at, until, options.windows, options.timeZone)
  if (end === null || end < until) return false
  if (options.maxPerWindow > 0) {
    const span = valleyState(at, options.windows, options.timeZone)
    if (!span || !remainingWindowSlots(options.taken, span.start, span.end, options.maxPerWindow)) return false
  }
  return isFree(at, options.taken, options.staggerMs)
}

/**
 * Work out where paused tasks land when they resume.
 *
 * A paused task keeps no claim, so its instant is free for new work while it
 * sleeps. Resuming therefore re-checks the seat it was given and moves the task
 * to the earliest free seat at or after that instant when another batch took it,
 * when the window no longer contains it, or when the instant has already passed.
 * Tasks that still hold a usable seat keep it, so resuming an untouched task
 * changes nothing; and a moved task never jumps ahead of the time the user gave
 * it, because a resume must not silently run work months earlier.
 * @param {object} input - Planning input plus the tasks to resume.
 * @param {number} input.nowMs - Current instant.
 * @param {ReturnType<typeof import('./valley-window.js').normalizeWindows>} input.windows - Normalized windows.
 * @param {string} input.timeZone - IANA zone name.
 * @param {number} input.staggerSeconds - Delay between two starts.
 * @param {number} input.minLeadSeconds - Lead time before the first start.
 * @param {number} input.minWindowRemainingSeconds - Time that must stay after the last start.
 * @param {number} input.maxPerWindow - Per-window cap; zero derives it from the window length.
 * @param {ReadonlyArray<number>} [input.claimed] - Instants held by active tasks other than these.
 * @param {ReadonlyArray<{id: string, scheduledAt?: string}>} input.tasks - Tasks in processing order.
 * @param {boolean} [input.reserveExisting] - Protect valid armed tasks when repairing the queue.
 * @param {boolean} [input.preserveOrder] - Keep dispatch followers behind a delayed predecessor.
 * @returns {{kept: Array<{id: string, at: number}>,
 *   placed: Array<{id: string, at: number, windowStart: number, windowEnd: number, previousAt: number | null}>,
 *   rejected: Array<{id: string, reason: string}>}} Seats kept as-is, seats moved, and tasks that found no seat.
 */
export function planResume(input) {
  const staggerMs = Math.max(1000, Math.round(input.staggerSeconds * 1000))
  const leadMs = Math.max(0, Math.round(input.minLeadSeconds * 1000))
  const limitMs = Math.max(1, Math.round(input.minWindowRemainingSeconds * 1000))
  const earliest = input.nowMs + leadMs
  // Keeping a seat and finding a new one are different questions. `minLead` exists
  // so a task is not armed to fire the moment it is created; a task already sitting
  // in the queue a few seconds out should not be nudged just because a repair ran.
  // Callers that only mean "must still be in the future" pass their own floor.
  const keepFrom = Number.isFinite(input.keepFromMs) ? input.keepFromMs : earliest
  // A displaced head can move past a still-valid reservation further down
  // the dispatch queue. Start the next search on the new stagger boundary.
  let following = -Infinity
  let taken = [...(input.claimed ?? [])].sort((left, right) => left - right)
  const kept = []
  const placed = []
  const rejected = []
  const keep = ({ task, at }) => {
    if (!Number.isFinite(at) || !seatIsUsable(at, {
      windows: input.windows, timeZone: input.timeZone, earliest: Math.max(keepFrom, following), limitMs, staggerMs, taken,
      maxPerWindow: input.maxPerWindow,
    })) return false
    kept.push({ id: task.id, at })
    taken = mergeSorted(taken, [at])
    if (input.preserveOrder) following = at + staggerMs
    return true
  }
  // Repair protects existing reservations. A user resuming paused tasks still
  // controls the order in which they reclaim available seats.
  const entries = input.tasks.map(task => ({ task, at: Date.parse(task.scheduledAt ?? '') }))
  const pending = input.reserveExisting ? entries.filter(entry => !keep(entry)) : entries
  for (const entry of pending) {
    if (!input.reserveExisting && keep(entry)) continue
    const { task, at } = entry
    // Search from the task's own instant when it is still ahead of us, so a
    // displaced task slips to the next seat instead of jumping backwards.
    const [seat] = planAroundClaims({
      ...input, count: 1, claimed: taken, minLeadSeconds: 0,
      nowMs: Math.max(earliest, following, Number.isFinite(at) ? at : earliest),
    }).slots
    if (!seat) {
      rejected.push({ id: task.id, reason: 'capacity_exceeded' })
      continue
    }
    placed.push({
      id: task.id,
      at: seat.at,
      windowStart: seat.windowStart,
      windowEnd: seat.windowEnd,
      previousAt: Number.isFinite(at) ? at : null,
    })
    taken = mergeSorted(taken, [seat.at])
    if (input.preserveOrder) following = seat.at + staggerMs
  }
  return { kept, placed, rejected }
}

/**
 * Plan a batch around the tasks that are already armed.
 *
 * Every task takes the earliest free seat of the horizon, so a batch fills the
 * real gaps of the next window before moving on to the following one, and the
 * armed tasks keep the seats they already hold.
 * @param {object} input - Planning input.
 * @param {number} input.nowMs - Current instant.
 * @param {number} input.count - Number of tasks to place.
 * @param {ReturnType<typeof import('./valley-window.js').normalizeWindows>} input.windows - Normalized windows.
 * @param {string} input.timeZone - IANA zone name.
 * @param {number} input.staggerSeconds - Delay between two starts.
 * @param {number} input.minLeadSeconds - Lead time before the first start.
 * @param {number} input.minWindowRemainingSeconds - Time that must stay after the last start.
 * @param {number} input.maxPerWindow - Per-window cap; zero derives it from the window length.
 * @param {ReadonlyArray<number>} [input.claimed] - Instants already used by pending tasks.
 * @returns {{slots: Array<{at: number, windowStart: number, windowEnd: number}>,
 *   windows: Array<{start: number, end: number, capacity: number}>, shortfall: number}}
 *   Planned slots in start order, the windows they use with the seats still free,
 *   and how many tasks did not fit.
 */
export function planAroundClaims(input) {
  const wanted = Math.max(0, Math.round(input.count))
  const slots = []
  const windows = []
  if (!wanted) return { slots, windows, shortfall: 0 }
  let taken = [...(input.claimed ?? [])].sort((left, right) => left - right)
  // Ask for one anchor per window. A single crowded or very long window must
  // never use up the search horizon before we see the next available one.
  const anchors = planWindows({
    ...input, ...zoneContext(input.timeZone),
    count: MAX_HORIZON_WINDOWS, maxPerWindow: 1,
  })
  for (const { at, windowStart, windowEnd, tailMs } of anchors) {
    const span = { ...input, windowStart, tailMs, fromMs: at, toMs: windowEnd }
    const starts = []
    let capacity = 0
    for (const start of freeStarts(span, taken)) {
      if (slots.length === wanted) {
        capacity += 1
      } else {
        slots.push({ at: start, windowStart, windowEnd })
        starts.push(start)
      }
    }
    windows.push({ start: windowStart, end: windowEnd, capacity })
    if (slots.length === wanted) break
    taken = mergeSorted(taken, starts)
  }
  return { slots, windows, shortfall: wanted - slots.length }
}
