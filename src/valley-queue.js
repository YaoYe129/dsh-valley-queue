/**
 * Queue bookkeeping for the valley queue.
 *
 * Everything here is derived from `ctx.schedule`: the plugin keeps no queue of
 * its own, so these helpers read the Host task list, recognize the tasks this
 * plugin armed (title prefix), and work out the admission limits that apply to
 * a new batch. Keeping them free of Host services makes the rules that govern
 * admission testable without the schedule service.
 */
import { MAX_HORIZON_WINDOWS, planBatch } from './valley-plan.js'
import { internal, nextValleyStart, startOfLocalDay, valleyState } from './valley-window.js'

/** Page size used when the plugin reads the Host task list. */
export const LIST_LIMIT = 500

/** Milliseconds in one day. */
const DAY_MS = 86_400_000

/**
 * Ceiling on the candidate seats one batch may plan into.
 *
 * Armed tasks block candidate seats, so the planner asks for more candidates
 * than the batch needs. This bounds that work when a queue holds hundreds of
 * tasks: beyond it, a shortfall is reported instead of scanning the horizon.
 */
const MAX_CANDIDATE_SLOTS = 512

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
 * Ownership is read from the title prefix, the only field a scheduled task
 * carries that this plugin controls. `titlePrefix` may be a single prefix or a
 * list of them: renaming the prefix must not orphan the tasks that were armed
 * under the old one, because they would keep firing while the panel could no
 * longer list, pause, or cancel them.
 * @param {{title?: unknown}} task - Host schedule catalog entry.
 * @param {string | ReadonlyArray<string>} titlePrefix - Configured prefix, or every prefix still in force.
 * @returns {boolean} True when the title carries one of the prefixes.
 */
export function isQueuedTask(task, titlePrefix) {
  if (typeof task?.title !== 'string') return false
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
 * @param {number} input.toMs - Window end; seats must finish before it.
 * @param {number} input.staggerSeconds - Minimum spacing between two starts, in seconds.
 * @param {number} [input.minWindowRemainingSeconds] - Window tail kept clear, in seconds.
 * @param {ReadonlyArray<number>} [input.claimed] - Instants already taken by armed tasks.
 * @returns {number} Number of free seats; zero when the stretch is too short.
 */
export function freeSeats(input) {
  const staggerMs = Math.max(1000, Math.round(input.staggerSeconds * 1000))
  const limitMs = Math.max(0, Math.round((input.minWindowRemainingSeconds ?? 0) * 1000))
  const taken = [...(input.claimed ?? [])].sort((left, right) => left - right)
  if (!Number.isFinite(input.fromMs) || !Number.isFinite(input.toMs)) return 0
  // The planner never schedules a start in the last `limitMs` of a window, so
  // the seat grid has to stop there too.
  const last = Math.min(input.toMs - 1, input.toMs - limitMs)
  let free = 0
  for (let at = input.fromMs; at <= last; at += staggerMs) {
    if (isFree(at, taken, staggerMs)) free += 1
  }
  return free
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
  // The snapshot carries the effective limit, including any panel override.
  // A missing reading still leaves admission open.
  if (input.budget?.dailyBudgetUsd > 0) {
    const { dailyBudgetUsd, spentTodayUsd, averageRunCostUsd } = input.budget
    // The projection uses what past tasks actually cost. With no measurement
    // there is nothing to project with, so the only refusal left is the one fact
    // available: today's spend already reached the budget.
    const affordable = affordableTasks(dailyBudgetUsd, spentTodayUsd, averageRunCostUsd)
    if (affordable !== null) {
      const estimatedUsd = input.batchSize * averageRunCostUsd
      if (input.batchSize > affordable) {
        return {
          code: 'budget_exceeded',
          message: `today's spend is $${spentTodayUsd.toFixed(2)}; adding ${input.batchSize} task(s) at the measured average of $${averageRunCostUsd.toFixed(2)} each is $${estimatedUsd.toFixed(2)}, over dailyBudgetUsd ${dailyBudgetUsd.toFixed(2)}`,
          spentTodayUsd,
          estimatedCostUsd: estimatedUsd,
          dailyBudgetUsd,
          averageRunCostUsd,
        }
      }
    } else if (spentTodayUsd >= dailyBudgetUsd) {
      return {
        code: 'budget_exceeded',
        message: `today's spend is $${spentTodayUsd.toFixed(2)}, already at dailyBudgetUsd ${dailyBudgetUsd.toFixed(2)}; no task has been measured yet, so the remaining cost of a batch cannot be projected`,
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

/**
 * Earliest start inside one planned slot that keeps the stagger distance from
 * every instant already taken.
 *
 * A planned slot is the start of a stretch of seats spaced `staggerMs` apart,
 * so the latest seat in it is one step before the slot end — and never inside
 * the window tail the capacity count already reserves. `freeSeats` and the
 * capacity report stop at `windowEnd - minWindowRemainingSeconds`, so a start
 * placed after that line would be a seat the panel never promised and the
 * planner could book more tasks than the window really holds.
 * @param {{at: number, windowEnd: number}} slot - Planned slot to place a start in.
 * @param {ReadonlyArray<number>} taken - Ascending taken instants.
 * @param {number} staggerMs - Minimum spacing between two starts.
 * @param {number} [limitMs] - Window tail kept clear, in milliseconds.
 * @returns {number | null} Free instant, or null when the slot is full.
 */
function freeStartIn(slot, taken, staggerMs, limitMs = 0) {
  const tailMs = Math.max(staggerMs, Number.isFinite(limitMs) ? limitMs : 0)
  const last = Math.min(slot.windowEnd - 1, slot.windowEnd - tailMs)
  let candidate = slot.at
  for (let attempt = 0; attempt <= taken.length; attempt++) {
    if (candidate > last) return null
    if (isFree(candidate, taken, staggerMs)) return candidate
    const index = lowerBound(taken, candidate)
    candidate = index < taken.length
      ? Math.max(candidate + staggerMs, taken[index] + staggerMs)
      : candidate + staggerMs
  }
  return null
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
  const span = valleyState(at, options.windows, options.timeZone)
  if (span === null) return false
  // The seat must still be able to start before the window has to wind down.
  if (at > Math.min(span.end - 1, span.end - options.limitMs)) return false
  return isFree(at, options.taken, options.staggerMs)
}

/**
 * Find the first free seat on the task's own stagger grid at or after an instant.
 *
 * A resumed task keeps the rhythm it was planned with: starting the search at its
 * own instant and stepping by the stagger means a displaced task lands on the next
 * grid seat inside the same window, not on a grid that a later batch re-anchored.
 * @param {number} fromMs - First instant to consider.
 * @param {object} options - Admission windows, lead time, and claimed instants.
 * @returns {{at: number, windowStart: number, windowEnd: number} | null} Free seat, or null when the horizon has none.
 */
function nextSeat(fromMs, options) {
  const { windows, timeZone, limitMs, staggerMs, taken, earliest } = options
  const horizonEnd = fromMs + MAX_HORIZON_WINDOWS * DAY_MS
  let candidate = Math.max(fromMs, earliest)
  while (candidate <= horizonEnd) {
    const span = valleyState(candidate, windows, timeZone)
    if (span === null) {
      const next = nextValleyStart(candidate, windows, timeZone, 0)
      if (next === null) return null
      candidate = next.start
      continue
    }
    const latest = Math.min(span.end - 1, span.end - limitMs)
    if (candidate > latest) {
      const next = nextValleyStart(span.end, windows, timeZone, 0)
      if (next === null) return null
      candidate = next.start
      continue
    }
    if (isFree(candidate, taken, staggerMs)) {
      return { at: candidate, windowStart: span.start, windowEnd: span.end }
    }
    candidate += staggerMs
  }
  return null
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
 * @param {ReadonlyArray<{id: string, scheduledAt?: string}>} input.tasks - Paused tasks in resume order.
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
  // The wind-down margin exists so a task is not *placed* so late in a window that
  // it starts in the valley and finishes in the peak. It says nothing about a seat
  // that is already occupied: a task due in thirty seconds is in the valley now, and
  // pushing it to the next window would delay real work to satisfy a planning rule.
  // Callers that only want genuinely unusable seats fixed pass 0 here.
  const keepLimitMs = Number.isFinite(input.keepLimitMs) ? Math.max(0, Math.round(input.keepLimitMs)) : limitMs
  let taken = [...(input.claimed ?? [])].sort((left, right) => left - right)
  const kept = []
  const placed = []
  const rejected = []
  for (const task of input.tasks) {
    const at = Date.parse(task.scheduledAt ?? '')
    const usable = Number.isFinite(at) && seatIsUsable(at, {
      windows: input.windows, timeZone: input.timeZone, earliest: keepFrom, limitMs: keepLimitMs, staggerMs, taken,
    })
    if (usable) {
      kept.push({ id: task.id, at })
      taken = mergeSorted(taken, [at])
      continue
    }
    // Search from the task's own instant when it is still ahead of us, so a
    // displaced task slips to the next seat instead of jumping backwards.
    const floor = Number.isFinite(at) ? Math.max(input.nowMs, at) : input.nowMs
    const seat = nextSeat(floor, {
      windows: input.windows,
      timeZone: input.timeZone,
      earliest,
      limitMs,
      staggerMs,
      taken,
    })
    if (seat === null) {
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
  }
  return { kept, placed, rejected }
}
/**
 * Candidate start slots for one batch, at most `maxPerWindow` per window.
 * @param {object} plannerInput - Planner arguments (zone context included).
 * @param {number} wanted - Tasks the batch wants to place.
 * @returns {{slots: Array<{at: number, windowStart: number, windowEnd: number}>, shortfall: number}} Candidate slots.
 */
function buildCandidateSlots(plannerInput, wanted) {
  const plan = planBatch({ ...plannerInput, count: Math.max(1, wanted) })
  if (plannerInput.maxPerWindow <= 0) return plan
  // The planner spends a window's cap on the first window it meets, so a capped
  // batch would stop early. Re-plan uncapped over the horizon and keep the first
  // `maxPerWindow` seats of each window instead.
  if (plan.shortfall === 0) return plan
  const horizon = planBatch({ ...plannerInput, count: Math.max(1, wanted) * 8, maxPerWindow: 0 })
  const used = new Map()
  const capped = []
  for (const slot of horizon.slots) {
    const count = used.get(slot.windowStart) ?? 0
    if (count >= plannerInput.maxPerWindow) continue
    used.set(slot.windowStart, count + 1)
    capped.push(slot)
  }
  return { ...plan, slots: capped }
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
 *   Planned slots in start order, the windows they use with the number of batch tasks each takes,
 *   and how many tasks did not fit.
 */
export function planAroundClaims(input) {
  const staggerMs = Math.max(1000, Math.round(input.staggerSeconds * 1000))
  const claimed = [...(input.claimed ?? [])].sort((left, right) => left - right)
  const wanted = Math.max(0, Math.round(input.count))
  const plannerInput = {
    nowMs: input.nowMs,
    windows: input.windows,
    ...zoneContext(input.timeZone),
    staggerSeconds: input.staggerSeconds,
    minLeadSeconds: input.minLeadSeconds,
    minWindowRemainingSeconds: input.minWindowRemainingSeconds,
    maxPerWindow: input.maxPerWindow,
  }
  let taken = claimed
  const accepted = []
  let shortfall = 0
  // The window tail the planner keeps clear. The seat placement below and the
  // capacity report at the end must share it, or the batch books seats the
  // report says do not exist.
  const limitMs = Math.max(1, Math.round(input.minWindowRemainingSeconds * 1000))
  // One call yields every span the horizon covers, so the batch can fill the
  // gaps of the first window before moving on to the next one. Armed tasks can
  // block the seats the batch was planned into, so more candidate slots are
  // requested than the batch needs: without them the greedy loop below would run
  // out of spans and report a shortfall while the next window still had room.
  const candidates = Math.min(wanted + claimed.length, MAX_CANDIDATE_SLOTS)
  const plan = buildCandidateSlots(plannerInput, Math.max(wanted, candidates))
  // A span yields a fresh seat on every query, so the same window can keep
  // offering room after the batch already took its share. The cap has to be
  // enforced here as well, or `maxPerWindow` only shapes the candidate list.
  const perWindowCap = Number.isFinite(input.maxPerWindow) && input.maxPerWindow > 0
    ? Math.max(1, Math.round(input.maxPerWindow))
    : Number.POSITIVE_INFINITY
  const usedPerWindow = new Map()

  for (let index = 0; index < wanted; index++) {
    let placed = null
    for (const span of plan.slots) {
      if ((usedPerWindow.get(span.windowStart) ?? 0) >= perWindowCap) continue
      const start = freeStartIn(span, taken, staggerMs, limitMs)
      if (start === null) continue
      placed = { at: start, windowStart: span.windowStart, windowEnd: span.windowEnd }
      break
    }
    if (placed === null) {
      shortfall = wanted - index
      break
    }
    accepted.push(placed)
    usedPerWindow.set(placed.windowStart, (usedPerWindow.get(placed.windowStart) ?? 0) + 1)
    taken = mergeSorted(taken, [placed.at])
  }

  // Report what is really left: for every window up to the one this batch last
// uses, count the seats still free once the batch and the armed tasks hold
// theirs. Counting starts at the earliest candidate slot of the window, so a
// window we are already inside reports only its remaining seats.
//
// The extra candidates requested above exist to walk past blocked seats, not to
// book windows the batch never reaches, so the report stops at the last used
// window: without that trim a two-task batch that fits today still announced
// tomorrow as one of "the windows it uses". Windows before the last one stay in
// the report even when they took nothing, which is what lets a saturated window
// show up as full instead of vanishing.
const spans = new Map()
for (const span of plan.slots) {
  if (!spans.has(span.windowStart)) spans.set(span.windowStart, span)
}
const ordered = [...spans.keys()]
const lastUsed = accepted.length === 0
  ? -1
  : ordered.lastIndexOf(accepted[accepted.length - 1].windowStart)
const reportStarts = ordered.slice(0, Math.max(0, lastUsed) + 1)
const windows = []
for (const start of reportStarts) {
  const span = spans.get(start)
  // A capped window that already took its share has nothing left to offer, no
  // matter how many seats the clock still holds.
  const takenByCap = usedPerWindow.get(start) ?? 0
  let free = 0
  const last = Math.min(span.windowEnd - 1, span.windowEnd - limitMs)
  for (let at = span.at; at <= last; at += staggerMs) {
    if (isFree(at, taken, staggerMs)) free += 1
  }
  if (Number.isFinite(perWindowCap)) free = Math.min(free, Math.max(0, perWindowCap - takenByCap))
  windows.push({ start: span.windowStart, end: span.windowEnd, capacity: free })
}
return { slots: accepted, windows, shortfall }
}
